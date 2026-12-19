import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { createServer, request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import test from 'node:test'
import { parseLimits } from '../src/limits.ts'
import { metadataFor, rowKey } from '../src/metadata.ts'
import {
  buildCandidateFromSnapshot, emptyPublishedDataset, importTable, restore, saveMetadata,
  serializeDatasetHtml, serializeDatasetMarkdown, snapshotFromDataset, toRateLimit,
  validateDatasetCandidate, validatePublishedDataset, type DatasetCandidate, type PublishedDataset,
} from '../src/storage.ts'
import { handleDatasetRequest, type DatasetStore } from '../server/dataset.ts'

const timestamp = '2026-01-01T00:00:00.000Z'
const page = [
  'Rate limits', 'project-private', 'Model', 'Category', 'RPM', 'TPM', 'RPD', 'Charts',
  'Gemini 2.5 Flash TTS', 'Multi-modal generative models', '7 / 0', '120 / 1.001K', '-',
  'Antigravity', 'Agents', '-', '0', 'Unlimited',
  'Tools', 'Example', 'Search grounding', '-', '-', '44 / 1.5K',
  'Peak usage trends', 'private@example.com',
].join('\n')

function candidate(): DatasetCandidate {
  return buildCandidateFromSnapshot({ ...parseLimits(page), updated: timestamp, metadata: {} }, 'free')
}

test('canonical conversion preserves exact rates, catalogue IDs, explicit nulls and published metadata', () => {
  const snapshot = { ...parseLimits(page), updated: timestamp, metadata: {} }
  const known = rowKey(snapshot.rows[0])
  const missing = rowKey(snapshot.rows[1])
  snapshot.metadata = {
    [known]: { comment: 'private note' },
    [missing]: { id: null, supportedGenerationMethods: null, comment: 'personal usage 7' },
  }
  const converted = buildCandidateFromSnapshot(snapshot, 'tier-1')
  assert.deepEqual(converted.models[0], {
    name: 'Gemini 2.5 Flash TTS', category: 'Multi-modal generative models',
    id: 'gemini-2.5-flash-preview-tts', verified: false, verifiedAt: null,
    supportedMethods: ['countTokens', 'generateContent'], rpm: 0, tpm: 1001, rpd: null,
  })
  assert.equal(converted.models[1].id, null)
  assert.equal(converted.models[1].rpd, 'unlimited')
  assert.equal(converted.tools[0].rpd, 1500)
  assert.equal(converted.tools[0].id, 'google_search')
  assert.doesNotMatch(JSON.stringify(converted), /private|personal|usage|comment/i)
  const authoritative = { ...converted, models: [
    { ...converted.models[0], id: 'owner-selected-model', supportedMethods: null }, converted.models[1],
  ] }
  const published = { ...authoritative, publishedAt: timestamp }
  assert.deepEqual(buildCandidateFromSnapshot(snapshotFromDataset(published), 'tier-1'), authoritative)
  assert.equal(metadataFor(missing, snapshotFromDataset(published).metadata).id, null)
  assert.equal(toRateLimit('9,007,199,254,740,991'), Number.MAX_SAFE_INTEGER)
  for (const invalid of ['0.1', '1.0001K', '9007199254740991.1', '9007199254740992', '1e100', 'bad', '-1']) {
    assert.throws(() => toRateLimit(invalid))
  }
})

test('strict validation rejects malformed, incomplete or private fields, with safe static representations', () => {
  const original = candidate()
  for (const bad of [
    { ...original, models: [] },
    { ...original, tools: undefined },
    { ...original, schemaVersion: 2 },
    { ...original, tier: null },
    { ...original, source: 'other' },
    { ...original, comment: 'private' },
    { ...original, models: [original.models[0], original.models[0]] },
    { ...original, tools: [original.tools[0], original.tools[0]] },
    { ...original, tools: [{ ...original.tools[0], tool: 'other' }] },
  ]) assert.throws(() => validateDatasetCandidate(bad))
  for (const fields of [
    { category: 'Other project' }, { rpm: -1 }, { tpm: 1.5 }, { rpd: 'Unlimited' },
    { rpm: Number.MAX_SAFE_INTEGER + 1 }, { id: 'null' }, { id: 'projects/private-id/models/a' },
    { name: 'private@example.com' }, { name: 'API key: secret' }, { id: 'AIza' + 'x'.repeat(35) },
    { supportedMethods: ['generateContent', 'generateContent'] }, { supportedMethods: ['bad method'] },
    { supportedMethods: 'generateContent' }, { verified: true, id: null, verifiedAt: timestamp },
    { verifiedAt: '2026-01-01' }, { rawPaste: 'private' }, { usage: 5 },
  ]) assert.throws(() => validateDatasetCandidate({ ...original, models: [{ ...original.models[0], ...fields }] }))
  assert.throws(() => validatePublishedDataset({ ...original, publishedAt: null }))
  assert.throws(() => validatePublishedDataset({ ...original, publishedAt: timestamp, models: [] }))
  assert.deepEqual(validatePublishedDataset(emptyPublishedDataset()), emptyPublishedDataset())

  original.models[0].name = '<script>alert(1)</script> | ![image](https://example.test/x) &'
  const publication = validatePublishedDataset({ ...original, publishedAt: timestamp })
  const html = serializeDatasetHtml(publication)
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.doesNotMatch(html, /<script|<img/i)
  assert.doesNotMatch(html, /<\/body>/i)
  const markdown = serializeDatasetMarkdown(publication)
  assert.match(markdown, /&lt;script&gt;/)
  assert.ok(markdown.includes('\\| \\!\\[image\\]\\('))
  assert.doesNotMatch(markdown, /<script>/)
})

test('legacy saved draft remains recoverable and invalid reimports retain it', () => {
  const storage = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  } })
  let local = importTable(page)
  const key = rowKey(local.rows[0])
  local = saveMetadata(local, key, { id: null, supportedGenerationMethods: null, comment: 'local note' })
  const before = restore()
  assert.deepEqual(before, local)
  assert.throws(() => importTable(page.replace('1.001K', '1.0001K')))
  assert.throws(() => importTable(page.replace('Antigravity\nAgents', 'Gemini 2.5 Flash TTS\nMulti-modal generative models')))
  assert.deepEqual(restore(), before)
  const draft = buildCandidateFromSnapshot(restore()!, 'tier-2')
  assert.equal(draft.models[0].id, null)
  assert.equal(draft.models[0].supportedMethods, null)
  assert.doesNotMatch(JSON.stringify(draft), /local note/)
})

test('HTTP public formats and authenticated atomic publications use one isolated dataset', { timeout: 10000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'gemini-finder-test-'))
  const socketPath = process.platform === 'win32' ? '\\\\.\\pipe\\' + basename(directory) : join(directory, 'http.sock')
  let entry: { data: PublishedDataset; etag: string } | null = null
  let reads = 0
  let writes = 0
  let barrier: (() => Promise<void>) | undefined
  let secret: string | undefined = 'local-test-token-' + '0123456789abcdef'.repeat(3)
  const token = secret
  const store: DatasetStore = {
    async read() {
      reads++
      const snapshot = structuredClone(entry)
      await barrier?.()
      return snapshot
    },
    async write(data, etag) {
      writes++
      if ((entry?.etag ?? null) !== etag) return false
      entry = { data: structuredClone(data), etag: String(writes) }
      return true
    },
  }
  const server = createServer(async (req, res) => {
    const headers = new Headers()
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const body = req.method === 'POST' ? Buffer.concat(chunks).toString('utf8') : undefined
    const request = new Request('http://localhost' + req.url, {
      method: req.method, headers, body,
    })
    const response = await handleDatasetRequest(request, () => store, secret)
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  })
  server.listen(socketPath)
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rmdir(directory)
  })
  await once(server, 'listening')

  function send(path: string, method = 'GET', body?: string, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; headers: IncomingHttpHeaders; text: string }>((resolve, reject) => {
      const req = httpRequest({ socketPath, path, method, headers: {
        ...headers, ...(body === undefined ? {} : { 'Content-Length': String(Buffer.byteLength(body)) }),
      } }, res => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { text += chunk })
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, text }))
        res.on('error', reject)
      })
      req.on('error', reject)
      req.end(body)
    })
  }
  function publish(dataset: unknown, revision: string | null, confirmRemoval = false, credential = token) {
    return send('/api/publish', 'POST', JSON.stringify({ dataset, expectedPublishedAt: revision, confirmRemoval }), {
      'Content-Type': 'application/json', Authorization: 'Bearer ' + credential,
    })
  }
  const formats = [
    ['/models.json', 'application/json'], ['/models.md', 'text/markdown'],
    ['/models.html', 'text/html'], ['/llms.txt', 'text/plain'],
  ]
  for (const [path, mediaType] of formats) {
    const result = await send(path)
    assert.equal(result.status, 200)
    assert.match(result.headers['content-type']!, new RegExp('^' + mediaType))
    assert.equal(result.headers['cache-control'], 'no-store')
    assert.equal(result.headers['set-cookie'], undefined)
    if (path === '/models.json') assert.deepEqual(JSON.parse(result.text), emptyPublishedDataset())
    else assert.match(result.text, /unpublished/i)
    const head = await send(path, 'HEAD')
    assert.equal(head.status, 200)
    assert.equal(head.headers['content-type'], result.headers['content-type'])
    assert.equal(head.text, '')
  }
  assert.equal((await send('/models.json', 'POST')).status, 405)
  assert.equal((await send('/api/publish')).status, 405)
  assert.equal((await send('/models.json/')).status, 404)
  const data = candidate()
  const readsBeforeAuth = reads
  assert.equal((await publish(data, null, false, 'wrong')).status, 401)
  assert.equal((await send('/api/publish', 'POST', 'invalid')).status, 401)
  secret = undefined
  assert.equal((await publish(data, null)).status, 503)
  assert.equal((await send('/models.json')).status, 200)
  secret = token
  assert.equal(reads, readsBeforeAuth + 1)
  assert.equal(writes, 0)
  assert.equal((await publish({ ...data, models: [] }, null)).status, 400)
  assert.equal((await publish({ ...data, models: [{ ...data.models[0], name: token }] }, null)).status, 400)
  assert.equal((await send('/api/publish', 'POST', 'x'.repeat(1024 * 1024 + 1), {
    'Content-Type': 'application/json', Authorization: 'Bearer ' + token,
  })).status, 400)

  function synchronizeReads() {
    let count = 0
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    barrier = async () => {
      if (++count === 2) release()
      await pending
    }
  }
  synchronizeReads()
  const firstResults = await Promise.all([publish(data, null), publish(data, null)])
  barrier = undefined
  assert.deepEqual(firstResults.map(result => result.status).sort(), [200, 409])
  const first = validatePublishedDataset(JSON.parse(firstResults.find(result => result.status === 200)!.text))
  assert.ok(first.publishedAt)
  for (const [path] of formats) {
    const result = await send(path)
    assert.equal(result.status, 200)
    assert.ok(result.text.includes(first.publishedAt!))
    assert.ok(result.text.includes(first.source))
    assert.ok(result.text.includes('free'))
    assert.ok(result.text.includes('Gemini 2.5 Flash TTS'))
    assert.ok(result.text.includes('Search grounding'))
    assert.doesNotMatch(result.text, /project-private|private@example.com|local-test-token/)
  }
  assert.deepEqual(JSON.parse((await send('/models.json')).text), first)
  assert.equal((await publish(data, null)).status, 409)
  assert.equal((await publish({ ...data, raw: 'private' }, first.publishedAt)).status, 400)
  const reduced = { ...data, models: data.models.slice(0, 1), tools: [] }
  assert.equal((await publish(reduced, first.publishedAt)).status, 409)
  assert.deepEqual(JSON.parse((await send('/models.json')).text), first)

  synchronizeReads()
  const updates = await Promise.all([
    publish(reduced, first.publishedAt, true),
    publish({ ...data, tier: 'tier-2' }, first.publishedAt),
  ])
  barrier = undefined
  assert.deepEqual(updates.map(result => result.status).sort(), [200, 409])
  const updated = validatePublishedDataset(JSON.parse(updates.find(result => result.status === 200)!.text))
  assert.ok(updated.publishedAt! > first.publishedAt!)
  assert.deepEqual(JSON.parse((await send('/models.json')).text), updated)
  const legitimate = await publish(reduced, updated.publishedAt, true)
  assert.equal(legitimate.status, 200)
  assert.equal(JSON.parse(legitimate.text).models.length, 1)
  assert.equal(JSON.parse(legitimate.text).tools.length, 0)
})
