import { useEffect, useState } from 'react'
import {
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Library,
  Plus,
  Search,
} from 'lucide-react'
import { useApp } from './core'
import { normalizeTrialId } from './domain'
import { listPath } from './ListViews'
import './publicCatalog.css'

export type CatalogItem = {
  id: string
  name: string
  doi: string
  title: string
  phase: string
  indication: string
  nct?: string
  paperUrl: string
  protocolUrl?: string
  sapUrl?: string
  sapType?: string
}

const pageSize = 5
const source = 'https://huggingface.co/datasets/trialdesignbench/source'

// Do not pass arbitrary URLs from an imported catalog to the browser or the add-trial form.
function validPaper(item: CatalogItem, revision: string) {
  if (!item || typeof item.doi !== 'string' || !/^10\.\d{4,9}\/[a-z0-9_.()-]+$/.test(item.doi))
    return false
  const folder = source + '/resolve/' + revision + '/documents/' + item.id + '/'
  return (
    item.id === item.doi.replace('/', '_') &&
    [item.name, item.title, item.phase, item.indication].every((v) => typeof v === 'string') &&
    [item.nct, item.sapType].every((v) => v === undefined || typeof v === 'string') &&
    item.paperUrl === 'https://doi.org/' + item.doi &&
    (item.protocolUrl === undefined || item.protocolUrl === folder + 'protocol.pdf') &&
    (item.sapUrl === undefined || item.sapUrl === folder + 'sap.pdf')
  )
}

function documentLabel(kind?: string) {
  if (kind === 'Protocol+SAP') return 'Protocol + SAP'
  if (kind === 'Prot_SAP_ICF') return 'Protocol + SAP + consent'
  if (kind === 'Protocol only') return 'Protocol only'
  return kind === 'SAP' ? 'SAP' : 'Study document'
}

export function PublicCatalog({
  onAdd,
  initialOpen = false,
}: {
  onAdd: (item: CatalogItem) => void
  initialOpen?: boolean
}) {
  const { project, trials, ds } = useApp()
  const catalog = project.publicCatalog
  const [open, setOpen] = useState(initialOpen)
  const [scope, filter] = useState('all')
  const [items, setItems] = useState<CatalogItem[]>()
  const [failed, setFailed] = useState(false)
  const [query, search] = useState('')
  const [page, selectPage] = useState(0)
  useEffect(() => {
    if (!open || !catalog || items || failed) return
    const controller = new AbortController()
    async function load({ count, revision }: { count: number; revision: string }) {
      const res = await fetch('/tdb-catalog.json', { signal: controller.signal, cache: 'no-cache' })
      if (!res.ok) throw Error()
      const data = await res.json()
      if (
        !/^[a-f0-9]{40}$/.test(revision) ||
        data.revision !== revision ||
        !Array.isArray(data.items) ||
        data.items.length !== count ||
        !data.items.every((item: CatalogItem) => validPaper(item, revision))
      )
        throw Error()
      if (!controller.signal.aborted) setItems(data.items)
    }
    load(catalog).catch(() => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => controller.abort()
  }, [open, catalog, items, failed])
  if (!catalog) return null
  const words = query.trim().toLowerCase().split(/\s+/)
  const counts = new Map<string, number>()
  for (const d of ds) {
    counts.set(
      d.trialId,
      (counts.get(d.trialId) ?? 0) + d.questions.filter((q) => q.prompt.trim()).length,
    )
  }
  // Different papers may reference one NCT. Attribute questions only to the matching paper.
  const byDoi = new Map<string, typeof trials>()
  for (const trial of trials) {
    const doi = normalizeTrialId(trial.doi)
    if (doi) byDoi.set(doi, [...(byDoi.get(doi) ?? []), trial])
  }
  const results =
    items?.filter((item) => {
      const matching = byDoi.get(item.id) ?? []
      const hasQuestions = matching.some((t) => counts.get(t.id))
      if (scope === 'with' && !hasQuestions) return false
      if (scope === 'without' && hasQuestions) return false
      if (scope === 'new' && matching.length) return false
      const text = [
        ...matching.map((t) => t.name),
        item.name,
        item.title,
        item.indication,
        item.phase,
        item.paperUrl,
        item.id,
        item.nct,
      ]
        .join(' ')
        .toLowerCase()
      return words.every((word) => text.includes(word))
    }) ?? []
  const start = page * pageSize
  const pages = Math.ceil(results.length / pageSize)
  const visible = results.slice(start, start + pageSize)
  return (
    <details
      className="public-catalog panel"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <Library size={18} />
        Public source catalog
        <span>{catalog.count.toLocaleString('en-US')} papers</span>
        <ChevronDown size={16} />
      </summary>
      {failed ? (
        <div role="alert" className="catalog-notice">
          Could not load the matching catalog. Check the installed snapshot.{' '}
          <button className="link" onClick={() => setFailed(false)}>
            Retry
          </button>
        </div>
      ) : !items ? (
        <p className="catalog-notice" role="status">
          Loading public sources…
        </p>
      ) : (
        <>
          <div className="public-filters">
            <div className="with-icon">
              <Search />
              <input
                type="search"
                placeholder="Search title, NCT, DOI or indication…"
                aria-label="Search public catalog"
                value={query}
                onChange={(e) => {
                  search(e.target.value)
                  selectPage(0)
                }}
              />
            </div>
            <select
              aria-label="Paper coverage"
              className="compact"
              value={scope}
              onChange={(e) => {
                filter(e.target.value)
                selectPage(0)
              }}
            >
              <option value="all">All papers</option>
              <option value="with">With questions here</option>
              <option value="without">No questions here</option>
              <option value="new">Outside this project</option>
            </select>
            {pages > 0 && (
              <div className="public-pages">
                <span className="hint" aria-live="polite">
                  {start + 1}–{start + visible.length} of {results.length.toLocaleString('en-US')}
                </span>
                {pages > 1 && (
                  <>
                    <button
                      className="icon"
                      aria-label="Previous catalog page"
                      disabled={!page}
                      onClick={() => selectPage(page - 1)}
                    >
                      <ChevronLeft />
                    </button>
                    <select
                      className="compact"
                      aria-label="Catalog page"
                      value={page}
                      onChange={(e) => selectPage(Number(e.target.value))}
                    >
                      {Array.from({ length: pages }, (_, i) => (
                        <option key={i} value={i}>
                          {i + 1} / {pages}
                        </option>
                      ))}
                    </select>
                    <button
                      className="icon"
                      aria-label="Next catalog page"
                      disabled={page === pages - 1}
                      onClick={() => selectPage(page + 1)}
                    >
                      <ChevronRight />
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          <p className="hint catalog-notice">
            Coverage matches a paper’s DOI to questions in this project. A trial may have several
            papers.
          </p>
          {!results.length && (
            <div className="catalog-notice" role="status">
              No papers match your search.{' '}
              <button
                className="link"
                onClick={() => {
                  search('')
                  filter('all')
                  selectPage(0)
                }}
              >
                Reset filters
              </button>
            </div>
          )}
          {visible.map((item) => {
            const matches = byDoi.get(item.id) ?? []
            return (
              <article className="public-paper" key={item.id}>
                <div>
                  <p className="hint">
                    {[item.nct, item.phase, item.indication].filter(Boolean).join(' · ')}
                  </p>
                  <h3>{item.title}</h3>
                  <div className="public-docs">
                    <a
                      className="link"
                      href={item.paperUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {item.doi} <ExternalLink />
                    </a>
                    {item.protocolUrl && (
                      <a
                        className="link"
                        href={item.protocolUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Protocol <ExternalLink />
                      </a>
                    )}
                    {item.sapUrl && (
                      <a
                        className="link"
                        href={item.sapUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {documentLabel(item.sapType)} <ExternalLink />
                      </a>
                    )}
                  </div>
                </div>
                <div className="public-actions">
                  {matches.length ? (
                    matches.map((t) => (
                      <div className="paper-links" key={t.id}>
                        <a className="btn small soft" href={'#trial/' + t.id}>
                          {matches.length === 1 ? 'Open study' : 'Open ' + t.name} <ArrowRight />
                        </a>
                        <a className="link" href={'#' + listPath('map', t.id)}>
                          {counts.get(t.id) ?? 0}{' '}
                          {counts.get(t.id) === 1 ? 'question' : 'questions'} · Map
                        </a>
                      </div>
                    ))
                  ) : (
                    <button className="btn small" type="button" onClick={() => onAdd(item)}>
                      <Plus /> Add trial
                    </button>
                  )}
                </div>
              </article>
            )
          })}
        </>
      )}
    </details>
  )
}
