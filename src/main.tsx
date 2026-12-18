import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { columns, isPaidOnly, sortRows, toolColumns, type Sort, type Row, type ToolRow } from './limits.ts'
import { importTable, restore, saveMetadata } from './storage.ts'
import { catalogueName, changeId, duplicateIds, metadataFor, parseMethods, rowKey, toggleVerified, type Metadata } from './metadata.ts'
import './style.css'

const icons = {
  lock: 'M6 10h12v10H6z M8 10V7a4 4 0 0 1 8 0v3',
  clipboard: 'M9 5H5v16h14V5h-4 M9 3h6v4H9z M9 12h6 M9 16h4',
  copy: 'M9 9h11v12H9z M5 15H3V3h11v2',
  table: 'M3 4h18v16H3z M3 9h18 M3 14h18 M10 9v11',
  arrow: 'M4 12h16 M14 6l6 6-6 6',
}

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24"><path d={icons[name]} /></svg>
}

type DisplayColumn = typeof columns[number] | typeof toolColumns[number]
function displayRow(row: Row | ToolRow, metadata: Metadata) {
  return { ...row, Category: 'Category' in row ? row.Category : null, Tool: 'Tool' in row ? row.Tool : null,
    'Model ID': metadata.id, 'Tool ID': metadata.id, Verified: metadata.verified ? 'Yes' : 'No',
    'Supported Methods': metadata.supportedGenerationMethods?.join(', ') ?? null, Comment: metadata.comment,
    identity: rowKey(row), metadata }
}
type DisplayRow = ReturnType<typeof displayRow>

function Editable({ label, value, onSave }: { label: string; value: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  return <input className="cell-input" aria-label={label} title={value} value={draft ?? value}
    onChange={event => setDraft(event.target.value)}
    onBlur={() => { if (draft !== null) onSave(draft); setDraft(null) }}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
}

type TableProps = {
  title: string
  columns: readonly DisplayColumn[]
  rows: DisplayRow[]
  children?: ReactNode
  copy: (id: string) => void
  edit: (identity: string, metadata: Partial<Metadata>) => void
  duplicates: Set<string>
  hidden?: boolean
  emptyMessage?: string
}

function LimitsTable({ title, columns, rows, children, copy, edit, duplicates, hidden, emptyMessage }: TableProps) {
  const [sort, setSort] = useState<Sort<DisplayColumn>>({ column: 'RPD', direction: 'descending' })

  function changeSort(column: DisplayColumn) {
    const descending = sort.column === column && sort.direction === 'ascending'
    setSort({ column, direction: descending ? 'descending' : 'ascending' })
  }

  return <section className="limits-section" aria-labelledby={title} hidden={hidden}>
    <div className="summary">
      <h2 id={title}>{title} <span>{rows.length}</span></h2>
      <div className="legend" title="RPM Requests/min · TPM Tokens/min · RPD Requests/day">
        <strong>RPM</strong> Requests/min&nbsp;&nbsp; <strong>TPM</strong> Tokens/min&nbsp;&nbsp; <strong>RPD</strong> Requests/day
      </div>
      {children}
    </div>
    <div className="grid" tabIndex={0} role="region" aria-label={'Scrollable ' + title}>
      <table aria-labelledby={title}>
        <thead><tr>{columns.map(column => {
          const active = sort.column === column
            return <th key={column} scope="col" className={['RPM', 'TPM', 'RPD'].includes(column) ? 'numeric' : undefined} aria-sort={active ? sort.direction : undefined}>
            <button onClick={() => changeSort(column)}>
              {column}<span aria-hidden="true">{active ? sort.direction === 'descending' ? '↓' : '↑' : '↕'}</span>
            </button>
          </th>
        })}</tr></thead>
        <tbody>{sortRows(rows, sort).map(row =>
          <tr key={row.identity}>{columns.map(column => {
            const value = row[column]
            if (column === 'Model') return <th key={column} scope="row">{value}</th>
            if (column === 'Category' || column === 'Tool') {
              return <td key={column}><span className="category">{value}</span></td>
            }
            const { metadata, identity } = row
            const label = row.Model + ' (' + (row.Category ?? row.Tool) + ')'
            const update = (next: Partial<Metadata>) => edit(identity, next)
            if (column === 'Model ID' || column === 'Tool ID') return <td key={column}>
              <div className="id-cell">
                <Editable label={column + ' for ' + label} value={value ?? 'null'} onSave={id => update(changeId(metadata, id))} />
                <button className="copy" disabled={value === null} aria-label={'Copy ' + column + ' for ' + label} onClick={() => value !== null && copy(value)}><Icon name="copy" /></button>
              </div>
              {value !== null && duplicates.has(catalogueName(value)) && <span className="duplicate">Duplicate ID</span>}
            </td>
            if (column === 'Verified') return <td key={column}>
              <input type="checkbox" aria-label={'Verified for ' + label} title={metadata.verifiedAt ?? 'Never verified'}
                checked={metadata.verified} disabled={metadata.id === null} onChange={() => {
                  if (window.confirm('Are you sure?')) update(toggleVerified(metadata, true))
                }} />
            </td>
            if (column === 'Supported Methods' || column === 'Comment') return <td key={column}>
              <Editable label={column + ' for ' + label} value={value ?? 'null'} onSave={text => update(column === 'Comment'
                ? { comment: text } : { supportedGenerationMethods: parseMethods(text) })} />
            </td>
            return <td key={column} className={['RPM', 'TPM', 'RPD'].includes(column) ? 'numeric' : undefined}>{value}</td>
          })}</tr>
        )}</tbody>
      </table>
      {!rows.length && <div className="empty">
        <Icon name="table" />
        <strong>{emptyMessage ?? 'No models imported'}</strong>
        {!emptyMessage && <p>Import a table to compare model limits.</p>}
      </div>}
    </div>
  </section>
}

function App() {
  const [data, setData] = useState(restore)
  const [input, setInput] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const [showPaidOnly, setShowPaidOnly] = useState(false)
  const [activeTable, setActiveTable] = useState<'Models' | 'Tools'>('Models')

  const [method, setMethod] = useState('')
  const allModels = (data?.rows ?? []).map(row => displayRow(row, metadataFor(rowKey(row), data!.metadata)))
  const allTools = (data?.tools ?? []).map(row => displayRow(row, metadataFor(rowKey(row), data!.metadata)))
  const allRows = [...allModels, ...allTools]
  const duplicates = duplicateIds(allRows.map(row => row.metadata))
  const methods = [...new Set(allRows.flatMap(row => row.metadata.supportedGenerationMethods ?? []))].sort()
  const visible = (row: DisplayRow) => (showPaidOnly || !isPaidOnly(row)) &&
    (!method || !!row.metadata.supportedGenerationMethods?.includes(method))
  const models = allModels.filter(visible)
  const tools = allTools.filter(visible)
  const hasTools = !!data?.tools.length

  function edit(identity: string, metadata: Partial<Metadata>) {
    if (!data) return
    try {
      setData(saveMetadata(data, identity, metadata))
      setStatus('Saved')
      setError('')
    } catch (reason) {
      setStatus('')
      setError((reason as Error).message)
    }
  }

  function submit() {
    setStatus('')
    try {
      const next = importTable(input)
      setData(next)
      setInput('')
      setError('')
      setImportOpen(false)
      setActiveTable('Models')
      setMethod('')
      setStatus('Imported ' + next.rows.length + ' model' + (next.rows.length === 1 ? '' : 's'))
    } catch (reason) {
      setError((reason as Error).message)
    }
  }

  async function copy(id: string) {
    try {
      await navigator.clipboard.writeText(id)
      setStatus('Copied ' + id)
    } catch {
      setStatus('Copy failed. Select the identifier and copy it manually.')
    }
  }

  return <main className={importOpen ? 'import-open' : 'import-collapsed'}>
    <header>
      <h1>
        <svg className="logo" aria-hidden="true" viewBox="0 0 32 32">
          <path d="M14 2Q15 16 28 17Q15 18 14 31Q13 18 0 17Q13 16 14 2" />
          <path d="M26 0Q26 6 32 6Q26 6 26 12Q26 6 20 6" />
        </svg>
        Gemini Finder
      </h1>
      <div className="header-actions">
        <span className="privacy"><Icon name="lock" />Stored in this browser</span>
        <label className="method-filter">Method <select aria-label="Filter by supported method" value={method} onChange={event => setMethod(event.target.value)}>
          <option value="">All methods</option>
          {method && !methods.includes(method) && <option>{method}</option>}
          {methods.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <button className="small-button" aria-pressed={showPaidOnly} onClick={() => setShowPaidOnly(value => !value)}>
          {showPaidOnly ? 'Hide paid-only models' : 'Show paid-only models'}
        </button>
      </div>
    </header>
    <div className="import-panel">
      <button className="import-toggle" aria-expanded={importOpen} aria-controls="import-form" onClick={() => setImportOpen(value => !value)}>
        <Icon name="clipboard" />Import rate limits <span aria-hidden="true">{importOpen ? '▾' : '▸'}</span>
      </button>
      <form id="import-form" hidden={!importOpen} onSubmit={event => { event.preventDefault(); submit() }}>
        <p id="help">Paste the full Google AI Studio rate limits page or a table with Model, Category, RPM, TPM and RPD columns.</p>
        <div className="entry">
          <textarea id="source" rows={3} spellCheck={false} aria-label="Rate limits to import" aria-describedby="help"
            placeholder="Paste tab-separated text, line-separated cells or Markdown here…"
            value={input} onChange={event => setInput(event.target.value)} />
          <button className="import" disabled={!input.trim()}>Import table <Icon name="arrow" /></button>
        </div>
      </form>
    </div>
    {error && <p role="alert">{error}</p>}
    <div role="status">{status}</div>
    {hasTools && <nav className="table-nav" aria-label="Rate limit tables">
      <button className="small-button" aria-pressed={activeTable === 'Models'} onClick={() => setActiveTable('Models')}>Models</button>
      <button className="small-button" aria-pressed={activeTable === 'Tools'} onClick={() => setActiveTable('Tools')}>Tools</button>
    </nav>}
    <LimitsTable title="Models" columns={columns} rows={models} copy={copy} edit={edit} duplicates={duplicates} hidden={hasTools && activeTable === 'Tools'}
      emptyMessage={data ? 'No models with available limits' : undefined}>
      {data && <time dateTime={data.updated}>Updated on {new Date(data.updated).toLocaleString()}</time>}
    </LimitsTable>
    {hasTools && <LimitsTable title="Tools" columns={toolColumns} rows={tools} copy={copy} edit={edit} duplicates={duplicates} hidden={activeTable !== 'Tools'}
      emptyMessage="No tools with available limits">
      {data && <time dateTime={data.updated}>Updated on {new Date(data.updated).toLocaleString()}</time>}
    </LimitsTable>}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
