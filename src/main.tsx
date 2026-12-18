import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { columns, isPaidOnly, sortRows, toolColumns, type Sort } from './limits.ts'
import { importTable, restore } from './storage.ts'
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

type TableProps<C extends string> = {
  title: string
  columns: readonly C[]
  rows: Record<C | 'RPD', string | null>[]
  children?: ReactNode
  copy?: (id: string) => void
  hidden?: boolean
  emptyMessage?: string
}

function LimitsTable<C extends string>({ title, columns, rows, children, copy, hidden, emptyMessage }: TableProps<C>) {
  const [sort, setSort] = useState<Sort<C | 'RPD'>>({ column: 'RPD', direction: 'descending' })

  function changeSort(column: C) {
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
        <tbody>{sortRows(rows, sort).map((row, i) =>
          <tr key={i}>{columns.map(column => {
            const value = row[column]
            if (column === 'Model') return <th key={column} scope="row">{value}</th>
            if (column === 'Category' || column === 'Tool') {
              return <td key={column}><span className="category">{value}</span></td>
            }
            if (column === 'Model ID' && copy) {
              return <td key={column}>
                <button className="copy" aria-label={'Copy ' + (value ?? 'null')} onClick={() => copy(value ?? 'null')}>
                  {value ?? 'null'}<Icon name="copy" />
                </button>
              </td>
            }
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

  const models = (data?.rows ?? []).filter(row => showPaidOnly || !isPaidOnly(row))
  const tools = (data?.tools ?? []).filter(row => showPaidOnly || !isPaidOnly(row))
  const hasTools = !!data?.tools.length

  function submit() {
    setStatus('')
    try {
      const next = importTable(input)
      setData(next)
      setInput('')
      setError('')
      setImportOpen(false)
      setActiveTable('Models')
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
      setStatus('Copy failed. Select the model ID and copy it manually.')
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
        {error && <p role="alert">{error}</p>}
      </form>
    </div>
    {hasTools && <nav className="table-nav" aria-label="Rate limit tables">
      <button className="small-button" aria-pressed={activeTable === 'Models'} onClick={() => setActiveTable('Models')}>Models</button>
      <button className="small-button" aria-pressed={activeTable === 'Tools'} onClick={() => setActiveTable('Tools')}>Tools</button>
    </nav>}
    <LimitsTable title="Models" columns={columns} rows={models} copy={copy} hidden={hasTools && activeTable === 'Tools'}
      emptyMessage={data ? 'No models with available limits' : undefined}>
      <div role="status">{status}</div>
      {data && <time dateTime={data.updated}>Updated on {new Date(data.updated).toLocaleString()}</time>}
    </LimitsTable>
    {hasTools && <LimitsTable title="Tools" columns={toolColumns} rows={tools} hidden={activeTable !== 'Tools'}
      emptyMessage="No tools with available limits">
      {data && <time dateTime={data.updated}>Updated on {new Date(data.updated).toLocaleString()}</time>}
    </LimitsTable>}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
