import { parseTable, validRow, type Row } from './limits.ts'

const key = 'gemini-finder.limits'
type Snapshot = { rows: Row[]; updated: string }

export function importTable(input: string): Snapshot {
  const snapshot = { rows: parseTable(input), updated: new Date().toISOString() }
  try {
    localStorage.setItem(key, JSON.stringify(snapshot))
  } catch {
    throw new Error('Could not save limits. Check available browser storage and try again.')
  }
  return snapshot
}

export function restore(): Snapshot | null {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (Array.isArray(data?.rows) && data.rows.length && data.rows.every(validRow) &&
        typeof data.updated === 'string' && new Date(data.updated).toISOString() === data.updated) {
      return data
    }
  } catch {
    // Storage can be blocked or contain unreadable data.
  }
  return null
}
