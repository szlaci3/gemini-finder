import { exactLimitValue, parseLimits, toolTypes, validRow, validTool, type Row, type ToolRow } from './limits.ts'
import { metadataFor, normalizeId, rowKey, type Metadata, type MetadataMap } from './metadata.ts'

const key = 'gemini-finder.limits'
export type Snapshot = ReturnType<typeof parseLimits> & { updated: string; metadata: MetadataMap }

export const DATASET_SOURCE = 'Google AI Studio rate limits'
export const DATASET_TIERS = ['free', 'tier-1', 'tier-2', 'tier-3'] as const
export type DatasetTier = typeof DATASET_TIERS[number]
export type RateLimit = number | null | 'unlimited'

type PublicRecord = {
  name: string
  id: string | null
  verified: boolean
  verifiedAt: string | null
  supportedMethods: string[] | null
  rpm: RateLimit
  tpm: RateLimit
  rpd: RateLimit
}

export type ModelRecord = PublicRecord & { category: string }
export type ToolRecord = PublicRecord & { tool: typeof toolTypes[number] }

type Dataset = {
  schemaVersion: 1
  source: typeof DATASET_SOURCE
  models: ModelRecord[]
  tools: ToolRecord[]
}
export type DatasetCandidate = Dataset & { tier: DatasetTier }
export type PublishedDataset = Dataset & { tier: DatasetTier | null; publishedAt: string | null }
export type PublishRequest = {
  dataset: DatasetCandidate
  expectedPublishedAt: string | null
  confirmRemoval: boolean
}

// Keep the schema's supported AI Studio categories stable across catalogue updates.
const categories = new Set(['Live API', 'Decisions API', 'Multi-modal generative models', 'Text-out models', 'Agents', 'Other models'])
const commonKeys = ['name', 'id', 'verified', 'verifiedAt', 'supportedMethods', 'rpm', 'tpm', 'rpd']
const datasetKeys = ['schemaVersion', 'source', 'tier', 'models', 'tools']
const privateText = /AIza[\w-]{20,}|(?:\b(?:sk|pk|ghp|gho|github_pat|xoxb|xoxp)[_-][\w-]{12,})|\bAKIA[A-Z0-9]{16}\b|\bBearer\s+\S+|projects\s*\/|\b(?:api[_ -]?key|password|credential|secret|project[_ -]?id)\s*[:=]|[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}/i

function requireValid(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function object(value: unknown, keys: string[], label: string): Record<string, unknown> {
  requireValid(value !== null && typeof value === 'object' && !Array.isArray(value), label + ' must be an object.')
  const record = value as Record<string, unknown>
  requireValid(Object.keys(record).length === keys.length && keys.every(field => Object.hasOwn(record, field)),
    label + ' has missing or unexpected fields.')
  return record
}

function safeText(value: unknown, max: number, label: string): string {
  requireValid(typeof value === 'string' && value.length > 0 && value.length <= max &&
    value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value) && !privateText.test(value),
    label + ' must be bounded public text without private identifiers or credentials.')
  return value
}

export function isIsoTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
}

export function isValidTier(value: unknown): value is DatasetTier {
  return DATASET_TIERS.some(tier => tier === value)
}

function rate(value: unknown): RateLimit {
  requireValid(value === null || value === 'unlimited' ||
    (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0),
    'Limits must be nonnegative safe integers, null or "unlimited".')
  return value
}

function publicRecord(record: Record<string, unknown>): PublicRecord {
  const name = safeText(record.name, 160, 'Name')
  const id = record.id === null ? null : safeText(record.id, 160, 'ID')
  requireValid(id === null || (/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(id) && id.toLowerCase() !== 'null'),
    'ID must be a model or tool identifier, or null.')
  const { verified, verifiedAt } = record
  requireValid(typeof verified === 'boolean' && (verifiedAt === null || isIsoTimestamp(verifiedAt)) &&
    (!verified || (id !== null && verifiedAt !== null)), 'Invalid verification metadata.')
  let supportedMethods: string[] | null = null
  if (record.supportedMethods !== null) {
    requireValid(Array.isArray(record.supportedMethods) && record.supportedMethods.length > 0 &&
      record.supportedMethods.length <= 50, 'Methods must be a nonempty array or null.')
    supportedMethods = record.supportedMethods.map(method => safeText(method, 80, 'Method'))
    requireValid(supportedMethods.every(method => /^[A-Za-z][A-Za-z0-9._:-]*$/.test(method)) &&
      new Set(supportedMethods).size === supportedMethods.length, 'Invalid or duplicate method identifier.')
  }
  return { name, id, verified, verifiedAt, supportedMethods, rpm: rate(record.rpm), tpm: rate(record.tpm), rpd: rate(record.rpd) }
}

function identity(record: ModelRecord | ToolRecord) {
  return 'category' in record ? rowKey({ Model: record.name, Category: record.category })
    : rowKey({ Model: record.name, Tool: record.tool })
}

function unique<T>(items: T[], keyFor: (item: T) => string) {
  requireValid(new Set(items.map(keyFor)).size === items.length, 'Duplicate row identity.')
  return items
}

function records<T>(value: unknown, convert: (item: unknown) => T): T[] {
  requireValid(Array.isArray(value) && value.length <= 500, 'Expected an array of up to 500 records.')
  return value.map(convert)
}

function datasetFields(record: Record<string, unknown>): Dataset {
  requireValid(record.schemaVersion === 1 && record.source === DATASET_SOURCE, 'Invalid schema version or source.')
  const models = unique(records(record.models, item => {
    const row = object(item, [...commonKeys, 'category'], 'Model')
    requireValid(typeof row.category === 'string' && categories.has(row.category), 'Unknown AI Studio model category.')
    return { ...publicRecord(row), category: row.category }
  }), identity)
  const tools = unique(records(record.tools, item => {
    const row = object(item, [...commonKeys, 'tool'], 'Tool')
    const tool = toolTypes.find(value => value === row.tool)
    requireValid(tool, 'Unknown AI Studio tool type.')
    return { ...publicRecord(row), tool }
  }), identity)
  return { schemaVersion: 1, source: DATASET_SOURCE, models, tools }
}

export function validateDatasetCandidate(input: unknown): DatasetCandidate {
  const record = object(input, datasetKeys, 'Dataset candidate')
  const dataset = datasetFields(record)
  requireValid(isValidTier(record.tier), 'Select a valid AI Studio tier.')
  requireValid(dataset.models.length > 0, 'Include at least one model.')
  return { ...dataset, tier: record.tier }
}

export function validatePublishedDataset(input: unknown): PublishedDataset {
  const record = object(input, [...datasetKeys, 'publishedAt'], 'Published dataset')
  const { publishedAt, tier } = record
  const dataset = datasetFields(record)
  if (publishedAt === null) {
    requireValid(tier === null && dataset.models.length === 0 && dataset.tools.length === 0, 'Invalid unpublished dataset.')
    return emptyPublishedDataset()
  }
  requireValid(isIsoTimestamp(publishedAt) && isValidTier(tier) && dataset.models.length > 0, 'Invalid published dataset.')
  return { ...dataset, publishedAt, tier }
}

export function validatePublishRequest(input: unknown): PublishRequest {
  const { dataset, expectedPublishedAt, confirmRemoval } = object(input,
    ['dataset', 'expectedPublishedAt', 'confirmRemoval'], 'Publish request')
  requireValid(expectedPublishedAt === null || isIsoTimestamp(expectedPublishedAt), 'Invalid publication revision.')
  requireValid(typeof confirmRemoval === 'boolean', 'Missing removal confirmation.')
  return { dataset: validateDatasetCandidate(dataset), expectedPublishedAt, confirmRemoval }
}

export function emptyPublishedDataset(): PublishedDataset {
  return { schemaVersion: 1, source: DATASET_SOURCE, publishedAt: null, tier: null, models: [], tools: [] }
}

export function removedIdentities(current: PublishedDataset, candidate: DatasetCandidate): string[] {
  const next = new Set([...candidate.models, ...candidate.tools].map(identity))
  return [...current.models, ...current.tools].filter(row => !next.has(identity(row)))
    .map(row => row.name + ' (' + ('category' in row ? row.category : row.tool) + ')')
}

export function toRateLimit(value: string): RateLimit {
  const parsed = exactLimitValue(value)
  return rate(parsed === Infinity ? 'unlimited' : parsed)
}

export function formatRateLimit(value: RateLimit): string {
  if (value === null) return '-'
  if (value === 'unlimited') return 'Unlimited'
  return value.toLocaleString('en-US')
}

export function buildCandidateFromSnapshot(snapshot: Snapshot, tier: DatasetTier): DatasetCandidate {
  function convert(row: Row | ToolRow): PublicRecord {
    const meta = metadataFor(rowKey(row), snapshot.metadata)
    return {
      name: row.Model, id: normalizeId(meta.id), verified: meta.verified, verifiedAt: meta.verifiedAt,
      supportedMethods: meta.supportedGenerationMethods,
      rpm: toRateLimit(row.RPM), tpm: toRateLimit(row.TPM), rpd: toRateLimit(row.RPD),
    }
  }
  return validateDatasetCandidate({
    schemaVersion: 1, source: DATASET_SOURCE, tier,
    models: snapshot.rows.map(row => ({ ...convert(row), category: row.Category })),
    tools: snapshot.tools.map(row => ({ ...convert(row), tool: row.Tool })),
  })
}

export function snapshotFromDataset(dataset: PublishedDataset): Snapshot {
  const metadata: MetadataMap = {}
  function convert(record: ModelRecord | ToolRecord) {
    metadata[identity(record)] = {
      id: record.id, verified: record.verified, verifiedAt: record.verifiedAt,
      supportedGenerationMethods: record.supportedMethods,
    }
    return { Model: record.name, RPM: formatRateLimit(record.rpm), TPM: formatRateLimit(record.tpm), RPD: formatRateLimit(record.rpd) }
  }
  return {
    updated: dataset.publishedAt ?? new Date(0).toISOString(), metadata,
    rows: dataset.models.map(model => ({ ...convert(model), Category: model.category })),
    tools: dataset.tools.map(tool => ({ ...convert(tool), Tool: tool.tool })),
  }
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

export function escapeMarkdownCell(value: string): string {
  return escapeHtml(value).replace(/[\\|\x60*_[\]()!~]/g, '\\$&')
}

function cells(record: ModelRecord | ToolRecord): string[] {
  return [
    record.name, 'category' in record ? record.category : record.tool,
    record.id ?? 'null', record.verified ? 'Yes' : 'No', record.verifiedAt ?? '-',
    record.supportedMethods?.join(', ') ?? '-', ...[record.rpm, record.tpm, record.rpd].map(formatRateLimit),
  ]
}
function headings(label: string) {
  return ['Model', label, 'ID', 'Verified', 'Verified At', 'Supported Methods', 'RPM', 'TPM', 'RPD']
}
function tables(dataset: PublishedDataset) {
  return [
    { title: 'Models', headers: headings('Category'), rows: dataset.models.map(cells) },
    { title: 'Tools', headers: headings('Tool'), rows: dataset.tools.map(cells) },
  ]
}
function details(dataset: PublishedDataset) {
  return [
    ['Source', dataset.source], ['Schema version', String(dataset.schemaVersion)],
    ['Published at', dataset.publishedAt ?? 'null (unpublished)'], ['Tier', dataset.tier ?? 'null'],
  ]
}
const semantics = 'Rates are nonnegative integers (including zero), null / - for unknown, or "unlimited" / Unlimited for no cap. Missing IDs are null.'
const links = '[JSON](/models.json) · [Markdown](/models.md) · [HTML](/models.html) · [Agent index](/llms.txt)'

export function serializeDatasetJson(dataset: PublishedDataset): string {
  return JSON.stringify(dataset, null, 2) + '\n'
}

export function serializeDatasetMarkdown(dataset: PublishedDataset): string {
  const line = (values: string[]) => '| ' + values.map(escapeMarkdownCell).join(' | ') + ' |'
  return [
    '# Gemini Finder Rate Limits', '', ...details(dataset).map(([label, value]) => '- ' + label + ': ' + value),
    '', semantics, '', ...tables(dataset).flatMap(({ title, headers, rows }) => [
      '## ' + title + ' (' + rows.length + ')', '', line(headers), line(headers.map(() => '---')),
      ...rows.map(line), '',
    ]), links, '',
  ].join('\n')
}

export function serializeDatasetHtml(dataset: PublishedDataset): string {
  const htmlTables = tables(dataset).map(({ title, headers, rows }) =>
    '<h2>' + title + ' (' + rows.length + ')</h2><table><thead><tr>' +
    headers.map(header => '<th scope="col">' + header + '</th>').join('') + '</tr></thead><tbody>' +
    rows.map(row => '<tr><th scope="row">' + escapeHtml(row[0]) + '</th>' +
      row.slice(1).map(cell => '<td>' + escapeHtml(cell) + '</td>').join('') + '</tr>').join('\n') + '</tbody></table>')
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Gemini Finder Rate Limits</title></head><body><main><h1>Gemini Finder Rate Limits</h1>',
    '<nav><a href="/">App</a> · <a href="/models.json">JSON</a> · <a href="/models.md">Markdown</a> · <a href="/llms.txt">Agent index</a></nav>',
    '<dl>', ...details(dataset).map(([label, value]) => '<dt>' + label + '</dt><dd>' + escapeHtml(value) + '</dd>'),
    // Omit optional body/html end tags to prevent Netlify's preview drawer
    // from injecting its script and platform identifiers into the public HTML.
    '</dl><p>' + escapeHtml(semantics) + '</p>', ...htmlTables, '</main>', '',
  ].join('\n')
}

export function serializeLlmsTxt(dataset: PublishedDataset): string {
  return '# Gemini Finder — agent index\n\n' +
    'Read /models.json for the canonical schema-versioned dataset. All public endpoints accept GET and HEAD without credentials, cookies or JavaScript.\n\n' +
    'The tier is free, tier-1, tier-2 or tier-3. Null publication time and tier indicate that no dataset has been published.\n\n' +
    serializeDatasetMarkdown(dataset)
}

function save(snapshot: Snapshot): Snapshot {
  try {
    localStorage.setItem(key, JSON.stringify(snapshot))
  } catch {
    throw new Error('Could not save limits. Check available browser storage and try again.')
  }
  return snapshot
}

export function importTable(input: string, baseMetadata?: MetadataMap): Snapshot {
  const parsed = parseLimits(input)
  const rows = unique([...parsed.rows, ...parsed.tools], rowKey)
  for (const row of rows) {
    for (const value of [row.RPM, row.TPM, row.RPD]) toRateLimit(value)
  }
  const metadata = baseMetadata ?? restore()?.metadata ?? {}
  return save({ ...parsed, updated: new Date().toISOString(), metadata })
}

export function saveMetadata(snapshot: Snapshot, row: string, metadata: Partial<Metadata>): Snapshot {
  return save({ ...snapshot, metadata: { ...snapshot.metadata, [row]: { ...snapshot.metadata[row], ...metadata } } })
}

export function discardDraft() {
  localStorage.removeItem(key)
}

export function restore(): Snapshot | null {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    const tools = data?.tools === undefined ? [] : data.tools
    if (Array.isArray(data?.rows) && data.rows.length && data.rows.every(validRow) &&
        Array.isArray(tools) && tools.every(validTool) &&
        typeof data.updated === 'string' && new Date(data.updated).toISOString() === data.updated) {
      const metadata: MetadataMap = data.metadata ?? {}
      const rows = data.rows.map(({ 'Model ID': legacyId, ...row }: Row & { 'Model ID'?: string | null }) => {
        const identity = rowKey(row)
        const id = normalizeId(legacyId)
        // Raw snapshots included a null placeholder before identifier editing existed.
        if (id !== null) {
          metadata[identity] = { id, ...metadata[identity] }
        }
        return row
      })
      return { rows, tools, updated: data.updated, metadata }
    }
  } catch {
    // Storage can be blocked or contain unreadable data.
  }
  return null
}
