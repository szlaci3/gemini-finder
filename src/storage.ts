import { parseLimits, validRow, validTool } from './limits.ts'

const key = 'gemini-finder.limits'
type Snapshot = ReturnType<typeof parseLimits> & { updated: string }

export function importTable(input: string): Snapshot {
  const snapshot = { ...parseLimits(input), updated: new Date().toISOString() }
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
    const tools = data?.tools === undefined ? [] : data.tools
    if (Array.isArray(data?.rows) && data.rows.length && data.rows.every(validRow) &&
        Array.isArray(tools) && tools.every(validTool) &&
        typeof data.updated === 'string' && new Date(data.updated).toISOString() === data.updated) {
      return { rows: data.rows, tools, updated: data.updated }
    }
  } catch {
    // Storage can be blocked or contain unreadable data.
  }
  return null
}
