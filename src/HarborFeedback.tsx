import { useState } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, GitCompareArrows } from 'lucide-react'
import { ErrorBox, nav, now, stamp, uid, useApp } from './core'
import type { HarborPair } from './harbor'
import { hub } from './guided/Hub'
import { anchorLabel } from './guided/state'
import {
  criterionNotes,
  focusCriterion,
  harborPoints,
  pairedMarks,
  saveHarborNote,
  sides,
  type PairedMark,
  type Side,
} from './harborFeedbackData'
import './harborFeedback.css'
import { SolverFeedback } from './SolverFeedback'

const arms = ['control', 'skill'] as const
const percent = (score: number) => (100 * score).toFixed(1) + '%'
const detailsLink = (p: HarborPair) => '#harbor/' + encodeURIComponent(p.id)
type Draft = { note: string; side: Side }

function CriterionNote({
  pair,
  row,
  drafts,
}: {
  pair: HarborPair
  row: PairedMark
  drafts: Map<string, Draft>
}) {
  const { edit, data, project, user, toast } = useApp()
  const key = JSON.stringify([pair.id, row.control.criterionId])
  const [draft, write] = useState<Draft>(drafts.get(key) ?? { note: '', side: 'both' })
  const [error, fail] = useState('')
  const saved = criterionNotes(data.reviews, pair, row.control)
  function update(change: Partial<Draft>) {
    const next = { ...draft, ...change }
    write(next)
    drafts.set(key, next)
    fail('')
  }
  function save() {
    try {
      edit((state) =>
        saveHarborNote(state, project.id, pair, row.control.criterionId, {
          ...draft,
          id: uid(),
          time: now(),
          reviewer: user,
        }),
      )
      drafts.delete(key)
      write({ note: '', side: 'both' })
      fail('')
      toast('Feedback recorded for ' + pair.promptId + ' · v' + pair.revision)
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Could not save this note.')
    }
  }
  return (
    <section className="loop-form stack">
      <h3>
        Reviewer feedback · {pair.promptId} · v{pair.revision}
      </h3>
      {!!saved.length && (
        <div className="loop-log" data-testid="harbor-note-log">
          {saved.map((event) => (
            <div key={event.id}>
              <b>
                {event.reviewer} · {sides[event.harborArm]}
              </b>
              <small>
                {stamp(event.time)} · {event.harborCriterion}
              </small>
              <p>{event.note}</p>
            </div>
          ))}
        </div>
      )}
      <div className="hf-note">
        <label>
          Applies to
          <select
            data-testid="harbor-note-arm"
            value={draft.side}
            onChange={(e) => update({ side: e.target.value as Side })}
          >
            {(['both', ...arms] as const).map((side) => (
              <option key={side} value={side}>
                {sides[side]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Note for this criterion
          <textarea
            data-testid="harbor-note"
            rows={3}
            maxLength={16000}
            placeholder="Cite a passage or result and explain what the answer or grading missed."
            value={draft.note}
            onChange={(e) => update({ note: e.target.value })}
          />
        </label>
      </div>
      <div className="between">
        <small>
          Saved as {user} on this comparison and the question’s review history. Scores stay
          unchanged.
        </small>
        <button
          type="button"
          className="btn brandbtn"
          data-testid="harbor-save-note"
          onClick={save}
          disabled={!draft.note.trim()}
        >
          Save criterion note
        </button>
      </div>
      <ErrorBox error={error} />
    </section>
  )
}

function Inspect({
  pair,
  rows,
  drafts,
}: {
  pair: HarborPair
  rows: PairedMark[]
  drafts: Map<string, Draft>
}) {
  const { ds, data } = useApp()
  const [choice, select] = useState(() =>
    rows.every((r) => r.control.verdict === 'pass' && !r.changed)
      ? rows.find((r) => criterionNotes(data.reviews, pair, r.control).length)?.control
          .criterionId || ''
      : '',
  )
  const row = rows.find((r) => r.control.criterionId === choice) ?? focusCriterion(rows)
  const index = rows.indexOf(row)
  const different = rows.filter((r) => r.changed)
  const scores = pair.scores!
  const delta = 100 * (scores.skill.mean - scores.control.mean)
  const decision = ds.find((d) => d.id === pair.decisionId)
  const revision =
    decision?.history.find((h) => h.revision === pair.revision)?.content ??
    (decision?.revision === pair.revision ? decision : undefined)
  const current = decision?.questions.find((q) => q.id === pair.questionId)
  const question = revision?.questions.find((q) => q.id === pair.questionId)
  const evidence = question?.prompt.trim() === pair.prompt.trim() ? revision?.evidence : []
  return (
    <>
      <div className="hf-metrics" data-testid="harbor-summary">
        {arms.map((side) => (
          <div key={side}>
            <small>{sides[side]} · rubric</small>
            <b>{percent(scores[side].mean)}</b>
            <span>
              {harborPoints(scores[side])}
            </span>
          </div>
        ))}
        <div>
          <small>With skill − without</small>
          <b>
            {delta > 0 ? '+' : ''}
            {delta.toFixed(1)} pp
          </b>
          <span>
            {different.length} of {rows.length} verdicts differ
          </span>
        </div>
      </div>
      <p className="hint">
        One matched pair · TDB rubric v{scores.control.version}.{' '}
        {scores.control.mean === 1 && scores.skill.mean === 1
          ? 'Both runs reached the maximum score. This pair alone cannot distinguish a skill benefit.'
          : 'The difference is descriptive. Harbor checks R execution separately.'}
      </p>
      <details>
        <summary>Question and linked evidence</summary>
        <p>{pair.prompt}</p>
        {!evidence?.length && <p className="hint">No saved passages for this revision.</p>}
        {evidence?.map((e, i) => (
          <blockquote key={i}>{e.quote}</blockquote>
        ))}
      </details>
      <div className="hf-browser">
        <label>
          Inspect a criterion
          <select
            data-testid="harbor-criterion"
            value={row.control.criterionId}
            onChange={(e) => select(e.target.value)}
          >
            {rows.map((r, i) => {
              const n = criterionNotes(data.reviews, pair, r.control).length
              return (
                <option key={r.control.criterionId} value={r.control.criterionId}>
                  {i + 1} ·{' '}
                  {r.changed
                    ? r.control.verdict + ' → ' + r.skill.verdict
                    : 'Both ' + r.control.verdict}
                  {n ? ' · Notes (' + n + ')' : ''} · {r.control.text.slice(0, 85)}
                </option>
              )
            })}
          </select>
        </label>
        <div className="loop-pager">
          <button
            className="icon"
            aria-label="Previous Harbor criterion"
            disabled={!index}
            onClick={() => select(rows[index - 1].control.criterionId)}
          >
            <ChevronLeft />
          </button>
          <span>
            {index + 1} / {rows.length}
          </span>
          <button
            className="icon"
            aria-label="Next Harbor criterion"
            disabled={index === rows.length - 1}
            onClick={() => select(rows[index + 1].control.criterionId)}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className="loop-source">
        <small>
          {row.control.id} · {row.control.scoring ?? 'Add'} · {row.control.importance} importance
        </small>
        <b>{row.control.text}</b>
        {row.control.scoring === 'Deduct' && <small>Only a fail verdict incurs this penalty.</small>}
      </div>
      <div className="loop-ratings">
        {arms.map((side) => {
          const mark = row[side]
          const response = pair.answers?.[side]
          return (
            <article className="loop-rating" key={side}>
              <div className="between">
                <strong>{sides[side]}</strong>
                <span className={'loop-verdict ' + mark.verdict}>{mark.verdict}</span>
              </div>
              <p>{mark.rationale}</p>
              {mark.evidence && <blockquote>{mark.evidence}</blockquote>}
              {response && (
                <details>
                  <summary>Inspect submitted answer and R code</summary>
                  <pre>{JSON.stringify(response.output, null, 2)}</pre>
                  <pre>{response.code}</pre>
                </details>
              )}
            </article>
          )
        })}
      </div>
      <CriterionNote key={row.control.criterionId} pair={pair} row={row} drafts={drafts} />
      <div className="actions">
        {decision && current && (
          <a
            className="btn"
            href={
              hub(pair.trialId, 'review') +
              '&find=' +
              encodeURIComponent(anchorLabel(decision, current))
            }
          >
            Review question
          </a>
        )}
        <a className="link" href={detailsLink(pair)}>
          Open comparison and retest <ArrowRight size={15} />
        </a>
      </div>
    </>
  )
}

function Comparison({ pair, drafts }: { pair: HarborPair; drafts: Map<string, Draft> }) {
  const rows = pairedMarks(pair)
  const { ds } = useApp()
  const d = ds.find((d) => d.id === pair.decisionId)
  const pending = {
    prepared: 'Waiting for matched answers.',
    answered: 'Waiting for Harbor execution.',
    replayed: 'Replay recorded. Both submissions still need grading.',
    failed: 'This comparison failed. Inspect the run before retrying.',
    scored: 'These scorecards could not be aligned. Check the grading version and the criteria.',
  }
  return (
    <div className="stack">
      <div className="between">
        <h3>
          {pair.promptId} · v{pair.revision} · {pair.skillName}
        </h3>
        <small>
          {stamp(pair.created)} · {pair.id.slice(0, 8)}
        </small>
      </div>
      {d && d.revision !== pair.revision && (
        <p className="warning">
          Historical pair · the current question is v{d.revision}. Notes below stay on v
          {pair.revision}.
        </p>
      )}
      <details>
        <summary>Run details · {pair.model}</summary>
        <p>Judge · {pair.judge}</p>
        {pair.replay && (
          <>
            <p>
              Harbor {pair.replay.harborVersion} · {pair.replay.image}
            </p>
            <small>Image · {pair.replay.imageId}</small>
          </>
        )}
        <small>Task · {pair.taskHash}</small>
        <small>Protocol · {pair.protocolHash}</small>
        <small>Rubric · {pair.rubricHash}</small>
        <small>Skill · {pair.skillHash}</small>
      </details>
      {pair.replay && (
        <details>
          <summary>
            Harbor replay · without skill {pair.replay.control.status} · with skill{' '}
            {pair.replay.skill.status}
          </summary>
          <div className="loop-ratings">
            {arms.map((side) => {
              const replay = pair.replay![side]
              return (
                <div className="loop-rating" key={side}>
                  <b>
                    {sides[side]} · {replay.status}
                  </b>
                  <small>Execution reward · {replay.reward ?? 'Unavailable'}</small>
                  <small>Trial · {replay.trialId}</small>
                  {replay.reason && <p>{replay.reason}</p>}
                  {replay.stdout && <pre>{replay.stdout}</pre>}
                </div>
              )
            })}
          </div>
        </details>
      )}
      {pair.status === 'failed' && pair.message && <p className="warning">{pair.message}</p>}
      {rows.length ? (
        <Inspect pair={pair} rows={rows} drafts={drafts} />
      ) : (
        <div className="info">
          {pending[pair.status]}{' '}
          <a className="link" href={detailsLink(pair)}>
            Open comparison <ArrowRight size={15} />
          </a>
        </div>
      )}
    </div>
  )
}

export function HarborFeedback({ requested, expanded }: { requested?: string; expanded: boolean }) {
  const { project, trials } = useApp()
  const [drafts] = useState(() => new Map<string, Draft>())
  const pairs = [...(project.harborPairs || [])].sort(
    (a, b) => Date.parse(b.created) - Date.parse(a.created),
  )
  const pair = requested ? pairs.find((p) => p.id === requested) : pairs[0]
  if (!pair)
    return (
      <div className="info">
        No matching Harbor pair in this project.{' '}
        <a className="link" href="#feedback">
          View all feedback
        </a>
      </div>
    )
  return (
    <details
      key={pair.id}
      className="panel loop-item harbor-feedback"
      open={expanded}
      data-testid="harbor-feedback"
    >
      <summary>
        <GitCompareArrows size={17} /> Harbor comparisons · {pairs.length}
      </summary>
      <div className="stack">
        <label>
          Saved pair
          <select
            data-testid="harbor-pair"
            value={pair.id}
            onChange={(e) => nav('feedback?question=harbor-' + encodeURIComponent(e.target.value))}
          >
            {pairs.map((p) => (
              <option key={p.id} value={p.id}>
                {trials.find((t) => t.id === p.trialId)?.name ?? p.trialId} · {p.promptId} · v
                {p.revision} · {p.status} · {stamp(p.created)} · {p.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
        <SolverFeedback pair={pair} />
        {project.solverAttempts?.some((a) => a.pairId === pair.id) ? (
          <details>
            <summary>Original comparison · without and with skill</summary>
            <Comparison pair={pair} drafts={drafts} />
          </details>
        ) : <Comparison pair={pair} drafts={drafts} />}
      </div>
    </details>
  )
}
