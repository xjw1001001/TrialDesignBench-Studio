import { useEffect, useMemo, useRef, useState } from 'react'
import { AIAction } from '../ai'
import { readGrade } from '../critic'
import { scoringVersion } from '../scoringVersion'
import { guidedCriteria, netPoints, uncertain, validCriteria } from './diagnostics'
import { criticChecks } from '../criticChecks'
import { ErrorBox, stamp, useApp } from '../core'
import type { Props } from './Assist'
import {
  draftAnswer,
  draftJudge,
  matchesDraft,
  publicDraft,
  sameRubric,
  type DraftGrade,
  type DraftRun,
} from './draftRun'
import { reviewVersion } from './panel'
import { protocolTrial } from './protocol'
import { question } from './state'
import { scoreMarks } from './StressState'
import { screenResult } from './screening'
import { ScreenPanel } from './ScreenPanel'

export function GradeDetails({ grade }: { grade: DraftGrade }) {
  const { score } = grade
  const unclear = grade.marks.some(uncertain)
  return (
    <div className="stack qa-grade" data-testid="draft-grade">
      <div className="between">
        <b>
          {score
            ? score.score === null
              ? 'Unscored'
              : netPoints(score) + ' / ' + score.possible + ' points'
            : 'TDB score pending'}
        </b>
        <small>
          v{grade.revision} · {grade.receipt.model} {score && ' · TDB ' + score.version}
        </small>
      </div>
      {score?.version === '2' && (
        <small>Add credit {score.earned} · Raw penalty {score.penalty} · Net points floor at zero</small>
      )}
      {score?.conclusion && (
        <p
          className={score.conclusion.status === 'pass' ? 'info' : 'warning'}
          data-testid="key-score"
        >
          Key conclusions · {score.conclusion.status} · {score.conclusion.passed}/
          {score.conclusion.total} correct.
          {score.conclusion.failed.length > 0 &&
            ' Missed ' + score.conclusion.failed.join(', ') + '.'}
          {score.conclusion.unclear.length > 0 &&
            ' Unresolved ' + score.conclusion.unclear.join(', ') + '.'}
        </p>
      )}
      {unclear && <p className="warning">Unclear marks and errors need manual review.</p>}
      {grade.marks.map((m, i) => (
        <div className="wf-criterion" key={m.id}>
          <strong data-verdict={m.verdict}>
            {i + 1} · {grade.criteria[i].scoring} · {m.verdict} · {grade.criteria[i].importance}
          </strong>
          <p>{grade.criteria[i].text}</p>
          <small>{m.rationale}</small>
        </div>
      ))}
    </div>
  )
}

export function RunHistory({ runs }: { runs?: DraftRun[] }) {
  if (!runs?.length) return null
  return (
    <details className="qa-runs">
      <summary>Draft trials · {runs.length} answers</summary>
      {runs.map((r) => (
        <details className="wf-criterion" key={r.receipt.id}>
          <summary>
            v{r.revision} · {r.receipt.model} · {stamp(r.receipt.time)} · {r.grades.length} grades
          </summary>
          <p>
            <b>{r.prompt}</b>
          </p>
          <p>{r.answer}</p>
          {r.code && <pre className="answer-copy">{r.code}</pre>}
          <small>
            Protocol {r.protocol.slice(0, 12)} · Answer {r.receipt.requestHash.slice(0, 12)}
          </small>
          {r.grades.map((g) => (
            <GradeDetails key={g.receipt.id} grade={g} />
          ))}
        </details>
      ))}
    </details>
  )
}
export function TryDraft({ s, trial, update }: Props) {
  const { ds } = useApp()
  const doc = trial.workflowProtocol
  const q = question(s)
  const rev = reviewVersion(s)
  const runs = s.draftRuns || []
  const hard = s.mode === 'propose' && s.difficulty === 'hard'
  const [showScreen, toggleScreen] = useState(!!s.screens?.length)
  const screen = hard && doc && showScreen ? screenResult(s, q, doc.hash) : undefined
  const target = screen?.next
  // A practice attempt can be inserted between two screen calls. Never replace or grade
  // the first row indiscriminately when resuming either mode.
  const run = target?.run || runs.find((r) => r.screenId === screen?.lock.id)
  const current = !!run && matchesDraft(run, q, doc?.hash)
  const grade = current && run.grades[0] && sameRubric(run.grades[0], q) ? run.grades[0] : undefined
  const [error, bad] = useState('')
  const [requested, requestScore] = useState<string>()
  const payload = useMemo(() => (doc ? publicDraft(doc, q.prompt) : undefined), [doc, q.prompt])
  const v2 = scoringVersion() === '2'
  const criteria = guidedCriteria(q)
  const risk = criticChecks(q, s.draft, protocolTrial(trial), ds).some(
    (f) => f.category === 'leakage',
  )
  const why = risk
    ? 'Check the possible answer leak in the public question.'
    : !payload || !doc
      ? 'Pin a protocol first.'
      : !q.prompt.trim()
        ? 'Write the public question first.'
        : payload.instruction.length > 600000
          ? 'The pinned text exceeds the 600,000 character preview limit. No pages were dropped.'
          : ''
  const gradeWhy =
    why ||
    (!validCriteria(q)
      ? 'Complete 1–80 criteria with at least one Add row to grade this answer.'
      : '')
  const judge = current ? draftJudge(run, q, doc?.hash) : undefined
  function save(next: DraftRun) {
    update({
      draftRuns: runs.map((r) => (r.receipt.id === next.receipt.id ? next : r)),
      checked: false,
    })
  }
  // Only a new judge response or an explicit retry can request local arithmetic.
  // The request is bound to this receipt and never restored from saved marks.
  const latest = useRef(save)
  latest.current = save
  useEffect(() => {
    if (!requested) return
    if (!run || !grade || grade.score || grade.receipt.id !== requested ||
        screen?.status === 'incompatible') {
      requestScore(undefined)
      return
    }
    bad('')
    let active = true
    scoreMarks(q, grade.marks, screen?.keys)
      .then((score) => {
        if (active)
          latest.current({ ...run, grades: [{ ...grade, score }, ...run.grades.slice(1)] })
      })
      .catch((e) => {
        if (active) bad(e.message)
      })
      .finally(() => {
        if (active) requestScore(undefined)
      })
    return () => {
      active = false
    }
  }, [grade, run, requested, screen?.lock.id, screen?.status])
  return (
    <section className="wf-assist stack qa-try" data-testid="try-draft">
      <div className="between">
        <h3>Try this draft</h3>
        <span className="qa-badge">v{rev} · Private</span>
      </div>
      <p>
        Preview a blind model answer from the pinned protocol and question. Then inspect the judge’s
        marks and TDB points while you edit.
      </p>
      {hard && (
        <div className="actions">
          <button
            className="link"
            type="button"
            data-testid="screen-toggle"
            aria-expanded={showScreen}
            onClick={() => toggleScreen(!showScreen)}
          >
            {showScreen ? 'Back to practice' : 'Strong-model screen · Optional'}
          </button>
        </div>
      )}
      {hard && showScreen && <ScreenPanel s={s} trial={trial} update={update} />}
      {hard && showScreen && !screen && (
        <small>Practice answers stay separate. Lock a plan to start screening.</small>
      )}
      {run && !current && (
        <p className="warning">
          Question or protocol changed. Generate a fresh answer. Previous trials are saved below.
        </p>
      )}
      {current && run.grades.length > 0 && !grade && (
        <p className="warning">Rubric changed. Regrade the same answer to see the effect.</p>
      )}
      <div className="actions">
        <AIAction
          operation="answer"
          label="Preview model answer"
          expectedModel={target?.model}
          disabled={!!why || (!!screen && (!target || !!target.run || screen.resolved))}
          reason={why}
          payload={payload || {}}
          onResult={(result) => {
            try {
              const next = draftAnswer(result, doc!.hash, q.prompt, rev)
              if (target) {
                if (
                  next.receipt.model !== target.model ||
                  next.receipt.requestedModel !== target.model
                )
                  throw Error(
                    'The solver changed models. This answer cannot count toward the screen.',
                  )
                next.screenId = screen!.lock.id
              }
              update({ draftRuns: [next, ...runs], checked: false })
              bad('')
            } catch (e) {
              bad((e as Error).message)
            }
          }}
        />
      </div>
      <small>
        {why ||
          doc!.sections.length +
            ' protocol pages · Answer model sees only the public text and prompt.'}
      </small>
      {current && judge && (
        <>
          <b>Model answer · {run.receipt.model}</b>
          <p className="qa-answer">{run.answer}</p>
          {run.code && (
            <details>
              <summary>Code · never executed here</summary>
              <pre className="answer-copy">{run.code}</pre>
            </details>
          )}
          <div className="actions">
            <AIAction
              operation="judge"
              label="Preview grading"
              disabled={
                !!gradeWhy || (!!screen && (target?.run !== run || !!grade || screen.resolved))
              }
              reason={gradeWhy}
              payload={judge}
              onResult={(result) => {
                try {
                  const graded = readGrade(result, judge)
                  const entry: DraftGrade = {
                    ...graded, criteria, revision: rev, ...(v2 && { scoringVersion: '2' }),
                  }
                  save({ ...run, grades: [entry, ...run.grades] })
                  requestScore(graded.receipt.id)
                  bad('')
                } catch (e) {
                  bad((e as Error).message)
                }
              }}
            />
          </div>
          <small>
            {gradeWhy ||
              (v2 ? 'The judge sees all Add and Deduct rows. Private keys and references stay hidden.'
                : 'Judge receives the prompt, response and Add criteria. Reference answer and review notes stay private.')}
          </small>
          {grade && <GradeDetails grade={grade} />}
          {grade && !grade.score && screen?.status !== 'incompatible' && (
            <button className="btn" type="button" disabled={!!requested}
              onClick={() => requestScore(grade.receipt.id)}>
              {requested ? 'Scoring…' : 'Retry TDB scoring'}
            </button>
          )}
        </>
      )}
      <ErrorBox error={error} />
      <small>
        Draft diagnostic only · {v2 ? 'Scoring v2 subtracts failed Deduct rows from Add credit.'
          : 'Scoring v1 counts Add rows only.'} R execution and release checks are excluded.
      </small>
      <RunHistory runs={runs} />
    </section>
  )
}
