import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
} from 'lucide-react'
import { AIAction } from './ai'
import { fromComposition } from './authoring'
import { AutoText } from './AutoText'
import { ErrorBox, PageTitle, download, nav, now, stamp, uid, urlD, useApp } from './core'
import { PreRunFeedback } from './guided/Hub'
import { reportKind } from './ModelRun'
import { FeedbackCase } from './FeedbackCase'
import { HarborFeedback } from './HarborFeedback'
import { FoldSection } from './FoldSection'
import {
  canRevise,
  causes,
  findings,
  recordFeedback,
  retests,
  revisionRequest,
  type FeedbackEvent,
  type Finding,
} from './feedback'
import './feedback.css'

const titles = {
  note: 'Feedback recorded',
  revision: 'Revision drafted',
  resolve: 'Resolved',
  reopen: 'Reopened',
}
const status = (f: Finding) =>
  f.closed
    ? 'Resolved'
    : f.events.some((e) => e.kind === 'revision')
      ? 'Revision drafted'
      : f.events.length
        ? 'In progress'
        : f.disagreement
          ? 'Disagreement'
          : f.report.verdicts[f.c.id]
const byTrial = (id: string) => '#exports/' + id

// Only the layout preference goes into browser storage. Unsubmitted text stays
// in memory for the lifetime of this feedback page, keyed by score and criterion.
type ReviewDraft = {
  cause: FeedbackEvent['cause']
  note: string
  after: string
  revising: boolean
  agent: string
  retestId: string
}

function ReviewItem({ f, drafts }: { f: Finding; drafts: Map<string, ReviewDraft> }) {
  const { data, ds, user, edit, toast, trials } = useApp()
  const { report: r, q, c, events } = f
  const d = ds.find((d) => d.id === q.decisionId)
  const trial = trials.find((t) => t.id === r.trialId)
  const prior = events.at(-1)
  const draft = drafts.get(f.key)
  const [cause, choose] = useState<FeedbackEvent['cause']>(
    draft?.cause || prior?.cause || (f.disagreement ? 'other' : 'answer'),
  )
  const [note, write] = useState(draft?.note ?? '')
  const [after, change] = useState(draft?.after ?? c.text)
  const [suggestion, suggest] = useState<{ model: string; criteria: string[]; quotes: string[] }>()
  const [agent, credit] = useState(draft?.agent ?? '')
  const [error, bad] = useState('')
  const [retestId, pick] = useState(draft?.retestId ?? '')
  const [revising, revise] = useState(draft?.revising ?? false)
  useEffect(() => {
    if (note || revising || retestId || after !== c.text)
      drafts.set(f.key, { cause, note, after, revising, agent, retestId })
    else drafts.delete(f.key)
  }, [drafts, f.key, cause, note, after, revising, agent, retestId, c.text])
  const canEdit = canRevise(d, f)
  const revised = events.some((e) => e.kind === 'revision')
  const followups = useMemo(() => retests(data, f), [data, f])
  const selected = followups.find((x) => x.report.id === (f.closed ? prior?.retestId : retestId))
  const path = urlD(q.decisionId, 'questions') + '/' + q.questionId
  const request = revisionRequest(f, note)
  function submit(kind: FeedbackEvent['kind']) {
    const e: FeedbackEvent = {
      kind,
      id: uid(),
      time: now(),
      reportId: r.id,
      author: user,
      cause,
      note: note.trim(),
      questionId: q.questionId,
      criterionId: c.criterionId,
      ...(kind === 'revision'
        ? { before: c.text, after: after.trim(), ...(agent ? { agent } : {}) }
        : {}),
      ...(kind === 'resolve' && retestId ? { retestId } : {}),
    }
    try {
      edit((s) => recordFeedback(s, f, e))
      drafts.delete(f.key)
      change(c.text)
      credit('')
      bad('')
      write('')
      pick('')
      suggest(undefined)
      revise(false)
      toast(titles[kind])
      if (kind === 'revision') nav(path)
    } catch (err) {
      bad(err instanceof Error ? err.message : 'Could not save this note.')
    }
  }
  return (
    <section className="panel loop-item stack">
      <div className="between loop-title">
        <h2>{q.decision}</h2>
        <span className="hint">
          {trial?.name} · {q.question} · v{q.revision}
        </span>
      </div>
      <FeedbackCase finding={f} />
      {!!events.length && (
        <FoldSection heading="Review history" headingTag="h3">
          <div className="loop-log">
            {events.map((e) => (
              <div key={e.id}>
                <b>
                  {titles[e.kind]} · {e.author}
                </b>
                <span className="hint">
                  {' '}
                  · {stamp(e.time)} · {causes[e.cause]}
                </span>
                <p>{e.note}</p>
                {e.after && (
                  <details>
                    <summary>View edit {e.agent ? ' · assisted by ' + e.agent : ''}</summary>
                    <p>Before · {e.before}</p>
                    <p>Draft · {e.after}</p>
                  </details>
                )}
                {e.retestId && (
                  <a className="link" href={'#feedback/' + e.retestId}>
                    Linked scorecard · {e.retestId.slice(0, 7)}
                  </a>
                )}
              </div>
            ))}
          </div>
        </FoldSection>
      )}
      {(f.closed ? !!selected : followups.length > 0) && (
        <FoldSection className="loop-retest" heading="Compare retest results" headingTag="h3">
          <div className="stack">
            {!f.closed && (
              <label>
                Follow-up scorecard
                <select value={retestId} onChange={(e) => pick(e.target.value)}>
                  <option value="">Select a follow-up</option>
                  {followups.map((x) => (
                    <option key={x.report.id} value={x.report.id}>
                      v{x.q.revision} · {x.q.question} · {x.verdict} · {x.report.reviewer} ·{' '}
                      {stamp(x.report.time)} · {x.report.id.slice(0, 7)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {selected && (
              <>
                <div className="actions">
                  <b>{r.verdicts[c.id]}</b>
                  <ArrowRight size={16} />
                  <b>{selected.verdict}</b> ·{' '}
                  {selected.sameAttempt
                    ? 'Same saved answer, rescored'
                    : selected.publicChanged
                      ? 'Public task changed'
                      : selected.report.attemptId || selected.report.gradeId
                        ? 'Different run'
                        : 'Separate manual record'}
                </div>
                <p>
                  {selected.changed
                    ? 'Revised criterion · ' + selected.c.text
                    : 'Criterion unchanged'}
                </p>
                <p className="hint">
                  {reportKind(selected.report)} · {selected.report.reviewer} · v
                  {selected.q.revision}. Changes in grading or task content can affect this result.
                </p>
                <details>
                  <summary>Inspect follow-up answer</summary>
                  <p>{selected.q.prompt}</p>
                  <blockquote>
                    {selected.report.answers[selected.q.question] || 'No answer text was recorded.'}
                  </blockquote>
                </details>
              </>
            )}
          </div>
        </FoldSection>
      )}
      <div className="loop-form stack">
        <h3>{f.closed ? 'Reopen this finding' : 'Your review'}</h3>
        {!f.closed && (
          <p className="loop-instructions">
            {f.disagreement
              ? 'Do you think the answer meets this criterion? Explain what the source supports or how the criterion should change.'
              : 'Check the answer against the source and explain whether the score is justified.'}
          </p>
        )}
        <label>
          What needs attention?
          <select value={cause} onChange={(e) => choose(e.target.value as FeedbackEvent['cause'])}>
            {Object.entries(causes).map(([key, label]) => (
              <option value={key} key={key}>
                {key === 'other' ? 'Rating disagreement or other issue' : label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Review note
          <AutoText
            rows={3}
            maxLength={4000}
            placeholder="I would give this a pass or fail because…"
            value={note}
            onChange={(e) => {
              write(e.target.value)
              suggest(undefined)
            }}
          />
        </label>
        <p className="hint">
          Saved as {user}. Your note stays private unless you preview and confirm an authoring
          request.
        </p>
        {revising && canEdit && (
          <>
            <div className="actions">
              <AIAction
                operation="compose"
                label="Ask AI for a revision"
                payload={{ ...request, difficulty: 'standard' }}
                disabled={!note.trim() || !q.evidence.length || request.text.length > 16000}
                reason="Add a concise note and verify source evidence before sending"
                onResult={({ value, receipt }) => {
                  try {
                    if (!value.drafts?.[0]) throw Error(value.missing || 'More evidence is needed.')
                    const draft = fromComposition(value.drafts[0], q.evidence, receipt)
                    const candidates = draft.questions[0].criteria
                      .filter((x) => x.dimension === c.dimension && x.text.trim() !== c.text)
                      .map((x) => x.text)
                    if (!candidates.length)
                      throw Error('No alternative criterion for this dimension. Edit it manually.')
                    suggest({
                      model: receipt.model,
                      criteria: candidates,
                      quotes: draft.evidence.map((e) => e.quote),
                    })
                    bad('')
                  } catch (e) {
                    bad(e instanceof Error ? e.message : 'Review the cited passages.')
                  }
                }}
              />
            </div>
            {suggestion && (
              <div className="loop-suggestions">
                <h3>Suggestions · {suggestion.model}</h3>
                <p className="hint">
                  Check each suggestion against the excerpts. Choose one to edit.
                </p>
                <details>
                  <summary>Check quoted evidence</summary>
                  {suggestion.quotes.map((text, i) => (
                    <blockquote key={i}>{text}</blockquote>
                  ))}
                </details>
                {suggestion.criteria.map((text, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      change(text)
                      credit(suggestion.model)
                    }}
                  >
                    {text}
                    <b>Use wording</b>
                  </button>
                ))}
              </div>
            )}
            <label>
              Revised criterion
              <AutoText value={after} maxLength={16000} onChange={(e) => change(e.target.value)} />
            </label>
            <p className="hint">
              This opens v{q.revision + 1} as a draft and keeps the previous review and score. Only
              this criterion's wording changes. A new approval is required before export.
            </p>
          </>
        )}
        <ErrorBox error={error} />
        <div className="actions">
          {f.closed ? (
            <button className="btn" disabled={!note.trim()} onClick={() => submit('reopen')}>
              Reopen
            </button>
          ) : revising && canEdit ? (
            <>
              <button
                className="btn brandbtn"
                disabled={!note.trim() || !after.trim() || after.trim() === c.text}
                onClick={() => submit('revision')}
              >
                Create revision
              </button>
              <button className="btn" onClick={() => revise(false)}>
                Back
              </button>
            </>
          ) : (
            <>
              <button
                className="btn brandbtn"
                disabled={!note.trim()}
                onClick={() => submit('note')}
              >
                Save note
              </button>
              {canEdit && (
                <button
                  className="btn"
                  onClick={() => {
                    revise(true)
                    if (!note && prior) write(prior.note)
                  }}
                >
                  Revise criterion
                </button>
              )}
              <button
                className="btn"
                disabled={!note.trim() || (revised && !selected)}
                onClick={() => submit('resolve')}
              >
                <CheckCircle2 />
                Resolve
              </button>
            </>
          )}
        </div>
        {!canEdit && !f.closed && (
          <p className="hint">
            {!revised
              ? 'This scorecard is read-only. Continue in the current question.'
              : followups.length
                ? 'Select a follow-up scorecard before resolving.'
                : d?.status === 'approved'
                  ? 'Rebuild the approved question and save a new score to check the revision.'
                  : 'The revised question needs approval before you can retest it.'}
          </p>
        )}
      </div>
      <div className="actions">
        {d && (
          <a className="btn small" href={'#' + path}>
            Open question · v{d.revision}
          </a>
        )}
        {!!prior && !f.closed && d?.status === 'approved' && (
          <a className="btn small" href={byTrial(r.trialId)}>
            Build and retest <ArrowRight />
          </a>
        )}
      </div>
      <details className="loop-meta">
        <summary>Scorecard details and private log</summary>
        {[r, ...f.peers].map((card) => (
          <p key={card.id} className="hint">
            {reportKind(card)} · {card.reviewer} · {stamp(card.time)} · {card.id.slice(0, 7)}
          </p>
        ))}
        <button
          className="btn small"
          onClick={() =>
            download('private_feedback_' + r.id.slice(0, 8) + '.json', {
              reportId: r.id,
              trialId: r.trialId,
              question: q.question,
              questionId: q.questionId,
              criterion: c,
              verdict: r.verdicts[c.id],
              events,
            })
          }
        >
          <Download />
          Private log
        </button>
      </details>
    </section>
  )
}

export function Feedback({
  reportId,
  questionId,
}: {
  reportId?: string
  questionId?: string | null
}) {
  const { data, project, ds, trials } = useApp()
  const rows = useMemo(() => findings(data, project.id, reportId), [data, project.id, reportId])
  const [trial, select] = useState('')
  const requested =
    reportId && questionId ? rows.find((f) => f.q.questionId === questionId)?.key : undefined
  const [key, focus] = useState(requested || '')
  useEffect(() => {
    if (requested) focus(requested)
  }, [requested])
  const [drafts] = useState(() => new Map<string, ReviewDraft>())
  const [narrowScreen] = useState(() => window.matchMedia('(max-width: 960px)'))
  const [narrow, setNarrow] = useState(narrowScreen.matches)
  const [mobileList, setMobileList] = useState(false)
  const [desktopList, setDesktopList] = useState(() => localStorage.getItem('studioFeedbackList'))
  useEffect(() => {
    const resize = () => {
      setNarrow(narrowScreen.matches)
      setMobileList(false)
    }
    narrowScreen.addEventListener('change', resize)
    return () => narrowScreen.removeEventListener('change', resize)
  }, [narrowScreen])
  const grid = useRef<HTMLDivElement>(null)
  function selectFinding(id: string) {
    focus(id)
    setMobileList(false)
    // The queue can stay in view while the reviewer is several passages down.
    requestAnimationFrame(() => {
      const item = grid.current?.querySelector('.loop-item')
      if (!item) return
      const top = item.getBoundingClientRect().top
      if (top < 70 || top > window.innerHeight / 2) item.scrollIntoView({ block: 'start' })
    })
  }
  const [mode, filter] = useState(
    reportId || !rows.some((x) => x.flagged && !x.closed) ? 'all' : 'open',
  )
  const scoped = rows.filter((f) => !trial || trial === f.report.trialId)
  const shown = scoped.filter(
    (f) =>
      mode === 'all' ||
      (mode === 'resolved'
        ? f.closed
        : mode === 'disputes'
          ? f.disagreement && !f.closed
          : f.flagged && !f.closed),
  )
  const current = shown.find((f) => f.key === key) || shown[0]
  const position = shown.indexOf(current)
  const listOpen = narrow
    ? mobileList
    : desktopList === null
      ? shown.length > 1
      : desktopList === 'open'
  function toggleList() {
    if (narrow) setMobileList(!listOpen)
    else {
      const preference = listOpen ? 'closed' : 'open'
      localStorage.setItem('studioFeedbackList', preference)
      setDesktopList(preference)
    }
  }
  useEffect(() => {
    if (!listOpen) return
    const list = grid.current?.querySelector('.loop-list')
    const active = list?.querySelector('[aria-pressed="true"]')
    if (!active || !list) return
    const row = active.getBoundingClientRect(),
      box = list.getBoundingClientRect()
    if (row.top < box.top || row.bottom > box.bottom) list.scrollTop += row.top - box.top
  }, [listOpen, current?.key])
  const pending = ds.filter((d) => d.status === 'changes')
  const ready = ds.find((d) => d.status === 'approved')
  const hasPairs = !reportId && !!project.harborPairs?.length
  const requestedPair = !reportId && questionId?.startsWith('harbor-')
    ? questionId.slice('harbor-'.length)
    : undefined
  return (
    <>
      <PageTitle
        title="Feedback loop"
        description="Read the cited passage and the answer. Decide whether the answer meets the scoring criterion."
      >
        {reportId ? (
          <a className="btn" href="#feedback">
            All scorecards
          </a>
        ) : (
          <a className="btn" href="#lab">
            Evaluation lab
          </a>
        )}
      </PageTitle>
      <div className="loop stack">
        {(hasPairs || requestedPair) && (
          <HarborFeedback requested={requestedPair} expanded={!rows.length || !!requestedPair} />
        )}
        {!reportId && <PreRunFeedback />}
        {!!pending.length && (
          <details className="panel loop-pending">
            <summary>Reviewer change requests · {pending.length}</summary>
            {pending.map((d) => (
              <a key={d.id} className="link" href={'#' + urlD(d.id, 'review')}>
                {d.title} · v{d.revision} <ArrowRight size={15} />
              </a>
            ))}
          </details>
        )}
        {!rows.length ? hasPairs ? null : (
          <section className="panel loop-start stack">
            <RefreshCw />
            <h2>
              {reportId ? 'Scorecard unavailable in this project' : 'Start with one scored answer'}
            </h2>
            <p>
              Build an approved question in Exports. Enter an answer manually or request a model
              run, then score it and select <b>Review feedback</b>. Simulations stay outside this
              queue.
            </p>
            <div className="actions">
              <a className="btn brandbtn" href={ready ? byTrial(ready.trialId) : '#questions'}>
                {ready ? 'Build a task' : 'Open questions'}
                <ArrowRight />
              </a>
              <a className="btn" href="#coverage">
                Check coverage
              </a>
            </div>
          </section>
        ) : (
          <>
            <div className="actions loop-filters">
              {current && (
                <div className="loop-browse">
                  <button
                    className="btn small loop-toggle"
                    title={listOpen ? 'Hide review list' : 'Show review list'}
                    aria-expanded={listOpen}
                    aria-controls="feedback-list"
                    onClick={toggleList}
                  >
                    {listOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
                    {listOpen ? 'Hide list' : 'Show list'}
                  </button>
                  {!listOpen && shown.length > 1 && (
                    <div className="loop-pager" role="group" aria-label="Review items">
                      <button
                        className="icon"
                        aria-label="Previous item"
                        title="Previous item"
                        disabled={position === 0}
                        onClick={() => selectFinding(shown[position - 1].key)}
                      >
                        <ChevronLeft />
                      </button>
                      <span aria-live="polite">
                        {position + 1} of {shown.length}
                      </span>
                      <button
                        className="icon"
                        aria-label="Next item"
                        title="Next item"
                        disabled={position === shown.length - 1}
                        onClick={() => selectFinding(shown[position + 1].key)}
                      >
                        <ChevronRight />
                      </button>
                    </div>
                  )}
                </div>
              )}
              {!reportId && (
                <select
                  aria-label="Feedback trial"
                  value={trial}
                  onChange={(e) => select(e.target.value)}
                >
                  <option value="">All trials</option>
                  {trials.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
              {(
                [
                  ['open', 'Needs review', scoped.filter((f) => !f.closed && f.flagged).length],
                  [
                    'disputes',
                    'Disagreements',
                    scoped.filter((f) => !f.closed && f.disagreement).length,
                  ],
                  ['resolved', 'Resolved', scoped.filter((f) => f.closed).length],
                  ['all', 'All', scoped.length],
                ] as const
              ).map(([id, label, n]) => (
                <button
                  key={id}
                  className="btn small"
                  aria-pressed={mode === id}
                  onClick={() => filter(id)}
                >
                  {label} · {n}
                </button>
              ))}
            </div>
            {current ? (
              <div className={listOpen ? 'loop-grid' : 'loop-grid loop-wide'} ref={grid}>
                <div
                  className="panel loop-list"
                  id="feedback-list"
                  hidden={!listOpen}
                  role="region"
                  aria-label="Scored criteria"
                >
                  {shown.map((f) => (
                    <button
                      key={f.key}
                      aria-pressed={f === current}
                      onClick={() => selectFinding(f.key)}
                    >
                      <small>
                        {f.q.question} · v{f.q.revision} · {status(f)}
                      </small>
                      <b>{f.q.prompt}</b>
                      <span>{f.c.text}</span>
                      <small>
                        {trials.find((t) => t.id === f.report.trialId)?.name} ·{' '}
                        {stamp(f.report.time)}
                      </small>
                    </button>
                  ))}
                </div>
                <ReviewItem key={current.key} f={current} drafts={drafts} />
              </div>
            ) : (
              <p>No criteria match this filter.</p>
            )}
          </>
        )}
      </div>
    </>
  )
}
