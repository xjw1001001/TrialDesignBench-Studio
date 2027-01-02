import { useState } from 'react'
import { ArrowRight, RefreshCw } from 'lucide-react'
import { ErrorBox, nav, now, stamp, uid, useApp } from './core'
import { hub } from './guided/Hub'
import { anchorLabel } from './guided/state'
import type { HarborPair } from './harbor'
import { harborPoints, harborVersion, pairedResult, sides } from './harborFeedbackData'
import { scoringVersion } from './scoringVersion'
import type { SolverAttempt } from './solverTypes'
import {
  matchesSolver,
  saveSolverNote,
  solverModelComparison,
  solverNotes,
  solverRows,
  solverSources,
  type SolverRow,
} from './solverFeedbackData'
import './solverFeedback.css'

const arms = ['control', 'skill', 'solver'] as const
const labels = { ...sides, solver: 'API-only solver' }
const percent = (mean: number) => (100 * mean).toFixed(1) + '%'
const tokens = (count: number | null) => count?.toLocaleString() ?? 'unknown'
function difference(newMean: number, historical: number) {
  const pp = 100 * (newMean - historical)
  return (pp > 0 ? '+' : '') + pp.toFixed(1) + ' pp'
}

type ReviewProps = {
  pair: HarborPair
  attempt: SolverAttempt
  rows: SolverRow[]
  drafts: Map<string, string>
}

function Grades({ pair, attempt, rows, drafts }: ReviewProps) {
  const { data, project, user, edit, toast } = useApp()
  const [error, fail] = useState('')
  const notes = (row: SolverRow) => solverNotes(data.reviews, pair, attempt, row.solver)
  const [choice, select] = useState(
    () =>
      (
        rows.find((r) => notes(r).length) ??
        rows.find((r) => r.changed) ??
        rows.find((r) => r.solver.verdict !== 'pass') ??
        rows[0]
      ).solver.criterionId,
  )
  const row = rows.find((r) => r.solver.criterionId === choice) ?? rows[0]
  const current = row.solver
  const key = (id: string) => JSON.stringify([attempt.id, id])
  const [note, write] = useState(drafts.get(key(choice)) ?? '')
  const saved = notes(row)
  const scores = { ...pair.scores!, solver: attempt.score! }
  const replays = { ...pair.replay!, solver: attempt.replay! }
  const comparison = solverModelComparison(pair, attempt)
  const modelSummary = {
    matched: 'Same recorded model · ' + comparison.arms.solver.models[0],
    mixed: 'Different requested or returned model IDs',
    'labels-differ': 'Model labels differ · Harbor receipts incomplete',
    unknown: 'Model match unknown · Incomplete call records',
  }
  const disagree = rows.filter((r) => r.changed).length
  const sources = solverSources(data, pair, attempt)
  const decision = data.decisions.find((d) => d.id === pair.decisionId)
  const question = decision?.questions.find((q) => q.id === pair.questionId)
  function save() {
    try {
      const fields = { id: uid(), time: now(), reviewer: user, note }
      edit((state) => saveSolverNote(state, project.id, pair, attempt, current.criterionId, fields))
      drafts.delete(key(current.criterionId))
      write('')
      fail('')
      toast('Solver feedback saved for ' + current.id + ' · v' + pair.revision)
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Could not save the note.')
    }
  }
  return (
    <>
      <div
        className={'sf-model ' + comparison.status}
        data-testid="solver-feedback-model"
        data-status={comparison.status}
      >
        <strong>{modelSummary[comparison.status]}</strong>
        <small>
          A match requires consistent requested and returned IDs on both Harbor receipts and all six
          API-only calls. Studio cannot independently verify model identity.
        </small>
      </div>
      <div data-testid="solver-feedback-summary" className="sf-grid">
        {arms.map((arm) => {
          const grade = scores[arm]
          const replay = replays[arm]
          const usage = comparison.arms[arm]
          return (
            <div key={arm} className="sf-grade">
              <strong>{labels[arm]}</strong>
              <div>
                <b>{percent(grade.mean)}</b> {harborPoints(grade)}
              </div>
              <small>
                R replay · {replay.status} · reward {replay.reward}
              </small>
              {arm !== 'solver' && !usage.calls ? (
                <>
                  <small>Harbor label · {pair.model || 'Unknown'}</small>
                  <small>Calls and tokens unknown</small>
                </>
              ) : (
                <>
                  <small>Returned · {usage.models.join(', ') || 'Unknown'}</small>
                  {(usage.models.length !== 1 || usage.models[0] !== usage.requested) && (
                    <small>Requested · {usage.requested || 'Unknown'}</small>
                  )}
                  <small>
                    {usage.calls === 1 ? '1 call' : (usage.calls ?? 'Unknown') + ' calls'} ·{' '}
                    {tokens(usage.inputTokens)} input / {tokens(usage.outputTokens)} output tokens
                  </small>
                </>
              )}
            </div>
          )
        })}
      </div>
      <div className="sf-delta">
        <b>API-only score difference</b>
        <span>{difference(scores.solver.mean, scores.control.mean)} vs without skill</span>
        <span>{difference(scores.solver.mean, scores.skill.mean)} vs with skill</span>
      </div>
      <small>
        All three use the same question, protocol and rubric. Even with the same model, call budgets,
        context and judging can affect scores. R replay checks repeatability only.
      </small>
      {attempt.replay?.status === 'failed' && (
        <div className="warning">
          R replay failed. The rubric grade covers the submitted answer and code.{' '}
          {attempt.replay.reason}
        </div>
      )}
      <details data-testid="solver-feedback-source">
        <summary>
          Question and protocol evidence
          {!!sources.length &&
            ' · ' +
              sources.filter((s) => s.selected).length +
              ' of ' +
              sources.length +
              ' passages on selected pages'}
        </summary>
        <p>{pair.prompt}</p>
        <p>
          Workflow v{attempt.trace.version} · {comparison.arms.solver.calls ?? 'Unknown'} calls ·
          Selected pages{' '}
          {attempt.trace.sourcePages.join(', ')}
        </p>
        <small>
          Requests can contain part of a page. Page selection alone cannot confirm that the full
          passage reached the model.
        </small>
        {sources.map((s, i) => (
          <blockquote key={i}>
            <small>
              Protocol page {s.page} · {s.selected ? 'Selected page' : 'Outside the selection'}
            </small>
            {s.quote}
          </blockquote>
        ))}
        {decision && question && (
          <a
            className="link"
            href={
              hub(pair.trialId, 'review') +
              '&find=' +
              encodeURIComponent(anchorLabel(decision, question))
            }
          >
            Review question · v{decision.revision} <ArrowRight />
          </a>
        )}
      </details>
      <details>
        <summary>API-only answer, R code and Harbor replay</summary>
        <small>
          Harbor {attempt.replay?.harborVersion} · {attempt.replay?.image} · trial{' '}
          {attempt.replay?.trialId}
        </small>
        <pre>{attempt.replay?.stdout || 'No R output was recorded.'}</pre>
        <pre>{JSON.stringify(attempt.answer.output, null, 2)}</pre>
        <pre>{attempt.answer.code}</pre>
      </details>
      <label>
        Compare verdicts · {disagree} of {rows.length} criteria differ
        <select
          data-testid="solver-feedback-criterion"
          value={current.criterionId}
          onChange={(e) => {
            select(e.target.value)
            write(drafts.get(key(e.target.value)) ?? '')
            fail('')
          }}
        >
          {rows.map((r, i) => {
            const count = notes(r).length
            return (
              <option key={r.solver.id} value={r.solver.criterionId}>
                {i + 1} · {r.changed ? 'Differs' : 'All ' + r.solver.verdict}
                {count ? ' · Notes (' + count + ')' : ''} · {r.solver.text.slice(0, 85)}
              </option>
            )
          })}
        </select>
      </label>
      <div className="loop-source">
        <small>
          {current.id} · {current.scoring ?? 'Add'} · {current.importance} importance
        </small>
        <b>{current.text}</b>
      </div>
      <div className="sf-grid">
        {arms.map((arm) => {
          const mark = row[arm]
          return (
            <article key={arm} className="loop-rating">
              <div className="between">
                <strong>{labels[arm]}</strong>
                <span className={'loop-verdict ' + mark.verdict}>{mark.verdict}</span>
              </div>
              <p>{mark.rationale}</p>
              {mark.evidence && <blockquote>{mark.evidence}</blockquote>}
              {replays[arm]?.stdout && (
                <details>
                  <summary>Check R output</summary>
                  <pre>{replays[arm].stdout}</pre>
                </details>
              )}
            </article>
          )
        })}
      </div>
      {!!saved.length && (
        <div data-testid="solver-feedback-log" className="loop-log">
          {saved.map((r) => (
            <div key={r.id}>
              <b>{r.reviewer} · API-only solver</b>
              <small>
                {stamp(r.time)} · {current.id} · v{pair.revision}
              </small>
              <p>{r.note}</p>
            </div>
          ))}
        </div>
      )}
      <label>
        Feedback on the API-only solver · {current.id}
        <textarea
          rows={2}
          maxLength={16000}
          data-testid="solver-feedback-note"
          value={note}
          placeholder="Cite the protocol, calculation or judgment you would revisit."
          onChange={(e) => {
            const value = e.target.value
            drafts.set(key(current.criterionId), value)
            write(value)
            fail('')
          }}
        />
      </label>
      <div className="between">
        <small>
          Saved as {user} on this attempt and v{pair.revision}. Original scores stay unchanged.
        </small>
        <button
          type="button"
          className="btn brandbtn"
          data-testid="solver-feedback-save"
          disabled={!note.trim()}
          onClick={save}
        >
          Save solver note
        </button>
      </div>
      <ErrorBox error={error} />
    </>
  )
}

export function SolverFeedback({ pair }: { pair: HarborPair }) {
  const { project } = useApp()
  const [drafts] = useState(() => new Map<string, string>())
  if (!pairedResult(pair)) return null
  const path = '#solver/' + encodeURIComponent(pair.id)
  const attempts = (project.solverAttempts ?? [])
    .filter((a) => matchesSolver(pair, a))
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
  const requested = new URLSearchParams(location.hash.split('?')[1]).get('attempt')
  const attempt = requested ? attempts.find((a) => a.id === requested) : attempts[0]
  const rows = attempt ? solverRows(pair, attempt) : []
  return (
    <section className="solver-feedback stack" data-testid="solver-feedback">
      <div className="between">
        <div>
          <h3>
            API-only solver · {pair.promptId} · v{pair.revision}
          </h3>
          <small>
            {attempt
              ? stamp(attempt.created) + ' · ' + attempt.id.slice(0, 8) + ' · ' + attempt.status
              : 'Compare six fixed API calls with the two saved Harbor runs.'}
          </small>
        </div>
        <div className="actions">
          {attempt && (
            <a
              className="btn small"
              data-testid="solver-feedback-open"
              href={path + '/' + encodeURIComponent(attempt.id)}
            >
              {attempt.status === 'running' || attempt.status === 'replayed' ? 'Resume' : 'Open'}{' '}
              attempt <ArrowRight />
            </a>
          )}
          {harborVersion(pair) === scoringVersion() && (
            <a className="btn small soft" data-testid="solver-feedback-new" href={path}>
              {attempt ? (
                <>
                  <RefreshCw />
                  Retest
                </>
              ) : (
                <>
                  Run API-only solver <ArrowRight />
                </>
              )}
            </a>
          )}
        </div>
      </div>
      {requested && !attempt && (
        <div className="warning">No matching solver attempt for this frozen comparison.</div>
      )}
      {(attempts.length > 1 || (!attempt && attempts.length > 0)) && (
        <label>
          Saved solver attempt
          <select
            data-testid="solver-feedback-attempt"
            value={attempt?.id ?? ''}
            onChange={(e) =>
              nav(
                'feedback?question=harbor-' +
                  encodeURIComponent(pair.id) +
                  '&attempt=' +
                  encodeURIComponent(e.target.value),
              )
            }
          >
            {!attempt && (
              <option value="" disabled>
                Choose an attempt
              </option>
            )}
            {attempts.map((a) => (
              <option value={a.id} key={a.id}>
                {stamp(a.created)} · {a.trace.model} · {a.status} · {a.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
      )}
      {attempt &&
        (rows.length ? (
          <Grades key={attempt.id} pair={pair} attempt={attempt} rows={rows} drafts={drafts} />
        ) : (
          <div
            className={
              attempt.status === 'failed' || attempt.status === 'scored' ? 'warning' : 'info'
            }
          >
            {attempt.status === 'failed'
              ? attempt.message ||
                'Evaluation stopped before a grade could be saved. Check the attempt before retrying.'
              : attempt.status === 'running'
                ? 'Harbor is checking the R submission. Reopen the attempt for progress.'
                : attempt.status === 'replayed'
                  ? 'R replay ' +
                    attempt.replay?.status +
                    '. Resume the attempt to complete blind grading.'
                  : 'The grade does not match this rubric or replay. Open the attempt to inspect the original result.'}
          </div>
        ))}
    </section>
  )
}
