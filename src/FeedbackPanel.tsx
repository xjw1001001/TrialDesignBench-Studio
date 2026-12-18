import { useMemo, useState } from 'react'
import { ArrowRight, CheckCircle2, Download, RefreshCw } from 'lucide-react'
import { AIAction } from './ai'
import { fromComposition } from './authoring'
import { AutoText } from './AutoText'
import { ErrorBox, PageTitle, download, nav, now, stamp, uid, urlD, useApp } from './core'
import { aiTrace, reportKind } from './ModelRun'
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
      ? 'Awaiting retest'
      : f.events.length
        ? 'In progress'
        : f.disagreement
          ? 'Disagreement'
          : f.report.verdicts[f.c.id]
const byTrial = (id: string) => '#exports/' + id

function ReviewItem({ f }: { f: Finding }) {
  const { data, ds, user, edit, toast, trials } = useApp()
  const { report: r, q, c, events } = f
  const d = ds.find((d) => d.id === q.decisionId)
  const trial = trials.find((t) => t.id === r.trialId)
  const { grade, attempt } = aiTrace(r, data)
  const prior = events.at(-1)
  const [cause, choose] = useState<FeedbackEvent['cause']>(prior?.cause || 'answer')
  const [note, write] = useState('')
  const [after, change] = useState(c.text)
  const [suggestion, suggest] = useState<{ model: string; criteria: string[]; quotes: string[] }>()
  const [agent, credit] = useState('')
  const [error, bad] = useState('')
  const [retestId, pick] = useState('')
  const [revising, revise] = useState(false)
  const canEdit = canRevise(d, f)
  const revised = events.some((e) => e.kind === 'revision')
  const followups = retests(data, f)
  const selected = followups.find((x) => x.report.id === (f.closed ? prior?.retestId : retestId))
  const path = urlD(q.decisionId, 'questions') + '/' + q.questionId
  const request = revisionRequest(f, note)
  const why = grade?.marks.find((m) => m.id === c.id)?.rationale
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
      <div className="between">
        <span className="eyebrow">
          {trial?.name} · {q.question} · v{q.revision}
        </span>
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
      </div>
      <div>
        <h2>{q.decision}</h2>
        <p className="hint">
          {reportKind(r)} · {r.reviewer} · {stamp(r.time)} · {r.id.slice(0, 7)}
        </p>
      </div>
      <div className="loop-ruling">
        <div className="actions">
          <b>{r.verdicts[c.id]}</b>
          <span>
            {c.importance} importance {c.dimension && ' · ' + c.dimension}
          </span>
        </div>
        <p>{c.text}</p>
        {why && <p className="hint">Judge reasoning · {why}</p>}
        {f.peers.map((p) => (
          <p className="hint" key={p.id}>
            {reportKind(p)} · {p.reviewer} · {p.verdicts[c.id]}
            {p.verdicts[c.id] !== r.verdicts[c.id] ? ' · Disagrees on this answer' : ''}
          </p>
        ))}
      </div>
      <details open={q.prompt.length + (r.answers[q.question]?.length || 0) < 680}>
        <summary>Question and answer {attempt ? ' · ' + attempt.receipt.model : ''}</summary>
        <p>{q.prompt}</p>
        <blockquote>{r.answers[q.question] || 'No answer text was recorded.'}</blockquote>
      </details>
      <details>
        <summary>Source evidence · {q.evidence.length}</summary>
        {q.evidence.map((e, i) => (
          <blockquote key={i}>
            <b>{trial?.sections.find((s) => s.id === e.sectionId)?.title || e.sectionId}</b>
            <p>{e.quote}</p>
          </blockquote>
        ))}
        <a href={'#trial/' + r.trialId} className="link">
          Read the source
        </a>
      </details>
      {!!events.length && (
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
      )}
      {(followups.length > 0 || revised) && (
        <div className="loop-retest stack">
          <h3>Check the outcome</h3>
          {!f.closed &&
            (followups.length ? (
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
            ) : (
              <p>
                Submit the draft for independent review. After approval, rebuild the task and save
                another scorecard for this criterion.
              </p>
            ))}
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
                {reportKind(selected.report)} · {selected.report.reviewer} · v{selected.q.revision}.
                Changes in grading or task content can affect this result.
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
      )}
      <div className="actions">
        {d && (
          <a className="btn small" href={'#' + path}>
            Open question · v{d.revision}
          </a>
        )}
        <a className="btn small" href={byTrial(r.trialId)}>
          Build and retest <ArrowRight />
        </a>
      </div>
      <div className="loop-form stack">
        <h3>
          {f.closed ? 'Reopen this finding' : 'Your feedback'} · {user}
        </h3>
        <label>
          What needs attention?
          <select value={cause} onChange={(e) => choose(e.target.value as FeedbackEvent['cause'])}>
            {Object.entries(causes).map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Review note
          <AutoText
            rows={3}
            maxLength={4000}
            placeholder="Explain what the evidence supports and what should change."
            value={note}
            onChange={(e) => {
              write(e.target.value)
              suggest(undefined)
            }}
          />
        </label>
        <p className="hint">
          Notes stay in your private workspace. Only an authoring request you preview and confirm
          can send this note to a model.
        </p>
        {revising && canEdit && (
          <>
            <div className="actions">
              <AIAction
                operation="compose"
                label="Ask AI for a revision"
                payload={request}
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
            This scorecard is read-only. Continue in the current question.{' '}
            {revised && 'Select a follow-up scorecard before resolving.'}
          </p>
        )}
      </div>
    </section>
  )
}

export function Feedback({ reportId }: { reportId?: string }) {
  const { data, project, ds, trials } = useApp()
  const rows = useMemo(() => findings(data, project.id, reportId), [data, project.id, reportId])
  const [trial, select] = useState('')
  const [key, focus] = useState('')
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
  const pending = ds.filter((d) => d.status === 'changes')
  const ready = ds.find((d) => d.status === 'approved')
  return (
    <>
      <PageTitle
        title="Feedback loop"
        description="Review a score with the agent’s answer and the source in view. Revise one criterion, then verify the result."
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
        {!rows.length ? (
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
              <div className="loop-grid">
                <div className="panel loop-list" aria-label="Scored criteria">
                  {shown.map((f) => (
                    <button key={f.key} aria-pressed={f === current} onClick={() => focus(f.key)}>
                      <small>
                        {f.q.question} · v{f.q.revision} · {status(f)}
                      </small>
                      <b>{f.c.text}</b>
                      <small>
                        {trials.find((t) => t.id === f.report.trialId)?.name} ·{' '}
                        {stamp(f.report.time)}
                      </small>
                    </button>
                  ))}
                </div>
                <ReviewItem key={current.key} f={current} />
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
