import assert from 'node:assert/strict'
import test from 'node:test'
import { createCatalogClient, enrichDatasetWithCatalog } from '../server/catalog.ts'
import { handleDatasetRequest, type DatasetStore } from '../server/dataset.ts'
import {
  DATASET_SOURCE, validatePublicDataset, validatePublishedDataset,
  type DatasetCandidate, type PublishedDataset,
} from '../src/storage.ts'

const timestamp = '2026-01-01T00:00:00.000Z'
const testApiKey = 'mock-api-key-' + 'a'.repeat(24)
const testToken = 'mock-owner-token-' + 'b'.repeat(24)

function sampleCandidate(): DatasetCandidate {
  return {
    schemaVersion: 1,
    source: DATASET_SOURCE,
    tier: 'free',
    models: [
      {
        name: 'Gemini Flash Exact',
        category: 'Text-out models',
        id: 'models/gemini-2.5-flash',
        verified: true,
        verifiedAt: timestamp,
        supportedMethods: ['generateContent'],
        rpm: 15,
        tpm: 100000,
        rpd: 1500,
      },
      {
        name: 'Gemini Pro Conflict',
        category: 'Text-out models',
        id: 'wrong-pro-id',
        verified: true,
        verifiedAt: timestamp,
        supportedMethods: ['generateContent'],
        rpm: 5,
        tpm: 50000,
        rpd: 100,
      },
      {
        name: 'Gemini Lite Missing',
        category: 'Text-out models',
        id: null,
        verified: false,
        verifiedAt: null,
        supportedMethods: null,
        rpm: 30,
        tpm: 200000,
        rpd: 3000,
      },
      {
        name: 'Gemini Ambiguous',
        category: 'Text-out models',
        id: 'no-such-id',
        verified: false,
        verifiedAt: null,
        supportedMethods: null,
        rpm: 10,
        tpm: 10000,
        rpd: 200,
      },
      {
        name: 'gemini flash exact',
        category: 'Other models',
        id: null,
        verified: false,
        verifiedAt: null,
        supportedMethods: null,
        rpm: 1,
        tpm: null,
        rpd: 'unlimited',
      },
    ],
    tools: [
      {
        name: 'Gemini Flash Exact',
        tool: 'Search grounding',
        id: 'google_search',
        verified: false,
        verifiedAt: null,
        supportedMethods: null,
        rpm: null,
        tpm: null,
        rpd: 500,
      },
    ],
  }
}

test('catalog client follows pagination, enforces safe options, caches and deduplicates', async () => {
  const calls: { url: string; init: RequestInit | undefined }[] = []
  let currentTime = 1_000_000
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input)
    calls.push({ url, init })
    const parsed = new URL(url)
    assert.equal(parsed.origin + parsed.pathname, 'https://generativelanguage.googleapis.com/v1beta/models')
    assert.equal(parsed.searchParams.get('pageSize'), '1000')
    assert.equal(parsed.searchParams.has('key'), false)
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), testApiKey)
    assert.equal(init?.redirect, 'error')
    if (!parsed.searchParams.get('pageToken')) {
      return new Response(JSON.stringify({
        models: [
          { name: 'models/gemini-2.5-flash', displayName: 'Different Display' },
          { name: 'models/gemini-2.5-pro', displayName: 'Gemini Pro Conflict' },
          { name: 'models/gemini-ambiguous-a', displayName: 'Gemini Ambiguous' },
        ],
        nextPageToken: 'page-2',
      }))
    }
    assert.equal(parsed.searchParams.get('pageToken'), 'page-2')
    return new Response(JSON.stringify({
      models: [
        { name: 'models/gemini-2.5-flash-lite', displayName: 'Gemini Lite Missing' },
        { name: 'models/gemini-ambiguous-b', displayName: 'Gemini Ambiguous' },
      ],
    }))
  }

  const getCatalog = createCatalogClient({ apiKey: testApiKey, fetchFn, now: () => currentTime, ttlMs: 10_000 })
  const [first, second] = await Promise.all([getCatalog(), getCatalog()])
  assert.equal(calls.length, 2)
  assert.equal(first, second)
  assert.ok(first)
  const cached = await getCatalog()
  assert.equal(cached, first)
  assert.equal(calls.length, 2)

  const published: PublishedDataset = { ...sampleCandidate(), publishedAt: timestamp }
  const enriched = enrichDatasetWithCatalog(published, first)
  assert.deepEqual(enriched.models.map(m => [m.id, m.verified, m.apiVerified, m.apiMatchedId, m.apiMatchBasis]), [
    ['models/gemini-2.5-flash', true, true, 'gemini-2.5-flash', 'id'],
    ['wrong-pro-id', true, true, 'gemini-2.5-pro', 'displayName'],
    [null, false, true, 'gemini-2.5-flash-lite', 'displayName'],
    ['no-such-id', false, false, null, null],
    [null, false, false, null, null],
  ])
  assert.equal('apiVerified' in enriched.tools[0], false)
  assert.equal('apiMatchedId' in enriched.tools[0], false)
  assert.equal('apiMatchBasis' in enriched.tools[0], false)
  assert.deepEqual(validatePublicDataset(enriched), enriched)

  currentTime += 10_001
  await getCatalog()
  assert.equal(calls.length, 4)
})

test('catalog client discards entire catalog on cycles, malformed partial pages, errors and missing key', async () => {
  let fetchCalls = 0
  const missing = createCatalogClient({ apiKey: '', fetchFn: async () => { fetchCalls++; return new Response('{}') } })
  assert.equal(await missing(), null)
  assert.equal(fetchCalls, 0)

  let now = 5_000
  const cyclic = createCatalogClient({
    apiKey: testApiKey,
    now: () => now,
    errorBackoffMs: 30_000,
    fetchFn: async () => {
      fetchCalls++
      return new Response(JSON.stringify({
        models: [{ name: 'models/gemini-2.5-flash', displayName: 'Flash' }],
        nextPageToken: 'loop',
      }))
    },
  })
  assert.equal(await cyclic(), null)
  assert.equal(fetchCalls, 2)
  assert.equal(await cyclic(), null)
  assert.equal(fetchCalls, 2)

  now += 31_000
  let page = 0
  const partialBad = createCatalogClient({
    apiKey: testApiKey,
    now: () => now,
    fetchFn: async () => {
      page++
      if (page === 1) {
        return new Response(JSON.stringify({
          models: [{ name: 'models/gemini-2.5-flash', displayName: 'Flash' }],
          nextPageToken: 'next',
        }))
      }
      return new Response(JSON.stringify({ models: [{ name: 123 }] }))
    },
  })
  assert.equal(await partialBad(), null)
  assert.equal(page, 2)
})

test('handleDatasetRequest enriches public formats and publish responses without altering stored data or allowing forged fields', async () => {
  let stored: { data: PublishedDataset; etag: string } | null = null
  let version = 0
  const store: DatasetStore = {
    async read() {
      return stored ? structuredClone(stored) : null
    },
    async write(dataset, etag) {
      if ((stored?.etag ?? null) !== etag) return false
      stored = { data: structuredClone(dataset), etag: String(++version) }
      return true
    },
  }
  const getCatalog = createCatalogClient({
    apiKey: testApiKey,
    fetchFn: async () => new Response(JSON.stringify({
      models: [
        { name: 'models/gemini-2.5-flash', displayName: 'Gemini Flash Exact' },
        { name: 'models/gemini-2.5-pro', displayName: 'Gemini Pro Conflict' },
        { name: 'models/gemini-2.5-flash-lite', displayName: 'Gemini Lite Missing' },
      ],
    })),
  })

  const forged = sampleCandidate()
  forged.models[0] = { ...forged.models[0], apiVerified: true, apiMatchedId: 'gemini-2.5-flash', apiMatchBasis: 'id' } as typeof forged.models[0]
  const forgedResp = await handleDatasetRequest(
    new Request('http://localhost/api/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + testToken },
      body: JSON.stringify({ dataset: forged, expectedPublishedAt: null, confirmRemoval: false }),
    }),
    () => store,
    testToken,
    getCatalog,
  )
  assert.equal(forgedResp.status, 400)
  assert.equal(stored, null)

  const publishResp = await handleDatasetRequest(
    new Request('http://localhost/api/publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + testToken },
      body: JSON.stringify({ dataset: sampleCandidate(), expectedPublishedAt: null, confirmRemoval: false }),
    }),
    () => store,
    testToken,
    getCatalog,
  )
  assert.equal(publishResp.status, 200)
  const publishJson = validatePublicDataset(await publishResp.json())
  assert.equal(publishJson.models[0].apiVerified, true)
  assert.equal(publishJson.models[0].apiMatchedId, 'gemini-2.5-flash')
  assert.equal(publishJson.models[0].apiMatchBasis, 'id')
  assert.equal(publishJson.models[1].id, 'wrong-pro-id')
  assert.equal(publishJson.models[1].verified, true)
  assert.equal(publishJson.models[1].apiVerified, true)
  assert.equal(publishJson.models[1].apiMatchedId, 'gemini-2.5-pro')
  assert.equal(publishJson.models[1].apiMatchBasis, 'displayName')
  assert.equal(publishJson.models[2].id, null)
  assert.equal(publishJson.models[2].verified, false)
  assert.equal(publishJson.models[2].apiVerified, true)
  assert.equal(publishJson.models[2].apiMatchedId, 'gemini-2.5-flash-lite')
  assert.equal(publishJson.models[2].apiMatchBasis, 'displayName')
  assert.equal(publishJson.models[3].apiVerified, false)
  assert.equal(publishJson.models[3].apiMatchedId, null)
  assert.equal(publishJson.models[3].apiMatchBasis, null)

  assert.ok(stored)
  const persisted = validatePublishedDataset((stored as { data: PublishedDataset }).data)
  assert.equal('apiVerified' in persisted.models[0], false)
  assert.equal('apiMatchedId' in persisted.models[0], false)
  assert.equal('apiMatchBasis' in persisted.models[0], false)

  for (const path of ['/models.json', '/models.md', '/models.html', '/llms.txt']) {
    const res = await handleDatasetRequest(new Request('http://localhost' + path), () => store, testToken, getCatalog)
    assert.equal(res.status, 200)
    const text = await res.text()
    assert.doesNotMatch(text, new RegExp(testApiKey))
    assert.doesNotMatch(text, new RegExp(testToken))
    assert.ok(text.includes('gemini-2.5-pro'))
    if (path === '/models.json') {
      const parsed = validatePublicDataset(JSON.parse(text))
      assert.equal(parsed.models[0].apiVerified, true)
      assert.equal(parsed.models[0].apiMatchBasis, 'id')
      assert.equal(parsed.models[1].apiVerified, true)
      assert.equal(parsed.models[1].apiMatchBasis, 'displayName')
      assert.equal(parsed.models[2].apiVerified, true)
      assert.equal(parsed.models[2].apiMatchBasis, 'displayName')
      assert.equal(parsed.models[3].apiVerified, false)
      assert.equal(parsed.models[3].apiMatchBasis, null)
    } else {
      assert.ok(text.includes('API Verified'))
      assert.ok(text.includes('API Matched ID'))
      assert.ok(text.includes('API Match Basis'))
    }
    if (path === '/llms.txt') {
      assert.match(text, /authoritative/i)
      assert.match(text, /apiVerified/)
      assert.match(text, /apiMatchedId/)
      assert.match(text, /apiMatchBasis/)
    }
  }

  const fallback = await handleDatasetRequest(
    new Request('http://localhost/models.json'),
    () => store,
    testToken,
    async () => { throw new Error('upstream failed') },
  )
  assert.equal(fallback.status, 200)
  const fallbackJson = validatePublishedDataset(await fallback.json())
  assert.equal(fallbackJson.models.length, 5)

  assert.throws(() => validatePublicDataset({
    ...publishJson,
    models: [{ ...publishJson.models[0], apiVerified: true, apiMatchedId: 'wrong-id', apiMatchBasis: 'id' }, ...publishJson.models.slice(1)],
  }))
  const { apiMatchedId: _omittedMatchedId, ...missingMatchedId } = publishJson.models[0]
  assert.throws(() => validatePublicDataset({
    ...publishJson,
    models: [missingMatchedId, ...publishJson.models.slice(1)],
  }))
  const { apiMatchBasis: _omittedBasis, ...missingBasis } = publishJson.models[0]
  assert.throws(() => validatePublicDataset({
    ...publishJson,
    models: [missingBasis, ...publishJson.models.slice(1)],
  }))
  assert.throws(() => validatePublicDataset({
    ...publishJson,
    models: [{ ...publishJson.models[0], apiMatchBasis: 'fuzzy' }, ...publishJson.models.slice(1)],
  }))
  assert.throws(() => validatePublicDataset({
    ...publishJson,
    models: [{ ...publishJson.models[3], apiVerified: false, apiMatchedId: 'gemini-2.5-pro', apiMatchBasis: 'displayName' }, ...publishJson.models.slice(4)],
  }))
})
