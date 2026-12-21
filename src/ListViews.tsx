import { useId, useState, type ReactNode } from 'react'
import { BookOpen, ChevronDown, ChevronRight, GitFork, ListFilter } from 'lucide-react'
import { Badge, fmt, stamp, statuses, urlD, useApp } from './core'
import type { Decision, Question, Status, Trial } from './types'
import { ReadingView } from './ReadingView'
import { RowActions } from './guided/Hub'
import './questionLibrary.css'
import './listViews.css'

type Mode = 'overview' | 'questions' | 'review'
type View = 'trial' | 'latest' | 'status'
type Group = { d: Decision; trial: string; questions: Question[] }

export function questionPath(d: Decision, q: Question) {
  return urlD(d.id, 'questions') + '/' + q.id
}

export function listPath(page: string, trialId = '', status: Status | '' = '') {
  const query = new URLSearchParams()
  if (trialId) query.set('trial', trialId)
  if (status) query.set('status', status)
  return query.size ? page + '?' + query : page
}

// A primary decision supplies each question's status and last revision time.
// Secondary links provide context and never add another question to a count.
export function useListGroups(trialId: string) {
  const { ds, trials } = useApp()
  const names = new Map(trials.map((t) => [t.id, t.name]))
  return ds
    .filter((d) => !trialId || d.trialId === trialId)
    .map((d) => ({ d, trial: names.get(d.trialId) ?? '', questions: d.questions }))
}

export const questionCount = (groups: Group[]) => groups.reduce((n, g) => n + g.questions.length, 0)
function count(n: number, label: string) {
  return n + ' ' + label + (n === 1 ? '' : 's')
}

export function TrialSelect({
  value,
  on,
  setAll = true,
}: {
  value: string
  on: (id: string) => void
  setAll?: boolean
}) {
  const { trials } = useApp()
  return (
    <select
      className="compact"
      aria-label="Filter by trial"
      value={value}
      onChange={(e) => on(e.target.value)}
    >
      {setAll && <option value="">All trials</option>}
      {trials.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
    </select>
  )
}

export function useListView() {
  const [view, change] = useState<View>(() => {
    const stored = localStorage.studioListView
    return stored === 'latest' || stored === 'status' ? stored : 'trial'
  })
  const selector = (
    <label className="list-view">
      <ListFilter size={16} aria-hidden="true" />
      <select
        className="compact"
        aria-label="List view"
        value={view}
        onChange={(e) => {
          const value = e.target.value as View
          localStorage.studioListView = value
          change(value)
        }}
      >
        <option value="trial">By trial</option>
        <option value="latest">Latest</option>
        <option value="status">By status</option>
      </select>
    </label>
  )
  return { view, selector }
}

function Branch({
  kind,
  heading,
  aside,
  children,
  collapsed = false,
}: {
  kind: 'trial' | 'decision' | 'status'
  heading: ReactNode
  aside?: ReactNode
  children: ReactNode
  collapsed?: boolean
}) {
  const [open, set] = useState(!collapsed)
  const id = useId()
  return (
    <section className={kind + '-group' + (kind === 'decision' ? '' : ' panel')}>
      <div className="branch-head">
        <button
          type="button"
          className={kind + '-toggle'}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => set(!open)}
        >
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          {heading}
        </button>
        {aside}
      </div>
      <div id={id} hidden={!open}>
        {children}
      </div>
    </section>
  )
}

function ReviewLink({ group }: { group: Group }) {
  const { d, trial, questions } = group
  return (
    <a href={'#' + urlD(d.id, 'review')} className="review-entry">
      <div>
        <div className="catalog-meta">
          <b>{trial}</b>
          <span>{count(questions.length, 'question')}</span>
        </div>
        <h3>{d.title || 'Untitled decision'}</h3>
        <small>
          v{d.revision} · {d.author} · {fmt(d.updated)}
        </small>
      </div>
      <Badge s={d.status} />
      <ChevronRight size={16} />
    </a>
  )
}

function QuestionRow({
  group,
  q,
  mode,
  nested,
  index,
}: {
  group: Group
  q: Question
  mode: Mode
  nested: boolean
  index: number
}) {
  const { d, trial } = group
  const { ds } = useApp()
  const imported = d.intake?.promptId === q.label && q.id.startsWith('intake-')
  const number = imported ? q.label : 'Q' + (index + 1)
  const criteria = q.criteria.length + ' ' + (q.criteria.length === 1 ? 'criterion' : 'criteria')
  const href = '#' + (mode === 'review' ? urlD(d.id, 'review') + '/' + q.id : questionPath(d, q))
  const label = (!imported && q.label.trim()) || q.prompt.trim() || 'Untitled question'
  if (mode !== 'questions')
    return (
      <a className="catalog-item short-question" href={href}>
        <div>
          {!nested && (
            <div className="catalog-meta">
              <b>{trial}</b>
              <span>{d.title || 'Untitled decision'}</span>
              <time title={stamp(d.updated)}>{fmt(d.updated)}</time>
            </div>
          )}
          <h3>
            <span>{number}</span>
            {label}
          </h3>
        </div>
        <small>{criteria}</small>
        {!nested && <Badge s={d.status} />}
        <ChevronRight size={16} />
      </a>
    )
  const linked = q.linkedDecisions ?? []
  return (
    <article className="catalog-item">
      <div className="catalog-meta">
        <b>{nested ? number : trial}</b>
        <span>{q.kind === 'extraction_only' ? 'Extraction only' : 'Derivation with R'}</span>
        <span>{criteria}</span>
        {!nested && <time title={stamp(d.updated)}>{fmt(d.updated)}</time>}
      </div>
      {!nested && <Badge s={d.status} />}
      <a className="catalog-question" href={href}>
        <h2>{imported ? q.prompt : q.label.trim() || 'Untitled question'}</h2>
        {!imported && <p>{q.prompt.trim() || 'No prompt yet.'}</p>}
      </a>
      {(!nested || linked.length > 0) && (
        <div className="catalog-links">
          <a href={'#' + urlD(d.id)}>
            <GitFork size={14} /> {d.title || 'Untitled decision'}
          </a>
          {linked.map((link) => {
            const label = (link.title || 'Untitled decision') + ' · v' + link.revision
            return ds.some((other) => other.id === link.id && other.trialId === d.trialId) ? (
              <a key={link.id} href={'#' + urlD(link.id)}>
                <GitFork size={14} /> {label}
              </a>
            ) : (
              <span key={link.id}>{label}</span>
            )
          })}
        </div>
      )}
      <ReadingView q={q} />
      {mode==='questions'&&<RowActions d={d} q={q}/>}
    </article>
  )
}

function Rows({ groups, mode, nested = false }: { groups: Group[]; mode: Mode; nested?: boolean }) {
  return (
    <>
      {groups.map((group) => {
        const { d, questions } = group
        if (mode === 'review' && !nested) return <ReviewLink key={d.id} group={group} />
        const rows = questions.map((q) => (
          <QuestionRow
            key={d.id + '/' + q.id}
            group={group}
            q={q}
            mode={mode}
            nested={nested}
            index={d.questions.indexOf(q)}
          />
        ))
        if (!nested) return rows
        const review = mode === 'review'
        return (
          <Branch
            key={d.id}
            kind="decision"
            heading={
              <>
                <GitFork size={15} />
                <span className="branch-title">
                  {d.title || 'Untitled decision'}
                  {review && (
                    <small>
                      v{d.revision} · {d.author} · {fmt(d.updated)}
                    </small>
                  )}
                </span>
                <span className="branch-count">{count(questions.length, 'question')}</span>
              </>
            }
            aside={
              <div className="branch-actions">
                <Badge s={d.status} />
                <a className="link" href={'#' + urlD(d.id, review ? 'review' : 'rule')}>
                  {review ? 'Open review' : 'View rule'}
                </a>
              </div>
            }
          >
            {rows.length ? rows : <p className="empty-branch">No questions yet.</p>}
          </Branch>
        )
      })}
    </>
  )
}

export function ListContent({
  groups,
  mode,
  view,
  trials,
  searching = false,
}: {
  groups: Group[]
  mode: Mode
  view: View
  trials?: Trial[]
  searching?: boolean
}) {
  const { trials: allTrials } = useApp()
  if (view === 'latest')
    return (
      <div className="panel flat-list">
        <Rows groups={groups} mode={mode} />
      </div>
    )
  if (view === 'status')
    return (
      <div className="branch-list">
        {statuses.map((status) => {
          const rows = groups.filter((g) => g.d.status === status)
          if (!rows.length) return null
          return (
            <Branch
              kind="status"
              key={status}
              heading={
                <>
                  <Badge s={status} />
                  <span className="branch-count">
                    {mode === 'review' ? count(rows.length, 'decision') + ' · ' : ''}
                    {count(questionCount(rows), 'question')}
                  </span>
                </>
              }
            >
              <Rows groups={rows} mode={mode} />
            </Branch>
          )
        })}
      </div>
    )
  const byTrial = new Map<string, Group[]>()
  for (const group of groups) {
    const id = group.d.trialId
    if (!byTrial.has(id)) byTrial.set(id, [])
    byTrial.get(id)!.push(group)
  }
  const visible = trials ?? allTrials.filter((t) => byTrial.has(t.id))
  return (
    <div className="branch-list">
      {visible.map((t, i) => {
        const rows = byTrial.get(t.id) ?? []
        return (
          <Branch
            key={t.id}
            kind="trial"
            collapsed={!searching && visible.length > 3 && i > 0}
            heading={
              <>
                <BookOpen size={17} />
                <span className="branch-title">{t.name}</span>
                <span className="branch-count">
                  {count(rows.length, 'decision')} · {count(questionCount(rows), 'question')}
                </span>
              </>
            }
            aside={
              <a className="link" href={'#trial/' + t.id}>
                Open source
              </a>
            }
          >
            {rows.length ? (
              <Rows groups={rows} mode={mode} nested />
            ) : (
              <p className="empty-branch">No questions yet. Open the source to start a question.</p>
            )}
          </Branch>
        )
      })}
    </div>
  )
}
