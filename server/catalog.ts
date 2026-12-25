import { createHash } from 'node:crypto'
import { stripModelsPrefix } from '../src/metadata.ts'
import type { ApiMatchBasis, PublicDataset, PublishedDataset } from '../src/storage.ts'

const MODELS_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models'
const DEFAULT_TTL_MS = 5 * 60 * 1000
const DEFAULT_ERROR_BACKOFF_MS = 60 * 1000
const DEFAULT_TIMEOUT_MS = 5000
const DEFAULT_MAX_PAGES = 20

export interface CatalogIndex {
  ids: Set<string>
  uniqueDisplayNames: Map<string, string>
}

export interface ApiMatch {
  apiVerified: boolean
  apiMatchedId: string | null
  apiMatchBasis: ApiMatchBasis
}

export interface CatalogClientOptions {
  apiKey?: string
  getApiKey?: () => string | undefined
  fetchFn?: typeof fetch
  now?: () => number
  ttlMs?: number
  errorBackoffMs?: number
  timeoutMs?: number
  maxPages?: number
}

interface RawModelEntry {
  id: string
  displayName: string | null
}

function parseModelEntry(item: unknown): RawModelEntry | null {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return null
  const record = item as Record<string, unknown>
  if (typeof record.name !== 'string') return null
  const rawName = record.name.trim()
  if (!rawName) return null
  const id = stripModelsPrefix(rawName)
  if (!id || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(id) || id.toLowerCase() === 'null') return null
  if (record.displayName !== undefined && typeof record.displayName !== 'string') return null
  const displayName = record.displayName !== undefined && record.displayName.length > 0 ? record.displayName : null
  return { id, displayName }
}

function buildCatalogIndex(entries: RawModelEntry[]): CatalogIndex {
  const ids = new Set<string>()
  const nameCounts = new Map<string, string | null>()
  for (const entry of entries) {
    ids.add(entry.id)
    if (entry.displayName !== null) {
      if (!nameCounts.has(entry.displayName)) {
        nameCounts.set(entry.displayName, entry.id)
      } else if (nameCounts.get(entry.displayName) !== entry.id) {
        nameCounts.set(entry.displayName, null)
      }
    }
  }
  const uniqueDisplayNames = new Map<string, string>()
  for (const [displayName, id] of nameCounts) {
    if (id !== null) uniqueDisplayNames.set(displayName, id)
  }
  return { ids, uniqueDisplayNames }
}

async function fetchCatalogPages(
  apiKey: string,
  fetchFn: typeof fetch,
  timeoutMs: number,
  maxPages: number,
): Promise<CatalogIndex | null> {
  const entries: RawModelEntry[] = []
  const seenTokens = new Set<string>()
  let pageToken: string | undefined

  for (let page = 0; page < maxPages; page++) {
    const url = new URL(MODELS_ENDPOINT)
    url.searchParams.set('pageSize', '1000')
    if (pageToken !== undefined) url.searchParams.set('pageToken', pageToken)

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let payload: unknown
    try {
      const response = await fetchFn(url.toString(), {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
        redirect: 'error',
        signal: controller.signal,
      })
      if (!response.ok) return null
      payload = await response.json()
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }

    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null
    const body = payload as Record<string, unknown>
    if (!Array.isArray(body.models)) return null
    for (const item of body.models) {
      const parsed = parseModelEntry(item)
      if (!parsed) return null
      entries.push(parsed)
    }

    if (body.nextPageToken === undefined || body.nextPageToken === '') {
      return buildCatalogIndex(entries)
    }
    if (typeof body.nextPageToken !== 'string' || !body.nextPageToken.trim()) return null
    if (seenTokens.has(body.nextPageToken)) return null
    seenTokens.add(body.nextPageToken)
    pageToken = body.nextPageToken
  }

  return null
}

export function createCatalogClient(options: CatalogClientOptions = {}): () => Promise<CatalogIndex | null> {
  const fetchFn = options.fetchFn ?? fetch
  const now = options.now ?? Date.now
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS
  const errorBackoffMs = options.errorBackoffMs ?? DEFAULT_ERROR_BACKOFF_MS
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxPages = options.maxPages ?? DEFAULT_MAX_PAGES

  let cached: { keyHash: string; value: CatalogIndex | null; expiresAt: number } | null = null
  let inFlight: { keyHash: string; promise: Promise<CatalogIndex | null> } | null = null

  return async () => {
    const rawKey = options.getApiKey ? options.getApiKey() : options.apiKey
    const key = rawKey?.trim()
    if (!key) return null
    const keyHash = createHash('sha256').update(key).digest('hex')

    if (cached && cached.keyHash === keyHash && now() < cached.expiresAt) {
      return cached.value
    }
    if (inFlight && inFlight.keyHash === keyHash) {
      return inFlight.promise
    }

    const promise = fetchCatalogPages(key, fetchFn, timeoutMs, maxPages)
      .then(result => {
        cached = {
          keyHash,
          value: result,
          expiresAt: now() + (result !== null ? ttlMs : errorBackoffMs),
        }
        return result
      })
      .finally(() => {
        if (inFlight?.promise === promise) inFlight = null
      })

    inFlight = { keyHash, promise }
    return promise
  }
}

export function matchCatalogModel(
  model: { name: string; id: string | null },
  catalog: CatalogIndex,
): ApiMatch {
  const normalizedId = model.id !== null ? stripModelsPrefix(model.id) : null
  if (normalizedId !== null && catalog.ids.has(normalizedId)) {
    return { apiVerified: true, apiMatchedId: normalizedId, apiMatchBasis: 'id' }
  }
  const matchedId = catalog.uniqueDisplayNames.get(model.name) ?? null
  if (matchedId !== null) {
    return { apiVerified: true, apiMatchedId: matchedId, apiMatchBasis: 'displayName' }
  }
  return { apiVerified: false, apiMatchedId: null, apiMatchBasis: null }
}

export function enrichDatasetWithCatalog(
  dataset: PublishedDataset,
  catalog: CatalogIndex | null,
): PublicDataset {
  if (!catalog || dataset.models.length === 0) return dataset
  return {
    ...dataset,
    models: dataset.models.map(model => ({
      ...model,
      ...matchCatalogModel(model, catalog),
    })),
  }
}
