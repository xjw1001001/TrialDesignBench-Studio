import { useState } from 'react'
import { ArrowRight, ClipboardCheck, FilePenLine, Route } from 'lucide-react'
import { PageTitle, useApp, stamp, nav, urlD } from '../core'
import { latestPaperUrl, studiesPath } from '../paper/navigation'
import { setUrl } from './studySet'
import { difficultyLabel } from '../authoring'
import { QARecord } from './BenchmarkQA'
import { phases } from './qa'
import type { Decision, Question, Trial } from '../types'
import {
  active,
  anchorLabel,
  begin,
  current,
  pathFor,
  put,
  question,
  sessionDifficulty,
  type Mode,
  type Session,
} from './state'

export const steps = (s: Session) => [
  ...(s.mode === 'review'
    ? ['First look', 'Evidence & feedback', 'Revise']
    : ['Choose focus', 'Verify evidence', 'Write']),
  'Peer review',
  'Contribute',
  'Receipt',
]
export const taskName = (s: Session) => (s.mode === 'review' ? 'Review' : 'Propose')
const studyPath = (id?: string) => '#' + (id ? latestPaperUrl(id) : studiesPath)
export const hub = (trial = '', mode?: Mode) =>
  '#workflow?trial=' + encodeURIComponent(trial) + (mode ? '&mode=' + mode : '')
export function WorkflowLinks({ trialId }: { trialId: string }) {
  const { project, papersEnabled } = useApp()
  const pending = (project.guided || []).filter(
    (s) => !s.setAside && !s.outcome && s.step < 5 && (!trialId || s.trialId === trialId),
  )
  return (
    <div className="wf-links">
      <Route size={19} />
      <b>Guided workflows</b>
      {papersEnabled && <a href={studyPath(trialId)}>
        {trialId ? 'Question set' : 'Studies'} <ArrowRight size={14} />
      </a>}
      <a href={setUrl(trialId)}>
        Generate a question set <ArrowRight size={14} />
      </a>
      <a href={hub(trialId, 'propose')}>
        Propose a question <ArrowRight size={14} />
      </a>
      <a href={hub(trialId, 'review')}>
        Review a question <ArrowRight size={14} />
      </a>
      {!!pending.length && <a href={hub(trialId)}>{pending.length} in progress</a>}
    </div>
  )
}

function Launch({ t, d, q, mode }: { t: Trial; d?: Decision; q?: Question; mode: Mode }) {
  const { project, edit, user } = useApp()
  const review = mode === 'review'
  const previous =
    d && q && review
      ? active(project, d, q) || project.guided?.find((s) => s.id === d.guidedId && s.step === 3)
      : undefined
  if (previous)
    return (
      <a className="btn soft" href={pathFor(previous)}>
        Resume · {steps(previous)[previous.step]}
      </a>
    )
  if (review && d?.status === 'review')
    return (
      <a className="btn" href={'#' + urlD(d.id, 'review')}>
        Open submitted review
      </a>
    )
  function start() {
    const entry = begin(mode, t, user, d, q)
    if (review && d?.guidedId) {
      const source = project.guided?.find(
        (s) => s.id === d.guidedId && s.questionId === q?.id && s.revision === d.revision,
      )
      if (source) entry.difficulty = sessionDifficulty(source)
    }
    edit((data) => put(data, project.id, entry))
    nav('workflow/' + entry.id)
  }
  return (
    <button
      className={'btn ' + (d ? '' : 'brandbtn')}
      data-testid={'start-' + mode}
      onClick={start}
    >
      {review ? 'Review' : d ? 'Propose from this' : 'Propose a new question'}{' '}
      <ArrowRight size={14} />
    </button>
  )
}

export function RowActions({ d, q }: { d: Decision; q: Question }) {
  const { trials } = useApp()
  const t = trials.find((t) => t.id === d.trialId)
  return t ? (
    <div className="wf-row-actions">
      <Launch t={t} d={d} q={q} mode="review" />
      <Launch t={t} d={d} q={q} mode="propose" />
    </div>
  ) : null
}

export function Hub({ trialId, mode }: { trialId: string; mode?: string }) {
  const { project, trials, ds, dialog, papersEnabled } = useApp()
  const [filter, search] = useState(
    new URLSearchParams(location.hash.split('?')[1]).get('find') || '',
  )
  const sessions = project.guided || []
  const t =
    trials.find((t) => t.id === trialId) ||
    trials.find((t) => t.id === sessions[0]?.trialId) ||
    trials.find((t) => ds.some((d) => d.trialId === t.id)) ||
    trials[0]
  const available = trials.filter(
    (x) =>
      x.id === t?.id ||
      ds.some((d) => d.trialId === x.id) ||
      sessions.some((f) => f.trialId === x.id),
  )
  const [showAll, expand] = useState(false)
  const items = ds
    .filter((d) => d.trialId === t?.id)
    .flatMap((d) => d.questions.map((q) => ({ d, q, name: anchorLabel(d, q) })))
    .filter(({ q, name }) =>
      (name + ' ' + q.prompt + ' ' + q.element).toLowerCase().includes(filter.toLowerCase().trim()),
    )
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const review = mode === 'review'
  const selected = sessions.filter((s) => !s.questionSetId && (!trialId || s.trialId === trialId))
  const sets = project.questionSets?.filter((g) => !trialId || g.trialId === trialId) ?? []
  return (
    <div className="wf stack">
      <PageTitle
        title="Guided workflows"
        description="Start with a study or a single question. Return to a saved checkpoint at any time."
      />
      {papersEnabled && <section className="wf-card between">
        <div>
          <h2>Question set</h2>
          <p>Draft or review a full set, test the questions and retest only what changed.</p>
        </div>
        <a className="btn brandbtn" data-testid="start-paper" href={studyPath(t?.id)}>
          {t ? 'Open ' + t.name : 'Open Studies'} <ArrowRight size={15} />
        </a>
      </section>}
      <section className="wf-card stack">
        <div className="between">
          <div>
            <h2>Start with a study</h2>
            <p>Ask AI for a set of evidence-linked drafts. Review each one before peer review.</p>
          </div>
          <a className="btn brandbtn" data-testid="start-set" href={setUrl(trialId)}>
            Generate a question set <ArrowRight size={15} />
          </a>
        </div>
        {sets.map((g) => {
          const rows = sessions.filter((s) => s.questionSetId === g.id)
          return (
            <a className="wf-row" key={g.id} href={setUrl(g.trialId, g.id)}>
              <b>
                {trials.find((x) => x.id === g.trialId)?.name} · {rows.length} drafts ·{' '}
                {stamp(g.created)}
              </b>
              <span>
                {rows.filter((s) => s.step < 3 && !s.setAside).length} awaiting author review ·{' '}
                {rows.filter((s) => s.step >= 4).length} approved
              </span>
              <ArrowRight size={16} />
            </a>
          )
        })}
      </section>
      {selected.length > 0 && (
        <section className="wf-card stack">
          <div className="between">
            <h2>Return to your work</h2>
            {trialId && (
              <a className="link" href="#workflow">
                All trials
              </a>
            )}
          </div>
          <div className="wf-resume">
            {selected.map((s) => {
              const stale =
                !s.receipt &&
                !current(
                  s,
                  ds.find((d) => d.id === s.decisionId),
                )
              return (
                <a key={s.id} href={pathFor(s)} className="wf-row">
                  <div>
                    <b>
                      {trials.find((t) => t.id === s.trialId)?.name} · {taskName(s)}{' '}
                      {s.sourceLabel || ''}
                      {s.difficulty && ' · ' + difficultyLabel(s.difficulty)}
                    </b>
                    <p>
                      {question(s)?.prompt || s.intent || 'New question'} · {s.owner} ·{' '}
                      {stamp(s.updated)}
                    </p>
                  </div>
                  <span>
                    {s.outcome === 'kept'
                      ? 'Kept'
                      : s.receipt?.mode === 'downloaded'
                        ? 'HF pending'
                        : s.receipt
                          ? 'Receipt'
                          : stale
                            ? 'Source changed'
                            : (s.paused ? 'Paused · ' : '') +
                              (s.step + 1) +
                              '/6 · ' +
                              steps(s)[s.step] +
                              (s.qa && s.step === 1 ? ' · ' + phases[s.qa.stage] : '')}
                  </span>
                  <ArrowRight size={16} />
                </a>
              )
            })}
          </div>
        </section>
      )}
      {!t ? (
        <button className="btn" onClick={() => dialog('trial')}>
          Add your first trial
        </button>
      ) : (
        <>
          <div className="wf-card stack">
            <div className="between">
              <h2>Start with a trial</h2>
              {available.length < trials.length && (
                <button className="link" onClick={() => expand(!showAll)}>
                  {showAll ? 'Show active trials' : 'Show all ' + trials.length + ' trials'}
                </button>
              )}
            </div>
            <select
              aria-label="Trial"
              data-testid="wf-trial"
              value={t.id}
              onChange={(e) => {
                search('')
                location.hash = hub(e.target.value, review ? 'review' : 'propose')
              }}
            >
              {(showAll ? trials : available).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} · {x.doi || x.title}
                </option>
              ))}
            </select>
            <div className="wf-cols">
              <a href={hub(t.id, 'propose')} aria-current={!review} className="wf-option">
                <FilePenLine />
                <b>Propose question</b>
                <p>Find an untested branch, check the protocol and write one new question.</p>
              </a>
              <a href={hub(t.id, 'review')} aria-current={review} className="wf-option">
                <ClipboardCheck />
                <b>Review question</b>
                <p>Check an existing rubric, leave feedback and revise when needed.</p>
              </a>
            </div>
          </div>
          <section className="wf-card stack">
            <div className="between">
              <h2>
                {review ? 'Choose a question to review' : 'Start from a related question'} ·{' '}
                {items.length}
              </h2>
              {!review && <Launch t={t} mode="propose" />}
            </div>
            <input
              type="search"
              placeholder="Filter by question ID, prompt or design element"
              aria-label="Filter questions"
              value={filter}
              onChange={(e) => search(e.target.value)}
            />
            {!items.length && (
              <p>
                {filter
                  ? 'Clear the filter to see other questions.'
                  : 'No questions yet. Choose Propose question to create one.'}
              </p>
            )}
            {items.map(({ d, q, name }) => (
              <div className="wf-row" key={d.id + q.id} data-testid="wf-question">
                <div>
                  <b>
                    {name} · {q.element}
                  </b>
                  <small>
                    {d.intake ? 'Imported' : 'Local'} · v{d.revision} · {d.status}
                  </small>
                  <p>{q.prompt || 'Empty draft'}</p>
                </div>
                <Launch t={t} d={d} q={q} mode={review ? 'review' : 'propose'} />
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  )
}

export function PreRunFeedback() {
  const { ds, data, project } = useApp()
  const items = data.reviews.filter(
    (r) => r.guidedId && r.note && ds.some((d) => d.id === r.decisionId),
  )
  if (!items.length) return null
  return (
    <details className="wf-card" open>
      <summary>Question feedback · {items.length} · independent of model scores</summary>
      {items.map((r) => {
        const s = project.guided?.find((s) => s.id === r.guidedId)
        const d = ds.find((d) => d.id === r.decisionId)!
        const q =
          d.history
            .find((h) => h.revision === r.revision)
            ?.content.questions.find((q) => q.id === r.questionId) || s?.anchor
        const report = data.calibrations?.find(
          (c) =>
            c.projectId === project.id &&
            c.mode !== 'simulation' &&
            c.links.some(
              (v) =>
                v.decisionId === r.decisionId &&
                v.questionId === r.questionId &&
                v.revision === r.revision &&
                (!r.criterionId || v.criteria.some((k) => k.criterionId === r.criterionId)),
            ),
        )
        return (
          <div className="wf-row" key={r.id}>
            <div>
              <b>
                {d.intake?.promptId || q?.label || d.title} · v{r.revision} · {r.target}
              </b>
              <small>
                {r.reviewer} · {stamp(r.time)} · {r.action}
              </small>
              <p>{r.note}</p>
              {s?.qa && items.find((other) => other.guidedId === s.id) === r && (
                <QARecord s={s} compact />
              )}
              {r.criterionId && (
                <small>{q?.criteria.find((c) => c.id === r.criterionId)?.text}</small>
              )}
            </div>
            {report && (
              <a
                className="link"
                href={'#feedback/' + report.id + '?question=' + encodeURIComponent(r.questionId!)}
              >
                Matching scorecard
              </a>
            )}
            {s && (
              <a className="link" href={pathFor(s)}>
                Open review
              </a>
            )}
          </div>
        )
      })}
    </details>
  )
}
