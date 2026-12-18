import assert from 'node:assert/strict'
import test from 'node:test'
import { changeId, duplicateIds, lookupMethods, metadataFor, normalizeId, parseMethods, rowKey, toggleVerified } from '../src/metadata.ts'
import { importTable, restore, saveMetadata } from '../src/storage.ts'
import { modelDefaults } from '../src/model-defaults.ts'
import catalogue from '../src/model-methods.json' with { type: 'json' }

const id = 'gemini-2.5-flash-preview-tts'
const now = new Date('2026-01-01T00:00:00.000Z')
const later = new Date('2026-01-02T00:00:00.000Z')
const empty = metadataFor('row', {})

test('normalizes IDs, looks up methods and resets verification only on a changed identifier', () => {
  for (const value of [null, '', '  ', ' NuLL ']) assert.equal(normalizeId(value), null)
  assert.equal(normalizeId('  ' + id), id)
  assert.deepEqual(lookupMethods(id), ['countTokens', 'generateContent'])
  assert.deepEqual(lookupMethods('models/' + id), lookupMethods(id))
  assert.equal(lookupMethods('unknown'), null)
  assert.equal(lookupMethods('gemini-live-1'), null)
  const identified = { ...empty, ...changeId(empty, id) }
  assert.deepEqual(toggleVerified(empty, true, now), {})
  assert.deepEqual(toggleVerified(identified, false, now), {})
  const verified = { ...identified, ...toggleVerified(identified, true, now) }
  assert.equal(verified.verified, true)
  assert.equal(verified.verifiedAt, now.toISOString())
  assert.deepEqual(toggleVerified(verified, false, later), {})
  assert.deepEqual(toggleVerified(verified, true, later), { verified: false, verifiedAt: later.toISOString() })
  assert.deepEqual(changeId(verified, ' ' + id + ' '), { id })
  assert.deepEqual(changeId(verified, 'NULL'), { id: null, verified: false, verifiedAt: null, supportedGenerationMethods: null })
  assert.deepEqual(parseMethods(' generateContent, countTokens, generateContent, '), ['generateContent', 'countTokens'])
  assert.equal(parseMethods(' Null '), null)
  assert.equal(parseMethods(' , '), null)
  assert.deepEqual([...duplicateIds([empty, identified, { ...identified, id: 'models/' + id }])], ['models/' + id])
})

test('all 52 model defaults use catalogue identifiers and start unverified', () => {
  const keys = new Set<string>()
  for (const [Model, Category, id, comment = ''] of modelDefaults) {
    const key = rowKey({ Model, Category })
    keys.add(key)
    if (id !== null) {
      assert.ok(!id.startsWith('models/'))
      assert.ok(Object.hasOwn(catalogue, 'models/' + id), id)
    }
    assert.deepEqual(metadataFor(key, {}), {
      id, comment, verified: false, verifiedAt: null, supportedGenerationMethods: lookupMethods(id),
    })
    assert.deepEqual(metadataFor(rowKey({ Model, Tool: 'Map grounding' }), {}), empty)
  }
  assert.equal(modelDefaults.length, 52)
  assert.equal(keys.size, 52)
  assert.deepEqual(metadataFor(rowKey({ Model: 'Gemini Decision 2', Category: 'Decisions API' }), {}), {
    ...empty, id: 'gemini-decision-2', supportedGenerationMethods: ['createDecision'],
  })
  assert.equal(metadataFor(rowKey({ Model: 'Gemini 2.5 Flash TTS', Category: 'Multi-modal generative models' }), {}).id, id)
  const nano = metadataFor(rowKey({ Model: 'Nano Banana Pro (Gemini 3 Pro Image)', Category: 'Multi-modal generative models' }), {})
  assert.equal(nano.id, 'gemini-3-pro-image')
  assert.match(nano.comment, /gemini-3-pro-image-preview.*nano-banana-pro-preview/)
  assert.equal(metadataFor(rowKey({ Model: 'Gemini 2 Flash', Category: 'Text-out models' }), {}).id, null)
  assert.equal(metadataFor(rowKey({ Model: 'Gemini Live 1', Category: 'Live API' }), {}).supportedGenerationMethods, null)
})

test('saved metadata overrides each default field including explicit blank and null values', () => {
  const row = rowKey({ Model: 'Antigravity', Category: 'Agents' })
  const initial = metadataFor(row, {})
  assert.equal(initial.id, 'antigravity-preview-09-2026')
  assert.match(initial.comment, /antigravity-preview-05-2026.*antigravity-preview-latest/)
  assert.deepEqual(metadataFor(row, { [row]: { comment: '' } }), { ...initial, comment: '' })
  assert.deepEqual(metadataFor(row, { [row]: { id: null } }), { ...initial, id: null, supportedGenerationMethods: null })
  const manual = { id, verified: true, verifiedAt: now.toISOString(), comment: '', supportedGenerationMethods: ['custom'] }
  assert.deepEqual(metadataFor(row, { [row]: manual }), manual)
  assert.deepEqual(metadataFor(row, { [row]: { ...manual, verified: false, supportedGenerationMethods: null } }),
    { ...manual, verified: false, supportedGenerationMethods: null })
})

test('metadata survives migration, refresh, reimports and omitted rows with distinct identities', () => {
  const storage = new Map<string, string>()
  const local = { getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value) } }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local })
  const page = 'Model\nCategory\nRPM\nTPM\nRPD\nCharts\nLive\nAudio\n5\n65K\n20\nTools\nLive\nMap grounding\n-\n-\n0\nLive\nSearch grounding\n-\n-\n10'
  let snapshot = importTable(page)
  const model = rowKey(snapshot.rows[0])
  const [map, search] = snapshot.tools.map(rowKey)
  assert.equal(new Set([model, map, search]).size, 3)
  const [key] = storage.keys()
  storage.set(key, JSON.stringify({ rows: [{ ...snapshot.rows[0], 'Model ID': id }], updated: snapshot.updated }))
  snapshot = restore()!
  assert.equal(metadataFor(model, snapshot.metadata).id, id)
  assert.deepEqual(metadataFor(model, snapshot.metadata).supportedGenerationMethods, lookupMethods(id))
  snapshot = importTable(page)
  snapshot = saveMetadata(snapshot, model, { ...toggleVerified(metadataFor(model, snapshot.metadata), true, now), comment: 'model note' })
  snapshot = saveMetadata(snapshot, map, { id: null, comment: 'map note' })
  snapshot = saveMetadata(snapshot, search, { ...changeId(empty, 'tool-id'), supportedGenerationMethods: ['custom'] })
  assert.deepEqual(restore(), snapshot)
  const metadata = snapshot.metadata
  snapshot = importTable('Model\tCategory\tRPM\tTPM\tRPD\nOther\tText\t1\t2\t3')
  assert.deepEqual(snapshot.metadata, metadata)
  snapshot = importTable(page.replace('65K', '90K'))
  assert.deepEqual(snapshot.metadata, metadata)
  assert.equal(metadataFor(map, snapshot.metadata).id, null)
  assert.equal(metadataFor(model, snapshot.metadata).verifiedAt, now.toISOString())
  assert.deepEqual(metadataFor(search, snapshot.metadata).supportedGenerationMethods, ['custom'])
  local.setItem = () => { throw new Error('quota exceeded') }
  assert.throws(() => saveMetadata(snapshot, model, { id: null }), /Could not save/)
  assert.deepEqual(restore(), snapshot)
})

test('raw legacy null placeholders receive defaults while persisted overrides survive reimport', () => {
  const storage = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value) },
  } })
  const page = 'Model\tCategory\tRPM\tTPM\tRPD\nAntigravity\tAgents\t1\t2\t3'
  let snapshot = importTable(page)
  const row = rowKey(snapshot.rows[0])
  const [key] = storage.keys()
  const legacy = { rows: [{ ...snapshot.rows[0], 'Model ID': null }], updated: snapshot.updated }
  storage.set(key, JSON.stringify(legacy))
  snapshot = restore()!
  assert.deepEqual(snapshot.metadata, {})
  assert.equal(metadataFor(row, snapshot.metadata).id, 'antigravity-preview-09-2026')
  const override = { id: null, comment: '', verified: false, verifiedAt: now.toISOString(), supportedGenerationMethods: null }
  for (const legacyId of [null, id]) {
    storage.set(key, JSON.stringify({ ...legacy, rows: [{ ...legacy.rows[0], 'Model ID': legacyId }],
      metadata: { [row]: override } }))
    assert.deepEqual(restore()!.metadata, { [row]: override })
  }
  snapshot = importTable(page)
  assert.deepEqual(snapshot.metadata, { [row]: override })
  assert.deepEqual(metadataFor(row, restore()!.metadata), override)
})
