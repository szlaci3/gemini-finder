import assert from 'node:assert/strict'
import test from 'node:test'
import { isPaidOnly, matchSearch, parseLimits, parseTable, sortRows } from '../src/limits.ts'
import { importTable, restore } from '../src/storage.ts'

const header = 'Model\tCategory\tRPM\tTPM\tRPD\tCharts'

test('identifies paid-only models and tools using numeric zero and missing limits', () => {
  assert.equal(isPaidOnly({ RPM: '0', TPM: '0.0', RPD: '0K' }), true)
  assert.equal(isPaidOnly({ RPM: '-', TPM: '-', RPD: '0' }), true)
  assert.equal(isPaidOnly({ RPM: '-', TPM: '-', RPD: '1.5K' }), false)
  assert.equal(isPaidOnly({ RPM: 'Unlimited', TPM: '0', RPD: '0' }), false)
})
const input = [
  header,
  'Gemini Live 1\tLive API\t0 / 5\t0 / 65K\t0 / 20\t',
  'Gemini Live Duplex 1\tLive API\t0 / 5\t0 / 65K\t0 / 5',
  'Gemini Decision 2\tDecisions API\t0 / 200\t0 / 50K\t0 / 10K\t',
].join('\r\n')

const clipboard = [
  'Model', 'Category', 'RPM', 'TPM', 'RPD', 'Charts',
  'Gemini Live 1', 'Live API\t', '0 / 5', '0 / 65K', '0 / 20',
  'Gemini Live Duplex 1', 'Live API\t', '0 / 5', '0 / 65K', '0 / 5',
  'Gemini Decision 2', 'Decisions API\t', '0 / 200', '0 / 50K', '0 / 10K',
].join('\n')

const tables = [
  'Model', 'Category', 'RPM', 'TPM', 'RPD', 'Charts',
  'Live', 'Audio\t', '0 / Unlimited', '-\t', '2 / Unlimited',
  'Tools',
  'Live', 'Map grounding\t-\t-\t', '0 / 0',
  'Default', 'Search grounding\t-\t-\t', '1 / 1.5K',
].join('\n')
const page = 'Rate limits\nModel\nOverview\n' + tables + '\nPeak usage trends\nModel\nTools\nNo data'

test('imports both tables with mixed separators and ignores surrounding page content', () => {
  const expected = {
    rows: [{ Model: 'Live', Category: 'Audio', RPM: 'Unlimited', TPM: '-', RPD: 'Unlimited' }],
    tools: [
      { Model: 'Live', Tool: 'Map grounding', RPM: '-', TPM: '-', RPD: '0' },
      { Model: 'Default', Tool: 'Search grounding', RPM: '-', TPM: '-', RPD: '1.5K' },
    ],
  }
  assert.deepEqual(parseLimits(page), expected)
  assert.deepEqual(parseLimits(tables), expected)
  assert.deepEqual(parseLimits(clipboard + '\nPeak usage trends\nTools'), { rows: parseTable(input), tools: [] })
})

test('requires a complete page header and valid rows inside both sections', () => {
  for (const bad of [page.replace('Charts\n', ''), page.replace('Tools', 'extra\nTools'),
    tables.replace('Map grounding', 'unknown'), tables.replace('1 / 1.5K', 'invalid'),
    tables + '\nextra', clipboard + '\nTools']) {
    assert.throws(() => parseLimits(bad))
  }
})

test('line-separated cells match TSV with or without the Charts header', () => {
  const expected = parseTable(input)
  assert.deepEqual(parseTable(clipboard), expected)
  assert.deepEqual(parseTable(clipboard.replace('Charts\n', '').replaceAll('\n', '\r\n \r\n')), expected)
})

test('rejects malformed line-separated headers and incomplete or invalid final rows', () => {
  assert.throws(() => parseTable(clipboard.replace('RPM\nTPM', 'TPM\nRPM')))
  assert.throws(() => parseTable(clipboard.replace('0 / 10K', '')), /row 3/)
  assert.throws(() => parseTable(clipboard.replace('0 / 10K', 'bad / 10K')), /row 3/)
})

test('TSV drops usage and Charts, including an omitted final Charts cell', () => {
  const rows = parseTable(input)
  assert.equal(rows.length, 3)
  assert.deepEqual(rows[0], {
    Model: 'Gemini Live 1', Category: 'Live API', RPM: '5', TPM: '65K', RPD: '20',
  })
})

test('Markdown maps reordered headers and preserves limit formatting', () => {
  assert.deepEqual(parseTable([
    '| Category | Model | rpd | TPM | RPM |',
    '| :--- | --- | ---: | ---: | ---: |',
    '| Live | Model 2 | 4 / 1,000 | 20K / 1.5M | 10 |',
  ].join('\n')), [{
    Model: 'Model 2', Category: 'Live', RPM: '10', TPM: '1.5M', RPD: '1,000',
  }])
})

test('rejects empty tables, duplicate or missing headers and malformed rows', () => {
  for (const bad of ['', header, input.replace('RPD', 'RPM'), input.replace('Category', 'Other'),
    input.replace('0 / 20', '0 / 20KB'), input.replace('0 / 5', '0 / 2 / 3'),
    input.replace('Live API', ''), input + '\npartial', input.replaceAll('\t', '|')]) {
    assert.throws(() => parseTable(bad))
  }
})

test('sorts by numeric magnitude without changing import order', () => {
  const rows = parseTable(input)
  assert.deepEqual(sortRows(rows, { column: 'RPD', direction: 'descending' }).map(r => r.RPD),
    ['10K', '20', '5'])
  rows[0].TPM = '1.5M'
  rows[2].TPM = '800,000'
  assert.deepEqual(sortRows(rows, { column: 'TPM', direction: 'ascending' }).map(r => r.TPM),
    ['65K', '800,000', '1.5M'])
  assert.equal(rows[0].RPD, '20')
})

test('sorts Unlimited above numbers and keeps missing limits last', () => {
  const rows = ['-', '0', 'Unlimited', '1.5K'].map(RPD => ({ RPD }))
  assert.deepEqual(sortRows(rows, { column: 'RPD', direction: 'descending' }).map(r => r.RPD),
    ['Unlimited', '1.5K', '0', '-'])
  assert.deepEqual(sortRows(rows, { column: 'RPD', direction: 'ascending' }).map(r => r.RPD),
    ['0', '1.5K', 'Unlimited', '-'])
})

test('sorts text naturally and keeps missing IDs last in either direction', () => {
  const rows = parseTable(input).map(row => ({ ...row, 'Model ID': null as string | null }))
  rows[1]['Model ID'] = 'model-10'
  rows[2]['Model ID'] = 'model-2'
  for (const direction of ['ascending', 'descending'] as const) {
    const ids = sortRows(rows, { column: 'Model ID', direction }).map(r => r['Model ID'])
    assert.deepEqual(ids, direction === 'ascending'
      ? ['model-2', 'model-10', null] : ['model-10', 'model-2', null])
  }
})

test('restores a complete snapshot and keeps it through invalid imports and write failures', () => {
  const storage = new Map<string, string>()
  const local = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value) },
  }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local })
  assert.equal(restore(), null)
  const saved = importTable(page)
  assert.deepEqual(restore(), saved)
  assert.throws(() => importTable(tables.replace('1 / 1.5K', '')), /tool row 2/)
  assert.equal(new Date(saved.updated).toISOString(), saved.updated)
  assert.throws(() => importTable(input + '\ninvalid'))
  assert.deepEqual(restore(), saved)
  local.setItem = () => { throw new Error('quota exceeded') }
  assert.throws(() => importTable(input.replace('65K', '90K')), /Could not save/)
  assert.deepEqual(restore(), saved)

  const [key] = storage.keys()
  const legacy = { rows: parseTable(input), updated: saved.updated }
  storage.set(key, JSON.stringify(legacy))
  assert.deepEqual(restore(), { ...legacy, tools: [], metadata: {} })

  for (const bad of ['{', 'null', JSON.stringify({ ...saved, tools: [null] }),
    JSON.stringify({ ...saved, updated: 'yesterday' }),
    JSON.stringify({ ...saved, rows: [] }), JSON.stringify({ ...saved, rows: [null] }),
    JSON.stringify({ ...saved, rows: [{ ...saved.rows[0], RPM: 'x' }] })]) {
    storage.set(key, bad)
    assert.equal(restore(), null)
  }
})

test('matches trimmed case-insensitive substrings of model name or metadata id', () => {
  const row = { Model: 'Gemini 1.5 Flash', metadata: { id: 'models/gemini-1.5-flash-latest' } }
  assert.equal(matchSearch(row, ''), true)
  assert.equal(matchSearch(row, '   '), true)
  assert.equal(matchSearch(row, 'flash'), true)
  assert.equal(matchSearch(row, 'FLASH'), true)
  assert.equal(matchSearch(row, '1.5-FLASH'), true)
  assert.equal(matchSearch(row, 'models/'), true)
  assert.equal(matchSearch(row, 'pro'), false)
})

