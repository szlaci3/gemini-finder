const required = ['Model', 'Category', 'RPM', 'TPM', 'RPD'] as const
const pageHeader = [...required, 'Charts']
export const columns = ['Model', 'Model ID', 'Verified', 'Category', 'RPM', 'TPM', 'RPD', 'Supported Methods', 'Comment'] as const
export const toolColumns = ['Model', 'Tool ID', 'Verified', 'Tool', 'RPM', 'TPM', 'RPD', 'Supported Methods', 'Comment'] as const
export const toolTypes = ['Map grounding', 'Search grounding'] as const
export type Column = typeof columns[number]
export type Row = Record<typeof required[number], string>
export type ToolRow = Record<'Model' | 'Tool' | 'RPM' | 'TPM' | 'RPD', string>
export type Sort<C extends string = Column> = { column: C; direction: 'ascending' | 'descending' }

const exponents: Record<string, number> = { K: 3, M: 6, B: 9, T: 12 }

function magnitude(value: string) {
  const match = /^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([KMBT]?)$/i.exec(value)
  if (!match) return null
  const [whole, fraction = ''] = match[1].replaceAll(',', '').split('.')
  const digits = whole + fraction
  const shift = (exponents[match[2].toUpperCase()] ?? 0) - fraction.length
  return { digits, shift }
}

function numeric(value: string) {
  const parsed = magnitude(value)
  return parsed ? Number(parsed.digits + 'e' + parsed.shift) : NaN
}

function limitValue(value: string) {
  if (value === '-') return null
  if (value === 'Unlimited') return Infinity
  const number = numeric(value)
  return Number.isFinite(number) ? number : NaN
}

// Publication needs exact integers, even where Number would round a fractional
// value to an apparently safe integer. Sorting still accepts the original formats.
export function exactLimitValue(value: string): number | null {
  if (value === '-') return null
  if (value === 'Unlimited') return Infinity
  const parsed = magnitude(value)
  if (!parsed) return NaN
  const { digits, shift } = parsed
  if (shift < 0 && /[1-9]/.test(digits.slice(shift))) return NaN
  const number = Number(digits + 'e' + shift)
  return Number.isSafeInteger(number) ? number : NaN
}

export function isPaidOnly(row: Pick<Row, 'RPM' | 'TPM' | 'RPD'>) {
  return [row.RPM, row.TPM, row.RPD].every(value => value === '-' || limitValue(value) === 0)
}

export function matchSearch(row: { Model: string; metadata: { id: string | null } }, query: string): boolean {
  const trimmed = query.trim().toLowerCase()
  if (!trimmed) return true
  const name = row.Model?.toLowerCase() ?? ''
  const id = row.metadata?.id?.toLowerCase() ?? ''
  return name.includes(trimmed) || id.includes(trimmed)
}

function nonempty(value: unknown) {
  return typeof value === 'string' && !!value.trim()
}

function validLimits(row: Row | ToolRow) {
  return !!row && nonempty(row.Model) && [row.RPM, row.TPM, row.RPD].every(value =>
    typeof value === 'string' && !Number.isNaN(limitValue(value)))
}

export function validRow(row: Row): boolean {
  return validLimits(row) && nonempty(row.Category)
}

export function validTool(row: ToolRow): boolean {
  return validLimits(row) && toolTypes.some(tool => tool === row.Tool)
}

function delimitedRows(lines: string[]) {
  const tsv = lines[0]?.includes('\t')
  const cells = (line: string) => (tsv
    ? line.split('\t')
    : line.trim().replace(/^\||\|$/g, '').split('|')
  ).map(cell => cell.trim())

  const headers = cells(lines.shift() ?? '').map(name => name.toLowerCase())
  if (required.some(key => !headers.includes(key.toLowerCase())) || new Set(headers).size !== headers.length) {
    throw new Error('Include a single header for each of Model, Category, RPM, TPM and RPD.')
  }
  if (!tsv) {
    const rule = cells(lines.shift() ?? '')
    if (rule.length !== headers.length || rule.some(cell => !/^:?-+:?$/.test(cell))) {
      throw new Error('Include the Markdown separator row below the headers.')
    }
  }
  return lines.map((line, i) => {
    const values = cells(line)
    if (values.length === headers.length - 1 && headers.at(-1) === 'charts') values.push('')
    if (values.length !== headers.length) throw invalidRow('model', i)
    return required.map(key => values[headers.indexOf(key.toLowerCase())])
  })
}

function clipboardRows(lines: string[]) {
  const cells = lines.flatMap(line => line.split('\t')).map(cell => cell.trim()).filter(Boolean)
  const rows: string[][] = []
  for (let i = 0; i < cells.length; i += required.length) {
    rows.push(cells.slice(i, i + required.length))
  }
  return rows
}

function invalidRow(kind: string, index: number) {
  return new Error('Check ' + kind + ' row ' + (index + 1) + ' for missing fields or invalid limits.')
}

function parseRows<T>(
  rows: string[][],
  kind: string,
  makeRow: (model: string, label: string, limits: Pick<Row, 'RPM' | 'TPM' | 'RPD'>) => T,
  valid: (row: T) => boolean
): T[] {
  if (!rows.length) throw new Error('Include at least one ' + kind + ' row.')
  return rows.map((cells, i) => {
    if (cells.length !== required.length) throw invalidRow(kind, i)
    const limit = (cell: string) => {
      const parts = cell.split('/').map(part => part.trim())
      if (parts.length > 2 || (parts.length === 2 && !Number.isFinite(numeric(parts[0])))) {
        throw invalidRow(kind, i)
      }
      return parts.at(-1)!
    }
    const [model, label, rpm, tpm, rpd] = cells
    const row = makeRow(model, label, { RPM: limit(rpm), TPM: limit(tpm), RPD: limit(rpd) })
    if (!valid(row)) throw invalidRow(kind, i)
    return row
  })
}

function splitTables(input: string) {
  const lines = input.split(/\r?\n/).filter(line => line.trim())
  const headings = lines.map(line => line.trim().toLowerCase())
  const matches = (header: readonly string[], start: number) =>
    header.every((key, i) => headings[start + i] === key.toLowerCase())
  const page = headings.findIndex((_, i) => matches(pageHeader, i))
  if (page < 0 && !matches(required, 0)) return { models: delimitedRows(lines) }

  const start = page >= 0 ? page + pageHeader.length : required.length
  const peak = headings.indexOf('peak usage trends', start)
  const end = peak < 0 ? lines.length : peak
  const divider = headings.indexOf('tools', start)
  if (divider < 0 || divider >= end) return { models: clipboardRows(lines.slice(start, end)) }
  return {
    models: clipboardRows(lines.slice(start, divider)),
    tools: clipboardRows(lines.slice(divider + 1, end)),
  }
}

export function parseLimits(input: string) {
  const { models, tools } = splitTables(input)
  return {
    rows: parseRows(models, 'model',
      (Model, Category, limits) => ({ Model, Category, ...limits }), validRow),
    tools: tools ? parseRows(tools, 'tool',
      (Model, Tool, limits) => ({ Model, Tool, ...limits }), validTool) : [],
  }
}

export function parseTable(input: string): Row[] {
  return parseLimits(input).rows
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function sortValue(value: string | null, column: string) {
  if (column !== 'RPM' && column !== 'TPM' && column !== 'RPD') return value
  return value === null ? null : limitValue(value)
}

export function sortRows<C extends string, T extends Record<C, string | null>>(
  rows: T[], { column, direction }: Sort<C>
) {
  return [...rows].sort((a, b) => {
    const left = sortValue(a[column], column)
    const right = sortValue(b[column], column)
    if (left === right) return 0
    if (left === null || right === null) return Number(left === null) - Number(right === null)
    const difference = typeof left === 'number' && typeof right === 'number'
      ? left - right : collator.compare(String(left), String(right))
    return direction === 'ascending' ? difference : -difference
  })
}
