import catalogue from './model-methods.json' with { type: 'json' }
import { modelDefaults } from './model-defaults.ts'
import type { Row, ToolRow } from './limits.ts'

export type Metadata = {
  id: string | null
  verified: boolean
  verifiedAt: string | null
  supportedGenerationMethods: string[] | null
  comment: string
}
export type MetadataMap = Record<string, Partial<Metadata>>
export function rowKey(row: Pick<Row, 'Model' | 'Category'> | Pick<ToolRow, 'Model' | 'Tool'>) {
  return JSON.stringify('Tool' in row ? ['tool', row.Model, row.Tool] : ['model', row.Model, row.Category])
}

const defaults = new Map(modelDefaults.map(([Model, Category, id, comment = '']) =>
  [rowKey({ Model, Category }), { id, comment }] as const))

export function normalizeId(value: string | null | undefined) {
  const trimmed = value?.trim()
  return !trimmed || trimmed.toLowerCase() === 'null' ? null : trimmed
}

export function catalogueName(id: string) {
  return id.startsWith('models/') ? id : 'models/' + id
}

export function lookupMethods(id: string | null): string[] | null {
  return id === null ? null : (catalogue as Record<string, string[] | null>)[catalogueName(id)] ?? null
}

export function metadataFor(key: string, saved: MetadataMap): Metadata {
  const initial = defaults.get(key)
  const { id = initial?.id ?? null, ...override } = saved[key] ?? {}
  return { id, verified: false, verifiedAt: null, supportedGenerationMethods: lookupMethods(id),
    comment: initial?.comment ?? '', ...override }
}

export function changeId(metadata: Metadata, value: string | null): Partial<Metadata> {
  const id = normalizeId(value)
  if (id === metadata.id) return { id }
  return { id, verified: false, verifiedAt: null, supportedGenerationMethods: lookupMethods(id) }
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

export function duplicateIds(metadata: Metadata[]) {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const { id } of metadata) {
    if (id === null) continue
    const name = catalogueName(id)
    if (seen.has(name)) duplicates.add(name)
    seen.add(name)
  }
  return duplicates
}
