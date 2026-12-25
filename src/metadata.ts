import catalogue from './model-methods.json' with { type: 'json' }
import { modelDefaults, toolDefaults } from './model-defaults.ts'
import type { Row, ToolRow } from './limits.ts'

export type Metadata = {
  id: string | null
  verified: boolean
  verifiedAt: string | null
  supportedGenerationMethods: string[] | null
  comment: string
}
export type MetadataMap = Record<string, Partial<Metadata>>
type Identity = Pick<Row, 'Model' | 'Category'> | Pick<ToolRow, 'Model' | 'Tool'>

export function rowKey(row: Identity) {
  return JSON.stringify('Tool' in row ? ['tool', row.Model, row.Tool] : ['model', row.Model, row.Category])
}

const defaults = new Map(modelDefaults.map(([Model, Category, id, comment = '']) =>
  [rowKey({ Model, Category }), { id, comment }] as const))

export function normalizeId(value: string | null | undefined) {
  const trimmed = value?.trim()
  return !trimmed || trimmed.toLowerCase() === 'null' ? null : trimmed
}

export function stripModelsPrefix(id: string) {
  return id.startsWith('models/') ? id.slice('models/'.length) : id
}

export function catalogueName(id: string) {
  return id.startsWith('models/') ? id : 'models/' + id
}

export function lookupMethods(id: string | null): string[] | null {
  return id === null ? null : (catalogue as Record<string, string[] | null>)[catalogueName(id)] ?? null
}

export function metadataFor(key: string, saved: MetadataMap): Metadata {
  const [kind, , label] = JSON.parse(key) as [string, string, string]
  const initial = kind === 'tool' ? toolDefaults.get(label) : defaults.get(key)
  const { id = initial?.id ?? null, ...override } = saved[key] ?? {}
  return { id, verified: false, verifiedAt: null, supportedGenerationMethods: kind === 'tool' ? null : lookupMethods(id),
    comment: initial?.comment ?? '', ...override }
}

export function changeId(metadata: Metadata, value: string | null, tool: string | null): Partial<Metadata> {
  const id = normalizeId(value)
  if (id === metadata.id) return { id }
  return { id, verified: false, verifiedAt: null, supportedGenerationMethods: tool === null ? lookupMethods(id) : null }
}

export function toggleVerified(metadata: Metadata, confirmed: boolean, now = new Date()): Partial<Metadata> {
  if (metadata.id === null || !confirmed) return {}
  return { verified: !metadata.verified, verifiedAt: now.toISOString() }
}

export function parseMethods(value: string): string[] | null {
  if (normalizeId(value) === null) return null
  const methods = value.split(',').map(method => method.trim()).filter(Boolean)
  return methods.length ? [...new Set(methods)] : null
}

export function duplicateIds(rows: { Tool: string | null; metadata: Metadata }[]) {
  const seen = new Map<string, string | null>()
  const duplicates = new Set<string>()
  for (const { Tool, metadata: { id } } of rows) {
    if (id === null || !id.trim()) continue
    const name = catalogueName(id)
    // Only repeated documented IDs for the same tool type are expected.
    const sharedTool = Tool !== null && id === toolDefaults.get(Tool)?.id ? Tool : null
    if (seen.has(name) && (sharedTool === null || seen.get(name) !== sharedTool)) duplicates.add(name)
    seen.set(name, sharedTool)
  }
  return duplicates
}
