import assert from 'node:assert/strict'
import test from 'node:test'
import { changeId, duplicateIds, lookupMethods, metadataFor, normalizeId, parseMethods, rowKey, toggleVerified } from '../src/metadata.ts'
import { importTable, restore, saveMetadata } from '../src/storage.ts'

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

test('explicit null overrides a default while unrelated edits leave defaults available', () => {
  const defaults = { row: id }
  assert.equal(metadataFor('row', {}, defaults).id, id)
  assert.equal(metadataFor('row', { row: { comment: 'note' } }, defaults).id, id)
  assert.deepEqual(metadataFor('row', { row: { id: null } }, defaults), empty)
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
  assert.equal(metadataFor(map, snapshot.metadata, { [map]: id }).id, null)
  assert.equal(metadataFor(model, snapshot.metadata).verifiedAt, now.toISOString())
  assert.deepEqual(metadataFor(search, snapshot.metadata).supportedGenerationMethods, ['custom'])
  local.setItem = () => { throw new Error('quota exceeded') }
  assert.throws(() => saveMetadata(snapshot, model, { id: null }), /Could not save/)
  assert.deepEqual(restore(), snapshot)
})
