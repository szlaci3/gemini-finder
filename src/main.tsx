import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { columns, isPaidOnly, matchSearch, sortRows, toolColumns, type Sort, type Row, type ToolRow } from './limits.ts'
import {
  buildCandidateFromSnapshot, DATASET_SOURCE, DATASET_TIERS, discardDraft, importTable, isValidTier,
  removedIdentities, restore, saveMetadata, snapshotFromDataset, validatePublicDataset,
  type ApiMatchBasis, type DatasetTier, type PublicDataset, type Snapshot,
} from './storage.ts'
import { catalogueName, changeId, duplicateIds, metadataFor, parseMethods, rowKey, stripModelsPrefix, toggleVerified, type Metadata } from './metadata.ts'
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

type ApiStatus = { apiVerified: boolean; apiMatchedId: string | null; apiMatchBasis: ApiMatchBasis }
type DisplayColumn = typeof columns[number] | typeof toolColumns[number] | 'API Status'
const apiColumns = columns.flatMap<DisplayColumn>(column => column === 'Verified' ? [column, 'API Status'] : [column])
function formatApiStatus(api?: ApiStatus, ownerId: string | null = null): string {
  if (!api) return '-'
  if (api.apiVerified && api.apiMatchBasis === 'id') {
    return 'API verified (ID)' + (api.apiMatchedId ? ' · ' + api.apiMatchedId : '')
  }
  if (api.apiVerified && api.apiMatchBasis === 'displayName') {
    const ownerDiffers = ownerId !== null && stripModelsPrefix(ownerId) !== api.apiMatchedId
    const label = ownerDiffers ? 'API verified (display name, owner ID differs)' : 'API verified (display name)'
    return label + (api.apiMatchedId ? ' · ' + api.apiMatchedId : '')
  }
  return 'Unmatched'
}
function displayRow(row: Row | ToolRow, metadata: Metadata, apiStatus?: ApiStatus) {
  return { ...row, Category: 'Category' in row ? row.Category : null, Tool: 'Tool' in row ? row.Tool : null,
    'Model ID': metadata.id, 'Tool ID': metadata.id, Verified: metadata.verified ? 'Yes' : 'No',
    'API Status': formatApiStatus(apiStatus, metadata.id),
    'Supported Methods': metadata.supportedGenerationMethods?.join(', ') ?? null, Comment: metadata.comment,
    identity: rowKey(row), metadata, apiStatus }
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
  busy?: boolean
  emptyMessage?: string
}

function LimitsTable({ title, columns, rows, children, copy, edit, duplicates, hidden, busy, emptyMessage }: TableProps) {
  const [sort, setSort] = useState<Sort<DisplayColumn>>({ column: 'RPD', direction: 'descending' })

  function changeSort(column: DisplayColumn) {
    const descending = sort.column === column && sort.direction === 'ascending'
    setSort({ column, direction: descending ? 'descending' : 'ascending' })
  }

  return <section className="limits-section" aria-labelledby={title} hidden={hidden} inert={busy}>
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
              {column === 'Verified' ? 'Human Verified' : column}<span aria-hidden="true">{active ? sort.direction === 'descending' ? '↓' : '↑' : '↕'}</span>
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
                <Editable label={column + ' for ' + label} value={value ?? 'null'} onSave={id => update(changeId(metadata, id, row.Tool))} />
                <button className="copy" disabled={value === null} aria-label={'Copy ' + column + ' for ' + label} onClick={() => value !== null && copy(value)}><Icon name="copy" /></button>
              </div>
              {value !== null && duplicates.has(catalogueName(value)) && <span className="duplicate">Duplicate ID</span>}
            </td>
            if (column === 'Verified') return <td key={column}>
              <input type="checkbox" aria-label={'Human verified for ' + label} title={metadata.verifiedAt ?? 'Never verified'}
                checked={metadata.verified} disabled={metadata.id === null} onChange={() => {
                  if (window.confirm('Are you sure?')) update(toggleVerified(metadata, true))
                }} />
            </td>
            if (column === 'API Status') {
              const api = row.apiStatus
              const ownerDiffers = !!api?.apiVerified && api.apiMatchBasis === 'displayName' &&
                row.metadata.id !== null && stripModelsPrefix(row.metadata.id) !== api.apiMatchedId
              const state = !api ? 'api-unmatched'
                : api.apiVerified && api.apiMatchBasis === 'id' ? 'api-verified'
                : api.apiVerified && api.apiMatchBasis === 'displayName' ? 'api-suggestion'
                : 'api-unmatched'
              return <td key={column}>
                <span className={'api-status ' + state}>
                  {!api ? '-'
                    : api.apiVerified && api.apiMatchBasis === 'id'
                      ? <>API verified (ID){api.apiMatchedId && <> <code>{api.apiMatchedId}</code></>}</>
                    : api.apiVerified && api.apiMatchBasis === 'displayName'
                      ? <>API verified (display name{ownerDiffers ? ', owner ID differs' : ''}){api.apiMatchedId && <> <code>{api.apiMatchedId}</code></>}</>
                    : 'Unmatched'}
                </span>
              </td>
            }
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
  const [published, setPublished] = useState<PublicDataset | null>(null)
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [savedDraft, setSavedDraft] = useState(restore)
  const [reviewingDraft, setReviewingDraft] = useState(false)
  const [tier, setTier] = useState<DatasetTier | ''>('')
  const [token, setToken] = useState('')
  const [publishing, setPublishing] = useState(false)
  const publicSnapshot = useMemo(() => published?.publishedAt ? snapshotFromDataset(published) : null, [published])
  const draft = reviewingDraft ? savedDraft : null
  const data = draft ?? publicSnapshot
  const [input, setInput] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const [showPaidOnly, setShowPaidOnly] = useState(false)
  const [activeTable, setActiveTable] = useState<'Models' | 'Tools'>('Models')

  const [method, setMethod] = useState('')
  const [search, setSearch] = useState('')
  const apiStatusByKey = useMemo(() => {
    const map = new Map<string, ApiStatus>()
    if (draft || !published) return map
    for (const model of published.models) {
      if (model.apiVerified !== undefined || model.apiMatchedId !== undefined || model.apiMatchBasis !== undefined) {
        map.set(rowKey({ Model: model.name, Category: model.category }), {
          apiVerified: model.apiVerified ?? false,
          apiMatchedId: model.apiMatchedId ?? null,
          apiMatchBasis: model.apiMatchBasis ?? null,
        })
      }
    }
    return map
  }, [draft, published])
  const showApiColumn = !draft && apiStatusByKey.size > 0
  const allModels = (data?.rows ?? []).map(row => {
    const key = rowKey(row)
    return displayRow(row, metadataFor(key, data!.metadata), apiStatusByKey.get(key))
  })
  const allTools = (data?.tools ?? []).map(row => displayRow(row, metadataFor(rowKey(row), data!.metadata)))
  const allRows = [...allModels, ...allTools]
  const duplicates = duplicateIds(allRows)
  const methods = [...new Set(allRows.flatMap(row => row.metadata.supportedGenerationMethods ?? []))].sort()
  const baseVisible = (row: DisplayRow) => (showPaidOnly || !isPaidOnly(row)) &&
    (!method || !!row.metadata.supportedGenerationMethods?.includes(method))
  const models = allModels.filter(row => baseVisible(row) && matchSearch(row, search))
  const tools = allTools.filter(baseVisible)
  const hasTools = !!data?.tools.length

  async function loadPublication() {
    setLoadState('loading')
    try {
      const response = await fetch('/models.json', { cache: 'no-store', credentials: 'omit' })
      if (!response.ok) throw new Error()
      setPublished(validatePublicDataset(await response.json()))
      setLoadState('ready')
    } catch {
      setLoadState('failed')
    }
  }

  useEffect(() => { void loadPublication() }, [])

  function showDraft(next: Snapshot) {
    setSavedDraft(next)
    setReviewingDraft(true)
  }

  function openDraft() {
    if (!savedDraft) return
    setReviewingDraft(true)
    setTier('')
    setActiveTable('Models')
    setMethod('')
    setSearch('')
    setError('')
    setStatus('Opened saved local draft.')
  }

  function returnToPublished() {
    setReviewingDraft(false)
    setTier('')
    setToken('')
    setActiveTable('Models')
    setMethod('')
    setSearch('')
    setError('')
    setStatus('Local draft kept in this browser.')
  }

  function discard() {
    if (!window.confirm('Delete the saved local draft, including its private notes?')) return
    try {
      discardDraft()
      returnToPublished()
      setSavedDraft(null)
      setStatus('Local draft discarded.')
    } catch {
      setError('Could not discard the local draft.')
    }
  }

  function canReplaceDraft() {
    return !!draft || !savedDraft || window.confirm(
      'Replace the saved local draft with a draft based on the displayed data? Open the saved draft first to keep its edits and notes.')
  }

  async function publish() {
    if (!draft || !published || loadState !== 'ready' || !isValidTier(tier) || !token.trim() || publishing) return
    setError('')
    setStatus('')
    try {
      const candidate = buildCandidateFromSnapshot(draft, tier)
      const removed = removedIdentities(published, candidate)
      const summary = 'Publish ' + candidate.models.length + ' models and ' + candidate.tools.length +
        ' tools for ' + tier + ' to the public dataset?'
      const removal = removed.length ? '\n\nRemove ' + removed.length + ' existing identities:\n' + removed.join('\n') : ''
      if (!window.confirm(summary + removal)) return
      setPublishing(true)
      setToken('')
      const response = await fetch('/api/publish', {
        method: 'POST', credentials: 'omit', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ dataset: candidate, expectedPublishedAt: published.publishedAt, confirmRemoval: removed.length > 0 }),
      })
      if (response.status === 409) {
        setLoadState('failed')
        throw new Error('Publication changed. Refresh the published revision and review the draft before trying again.')
      }
      if (!response.ok) throw new Error(response.status === 401 || response.status === 503
        ? 'Publication authorization failed or is unavailable.' : 'Publication failed. Your local draft is still saved.')
      setPublished(validatePublicDataset(await response.json()))
      setReviewingDraft(false)
      setTier('')
      setActiveTable('Models')
      setMethod('')
      setSearch('')
      setStatus('Published successfully. Your local draft and notes are still available.')
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setPublishing(false)
      setToken('')
    }
  }

  function edit(identity: string, metadata: Partial<Metadata>) {
    if (!data || publishing || !canReplaceDraft()) return
    try {
      showDraft(saveMetadata(data, identity, metadata))
      if (!draft) setTier(published?.tier ?? '')
      setStatus('Local draft saved')
      setError('')
    } catch (reason) {
      setStatus('')
      setError((reason as Error).message)
    }
  }

  function submit() {
    setStatus('')
    try {
      if (!canReplaceDraft()) return
      const next = importTable(input, data?.metadata ?? {})
      showDraft(next)
      if (!draft) setTier('')
      setInput('')
      setError('')
      setImportOpen(false)
      setActiveTable('Models')
      setMethod('')
      setSearch('')
      setStatus('Imported ' + next.rows.length + ' model' + (next.rows.length === 1 ? '' : 's'))
    } catch (reason) {
      setError((reason as Error).message)
    }
  }

  async function copy(id: string) {
    try {
      await navigator.clipboard.writeText(id)
      setStatus('Copied identifier')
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
        <span className="privacy">{draft ? <><Icon name="lock" />Local draft</> : 'Public dataset'}</span>
        <label className="method-filter">Method <select aria-label="Filter by supported method" value={method} onChange={event => setMethod(event.target.value)}>
          <option value="">All methods</option>
          {method && !methods.includes(method) && <option>{method}</option>}
          {methods.map(value => <option key={value}>{value}</option>)}
        </select></label>
        {(!hasTools || activeTable === 'Models') && (
          <label className="method-filter">Search <input type="text" aria-label="Search models" className="cell-input" value={search} onChange={event => setSearch(event.target.value)} /></label>
        )}
        <button className="small-button" aria-pressed={showPaidOnly} onClick={() => setShowPaidOnly(value => !value)}>
          {showPaidOnly ? 'Hide paid-only models' : 'Show paid-only models'}
        </button>
      </div>
    </header>
    <section className="publication" aria-label="Dataset publication">
      <div className="publication-line">
        <p><strong>{draft ? 'Reviewing local draft' : 'Published dataset'}</strong> · {DATASET_SOURCE}
          {published?.publishedAt ? <> · Published tier {published.tier} · <time dateTime={published.publishedAt}>{new Date(published.publishedAt).toLocaleString()}</time></>
            : loadState === 'ready' ? ' · No publication yet' : ''}
        </p>
        <nav aria-label="Public dataset formats">
          <a href="/models.json">JSON</a><a href="/models.md">Markdown</a><a href="/models.html">HTML</a><a href="/llms.txt">llms.txt</a>
        </nav>
      </div>
      {loadState === 'loading' && <p>Loading published dataset…</p>}
      {loadState === 'failed' && <p>Could not load the current publication. Publishing is disabled until refreshed.</p>}
      <div className="publication-line">
        <button className="small-button" disabled={loadState === 'loading' || publishing} onClick={() => void loadPublication()}>Refresh publication</button>
        {!draft && savedDraft && <button className="small-button" disabled={publishing} onClick={openDraft}>Open saved local draft</button>}
        {draft && <button className="small-button" disabled={publishing} onClick={returnToPublished}>Return to published data</button>}
        {draft && <button className="small-button" disabled={publishing} onClick={discard}>Discard local draft</button>}
      </div>
      {draft && <form className="publish-form" onSubmit={event => { event.preventDefault(); void publish() }}>
        <p>Review all {draft.rows.length} models and {draft.tools.length} tools before publishing. Comments stay in the local draft.</p>
        <div className="publication-line">
          <label>Tier <select aria-label="Tier" required disabled={publishing} value={tier} onChange={event => {
            const value = event.target.value
            setTier(isValidTier(value) ? value : '')
          }}>
            <option value="">Select tier</option>
            {DATASET_TIERS.map(value => <option key={value}>{value}</option>)}
          </select></label>
          <label>Owner token <input type="password" autoComplete="off" value={token} disabled={publishing}
            onChange={event => setToken(event.target.value)} required /></label>
          <button className="import" disabled={publishing || loadState !== 'ready' || !tier || !token.trim()}>
            {publishing ? 'Publishing…' : 'Publish dataset'}
          </button>
        </div>
      </form>}
    </section>
    <div className="import-panel">
      <button className="import-toggle" disabled={publishing} aria-expanded={importOpen} aria-controls="import-form" onClick={() => setImportOpen(value => !value)}>
        <Icon name="clipboard" />Import rate limits <span aria-hidden="true">{importOpen ? '▾' : '▸'}</span>
      </button>
      <form id="import-form" hidden={!importOpen} onSubmit={event => { event.preventDefault(); submit() }}>
        <p id="help">Paste the full Google AI Studio rate limits page or a table with Model, Category, RPM, TPM and RPD columns.</p>
        <div className="entry">
          <textarea id="source" rows={3} spellCheck={false} aria-label="Rate limits to import" aria-describedby="help"
            placeholder="Paste tab-separated text, line-separated cells or Markdown here…"
            value={input} onChange={event => setInput(event.target.value)} />
          <button className="import" disabled={publishing || !input.trim()}>Import table <Icon name="arrow" /></button>
        </div>
      </form>
    </div>
    {error && <p role="alert">{error}</p>}
    <div role="status">{status}</div>
    {hasTools && <nav className="table-nav" aria-label="Rate limit tables">
      <button className="small-button" aria-pressed={activeTable === 'Models'} onClick={() => setActiveTable('Models')}>Models</button>
      <button className="small-button" aria-pressed={activeTable === 'Tools'} onClick={() => setActiveTable('Tools')}>Tools</button>
    </nav>}
    <LimitsTable title="Models" columns={showApiColumn ? apiColumns : columns} rows={models} copy={copy} edit={edit} duplicates={duplicates} busy={publishing} hidden={hasTools && activeTable === 'Tools'}
      emptyMessage={data ? 'No models with available limits' : undefined}>
      {data && <time dateTime={data.updated}>Updated on {new Date(data.updated).toLocaleString()}</time>}
    </LimitsTable>
    {hasTools && <LimitsTable title="Tools" columns={toolColumns} rows={tools} copy={copy} edit={edit} duplicates={duplicates} busy={publishing} hidden={activeTable !== 'Tools'}
      emptyMessage="No tools with available limits">
      {data && <time dateTime={data.updated}>Updated on {new Date(data.updated).toLocaleString()}</time>}
    </LimitsTable>}
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
