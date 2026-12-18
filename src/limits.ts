const required = ['Model', 'Category', 'RPM', 'TPM', 'RPD'] as const
export const columns = [...required, 'Model ID'] as const
export type Column = typeof columns[number]
export type Row = Record<typeof required[number], string> & { 'Model ID': string | null }
export type Sort = { column: Column; direction: 'ascending' | 'descending' }

const factors: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }

function numeric(value: string) {
  const match = /^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*([KMBT]?)$/i.exec(value)
  if (!match) return NaN
  return Number(match[1].replaceAll(',', '')) * (factors[match[2].toUpperCase()] ?? 1)
}

export function validRow(row: Row): boolean {
  return !!row && required.every(key => typeof row[key] === 'string' && row[key].trim()) &&
    (row['Model ID'] === null || (typeof row['Model ID'] === 'string' && !!row['Model ID'].trim())) &&
    [row.RPM, row.TPM, row.RPD].every(value => Number.isFinite(numeric(value)))
}

function splitTable(input: string) {
  const lines = input.split(/\r?\n/).filter(line => line.trim())
  if (required.every((key, i) => lines[i]?.trim().toLowerCase() === key.toLowerCase())) {
    const values = lines.slice(required.length).map(line => line.trim())
    if (values[0]?.toLowerCase() === 'charts') values.shift()
    const rows: string[][] = []
    for (let i = 0; i < values.length; i += required.length) {
      rows.push(values.slice(i, i + required.length))
    }
    return { headers: required.map(key => key.toLowerCase()), rows }
  }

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
  return { headers, rows: lines.map(cells) }
}

export function parseTable(input: string): Row[] {
  const { headers, rows } = splitTable(input)
  if (!rows.length) throw new Error('Include at least one model below the headers.')
  const index = (name: string) => headers.indexOf(name.toLowerCase())

  return rows.map((values, i) => {
    if (values.length === headers.length - 1 && headers.at(-1) === 'charts') values.push('')
    const invalid = new Error('Check model row ' + (i + 1) + ' for missing fields or invalid limits.')
    if (values.length !== headers.length) throw invalid
    const limit = (key: Column) => {
      const parts = values[index(key)].split('/').map(part => part.trim())
      if (parts.length > 2 || (parts.length === 2 && !Number.isFinite(numeric(parts[0])))) throw invalid
      return parts.at(-1)!
    }
    const row = {
      Model: values[index('Model')],
      Category: values[index('Category')],
      RPM: limit('RPM'),
      TPM: limit('TPM'),
      RPD: limit('RPD'),
      'Model ID': null,
    }
    if (!validRow(row)) throw invalid
    return row
  })
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function sortRows(rows: Row[], { column, direction }: Sort) {
  return [...rows].sort((a, b) => {
    const left = a[column]
    const right = b[column]
    if (left === null || right === null) return Number(left === null) - Number(right === null)
    const difference = column === 'Model' || column === 'Category' || column === 'Model ID'
      ? collator.compare(left, right)
      : numeric(left) - numeric(right)
    return direction === 'ascending' ? difference : -difference
  })
}
