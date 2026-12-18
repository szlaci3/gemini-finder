import { parseLimits, validRow, validTool, type Row } from './limits.ts'
import { normalizeId, rowKey, type Metadata, type MetadataMap } from './metadata.ts'

const key = 'gemini-finder.limits'
export type Snapshot = ReturnType<typeof parseLimits> & { updated: string; metadata: MetadataMap }

function save(snapshot: Snapshot): Snapshot {
  try {
    localStorage.setItem(key, JSON.stringify(snapshot))
  } catch {
    throw new Error('Could not save limits. Check available browser storage and try again.')
  }
  return snapshot
}

export function importTable(input: string): Snapshot {
  return save({ ...parseLimits(input), updated: new Date().toISOString(), metadata: restore()?.metadata ?? {} })
}

export function saveMetadata(snapshot: Snapshot, row: string, metadata: Partial<Metadata>): Snapshot {
  return save({ ...snapshot, metadata: { ...snapshot.metadata, [row]: { ...snapshot.metadata[row], ...metadata } } })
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
