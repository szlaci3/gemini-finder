import { createHash, timingSafeEqual } from 'node:crypto'
import {
  emptyPublishedDataset, removedIdentities, serializeDatasetHtml, serializeDatasetJson,
  serializeDatasetMarkdown, serializeLlmsTxt, validatePublishedDataset, validatePublishRequest,
  type PublicDataset, type PublishedDataset,
} from '../src/storage.ts'
import { enrichDatasetWithCatalog, type CatalogIndex } from './catalog.ts'

export interface DatasetStore {
  read(): Promise<{ data: unknown; etag: string } | null>
  write(dataset: PublishedDataset, etag: string | null): Promise<boolean>
}

const formats = {
  '/models.json': ['application/json', serializeDatasetJson],
  '/models.md': ['text/markdown', serializeDatasetMarkdown],
  '/models.html': ['text/html', serializeDatasetHtml],
  '/llms.txt': ['text/plain', serializeLlmsTxt],
} as const

const maxBodyBytes = 1024 * 1024

function response(body: string | null, status: number, mediaType = 'application/json', extra = {}) {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': mediaType + '; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'Netlify-CDN-Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
      ...extra,
    },
  })
}

function error(status: number, message: string, extra = {}) {
  return response(JSON.stringify({ error: message }), status, 'application/json', extra)
}

function authorized(header: string | null, secret: string) {
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(header ?? ''), digest('Bearer ' + secret))
}

async function parseBody(request: Request) {
  if (!request.body || Number(request.headers.get('content-length')) > maxBodyBytes) return null
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBodyBytes) {
        await reader.cancel()
        return null
      }
      text += decoder.decode(value, { stream: true })
    }
    return JSON.parse(text + decoder.decode()) as unknown
  } finally {
    reader.releaseLock()
  }
}

export async function handleDatasetRequest(
  request: Request,
  storeFor: () => DatasetStore,
  secret: string | undefined,
  getCatalog?: () => Promise<CatalogIndex | null>,
): Promise<Response> {
  async function enrich(dataset: PublishedDataset): Promise<PublicDataset> {
    if (!getCatalog || dataset.models.length === 0) return dataset
    try {
      return enrichDatasetWithCatalog(dataset, await getCatalog())
    } catch {
      return dataset
    }
  }
  const path = new URL(request.url).pathname
  const format = Object.hasOwn(formats, path) ? formats[path as keyof typeof formats] : undefined
  try {
    if (format) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return error(405, 'Method not allowed.', { Allow: 'GET, HEAD' })
      const stored = await storeFor().read()
      const dataset = stored ? validatePublishedDataset(stored.data) : emptyPublishedDataset()
      const [mediaType, serialize] = format
      return response(request.method === 'HEAD' ? null : serialize(await enrich(dataset)), 200, mediaType)
    }
    if (path !== '/api/publish') return error(404, 'Not found.')
    if (request.method !== 'POST') return error(405, 'Method not allowed.', { Allow: 'POST' })
    if (!secret || secret.length < 32) return error(503, 'Publishing unavailable.')
    if (!authorized(request.headers.get('authorization'), secret)) return error(401, 'Unauthorized.', { 'WWW-Authenticate': 'Bearer' })
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return error(415, 'Expected application/json.')
    }
    let publication
    try {
      publication = validatePublishRequest(await parseBody(request))
      // Prevent the actual owner secret from ever becoming a public field.
      if (JSON.stringify(publication.dataset).includes(secret)) throw new Error()
    } catch {
      return error(400, 'Invalid dataset or publication request.')
    }
    const store = storeFor()
    const previous = await store.read()
    const current = previous ? validatePublishedDataset(previous.data) : emptyPublishedDataset()
    if (current.publishedAt !== publication.expectedPublishedAt) return error(409, 'Publication changed.')
    if (removedIdentities(current, publication.dataset).length && !publication.confirmRemoval) {
      return error(409, 'Confirm removal of existing identities.')
    }
    const publishedAt = new Date(Math.max(Date.now(), current.publishedAt ? Date.parse(current.publishedAt) + 1 : 0)).toISOString()
    const dataset: PublishedDataset = { ...publication.dataset, publishedAt }
    if (!await store.write(dataset, previous?.etag ?? null)) return error(409, 'Publication changed.')
    return response(serializeDatasetJson(await enrich(dataset)), 200)
  } catch {
    return response(request.method === 'HEAD' ? null : JSON.stringify({ error: 'Dataset service unavailable.' }), 503)
  }
}
