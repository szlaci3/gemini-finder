import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { columns, sortRows, type Column, type Sort } from './limits.ts'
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

function App() {
  const [data, setData] = useState(restore)
  const [input, setInput] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [sort, setSort] = useState<Sort>({ column: 'RPD', direction: 'descending' })

  function changeSort(column: Column) {
    const descending = sort.column === column && sort.direction === 'ascending'
    setSort({ column, direction: descending ? 'descending' : 'ascending' })
  }

  function submit() {
    setStatus('')
    try {
      const next = importTable(input)
      setData(next)
      setInput('')
      setError('')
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

  return <main>
    <header>
      <h1>
        <svg className="logo" aria-hidden="true" viewBox="0 0 32 32">
          <path d="M14 2Q15 16 28 17Q15 18 14 31Q13 18 0 17Q13 16 14 2" />
          <path d="M26 0Q26 6 32 6Q26 6 26 12Q26 6 20 6" />
        </svg>
        Gemini Finder
      </h1>
      <span className="privacy"><Icon name="lock" />Stored in this browser</span>
    </header>
    <form onSubmit={event => { event.preventDefault(); submit() }}>
      <label htmlFor="source"><Icon name="clipboard" />Import rate limits</label>
      <p id="help">Paste a Google AI Studio table with Model, Category, RPM, TPM and RPD columns.</p>
      <div className="entry">
        <textarea id="source" rows={3} spellCheck={false} aria-describedby="help"
          placeholder="Paste tab-separated text, line-separated cells or Markdown here…"
          value={input} onChange={event => setInput(event.target.value)} />
        <button className="import" disabled={!input.trim()}>Import table <Icon name="arrow" /></button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
    <section aria-labelledby="limits">
      <div className="summary">
        <h2 id="limits">Rate limits <span>{data?.rows.length ?? 0}</span></h2>
        <div role="status">{status}</div>
        {data && <time dateTime={data.updated}>Updated on {new Date(data.updated).toLocaleString()}</time>}
      </div>
      <div className="grid" tabIndex={0} role="region" aria-label="Scrollable rate limits">
        <table aria-labelledby="limits">
          <thead><tr>{columns.map(column => {
            const active = sort.column === column
            return <th key={column} scope="col" aria-sort={active ? sort.direction : undefined}>
              <button onClick={() => changeSort(column)}>
                {column}<span aria-hidden="true">{active ? sort.direction === 'descending' ? '↓' : '↑' : '↕'}</span>
              </button>
            </th>
          })}</tr></thead>
          <tbody>{data && sortRows(data.rows, sort).map((row, i) =>
            <tr key={i}>
              <th scope="row">{row.Model}</th>
              <td><span className="category">{row.Category}</span></td>
              <td>{row.RPM}</td><td>{row.TPM}</td><td>{row.RPD}</td>
              <td>{row['Model ID'] === null ? <span className="missing">null</span> :
                <button className="copy" aria-label={'Copy ' + row['Model ID']}
                  onClick={() => copy(row['Model ID']!)}>
                  {row['Model ID']}<Icon name="copy" />
                </button>}
              </td>
            </tr>
          )}</tbody>
        </table>
        {!data && <div className="empty">
          <Icon name="table" />
          <strong>No models imported</strong>
          <p>Import a table to compare model limits.</p>
        </div>}
      </div>
    </section>
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
