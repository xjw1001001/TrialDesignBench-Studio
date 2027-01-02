import { useState } from 'react'
import { CheckCircle2, Download, Loader2 } from 'lucide-react'
import { AIAction, type Receipt } from './ai'
import { useApp, uid, now, stamp, ErrorBox, download, Modal, ActionRow } from './core'
import type { Compiled, Mapping, Report } from './calibration'
import { scoreCompiled } from './calibration'
import { priorRating } from './scoreCompatibility'
import {
  answerPayload,
  canResumeGrade,
  judgePayload,
  matches,
  writeAttempt,
  writeGrade,
  gradeVotes,
  answerRecord,
  type Attempt,
  type Grade,
  type Mark,
} from './aiRuns'
import type { Trial } from './types'

export function TraceLine({ receipt: r }: { receipt: Receipt }) {
  return (
    <p className="hint">
      {r.model}{r.billing==='chatgpt'?' · ChatGPT plan':''} · {stamp(r.time)} · {r.inputTokens ?? '—'} in / {r.outputTokens ?? '—'} out
    </p>
  )
}

function Answers({ a }: { a: Attempt }) {
  return (
    <div className="ai-trace">
      <div className="between">
        <b>Candidate response</b>
        <button
          type="button"
          className="link"
          onClick={() => download('answers-' + a.id.slice(0, 8) + '.json', a)}
        >
          <Download size={14} />
          Answers
        </button>
      </div>
      <TraceLine receipt={a.receipt} />
      {a.items.map((x) => (
        <details className="sample" key={x.id}>
          <summary>
            {x.id} · {x.prompt.slice(0, 80)}
            {x.prompt.length > 80 ? '…' : ''}
          </summary>
          <p className="hint">{x.prompt}</p>
          <p>{x.answer}</p>
          {x.code && (
            <>
              <p className="hint">Generated R · Text only · Not executed</p>
              <pre className="answer-copy">{x.code}</pre>
            </>
          )}
        </details>
      ))}
    </div>
  )
}

export function RunHistory({ trial }: { trial: Trial }) {
  const { project, data } = useApp(),
    [current, open] = useState<Attempt>()
  const all = (data.aiAttempts || []).filter((a) => a.trialId === trial.id && a.projectId === project.id)
  const gradingCount = (id: string) => {
    const count = (data.aiGrades || []).filter((g) => g.attemptId === id).length
    return count + (count === 1 ? ' grading pass' : ' grading passes')
  }
  if (!all.length) return null
  return (
    <section className="panel block score-history">
      <h2>Saved model responses · {trial.name}</h2>
      <p className="hint">Rebuild the same public instruction to grade or regrade a saved answer.</p>
      {all.map((a) => (
        <ActionRow
          key={a.id}
          title={
            a.receipt.model + ' · ' + a.items.length + ' answer' + (a.items.length === 1 ? '' : 's')
          }
          sub={
            stamp(a.receipt.time) + ' · ' + a.instructionHash.slice(0, 10) + ' · ' + gradingCount(a.id)
          }
          onClick={() => open(a)}
        />
      ))}
      {current && (
        <Modal wide title="Saved answers" close={() => open(undefined)}>
          <Answers a={current} />
        </Modal>
      )}
    </section>
  )
}

export function ModelRun({
  trial,
  task,
  links,
  view,
  rate,
}: {
  trial: Trial
  task: Compiled
  links: Mapping
  view: (r: Report) => void
  rate?: (a: Attempt) => void
}) {
  const { project, data, edit } = useApp()
  const [id, pick] = useState(''),
    [busy, wait] = useState(false),
    [error, bad] = useState('')
  const candidates = (data.aiAttempts || []).filter(
    (a) => a.trialId === trial.id && a.projectId === project.id && matches(a, task, links),
  )
  const a = candidates.find((x) => x.id === id) || candidates[0]
  const history = (data.aiGrades || []).filter(
    (g) => a && canResumeGrade(g, a, task, links),
  )
  const newAttempt = (answers: { id: string; answer: string; code: string }[], receipt: Receipt) => {
    const attempt: Attempt = {
      id: uid(),
      trialId: trial.id,
      projectId: project.id,
      taskId: task.taskId,
      receipt,
      instructionHash: task.instructionHash,
      rubricHash: task.rubricHash,
      items: links.map((q, i) => ({
        id: q.question,
        prompt: q.prompt,
        answer: answers[i].answer,
        code: answers[i].code,
      })),
    }
    edit((s) => writeAttempt(s, attempt))
    pick(attempt.id)
    bad('')
  }
  async function score(g: Grade, attempt: Attempt) {
    if (busy) return
    bad('')
    wait(true)
    try {
      const verdicts = gradeVotes(g)
      const scores = await scoreCompiled(task, verdicts)
      const r: Report = {
        id: uid(),
        mode: 'ai',
        time: now(),
        reviewer: g.receipt.model,
        trialId: g.trialId,
        projectId: g.projectId,
        taskId: task.taskId,
        gradeId: g.id,
        instructionHash: g.instructionHash,
        rubricHash: g.rubricHash,
        links: g.links,
        scores,
        verdicts,
        answers: answerRecord(attempt),
      }
      edit((s) =>
        s.calibrations?.some((x) => x.gradeId === g.id)
          ? s
          : { ...s, calibrations: [r, ...(s.calibrations || [])] },
      )
      view(r)
    } catch (e) {
      bad('Verdicts saved. Retry local scoring without another model call. ' + (e as Error).message)
    } finally {
      wait(false)
    }
  }
  function record(marks: Mark[], receipt: Receipt) {
    const g: Grade = {
      id: uid(),
      attemptId: a.id,
      projectId: project.id,
      trialId: trial.id,
      instructionHash: task.instructionHash,
      rubricHash: task.rubricHash,
      receipt,
      marks,
      links,
    }
    edit((s) => writeGrade(s, g))
    void score(g, a)
  }
  const over = links.length > 20 || task.criteria.length > 80 || task.instruction.length > 600000
  return (
    <div className="stack ai-trace">
      <div>
        <h3>1. Answer the public task</h3>
        <p>
          Generate a new response or choose an earlier one with the same instruction hash. Grading is a
          separate request.
        </p>
      </div>
      {over && (
        <p className="warning">
          Select at most 20 questions and 80 criteria. The public instruction may contain up to 600,000
          characters. The model’s own context limit also applies.
        </p>
      )}
      <div className="actions">
        <AIAction
          operation="answer"
          label={a ? 'Generate another answer set' : 'Generate answers'}
          payload={answerPayload(task, links)}
          disabled={busy || over}
          onResult={({ value, receipt }) => newAttempt(value.answers, receipt)}
        />
      </div>
      {a ? (
        <>
          <label>
            Saved response
            <select
              value={a.id}
              onChange={(e) => {
                pick(e.target.value)
                bad('')
              }}
              disabled={busy}
            >
              {candidates.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.receipt.model} · {stamp(x.receipt.time)} · {x.id.slice(0, 7)}
                </option>
              ))}
            </select>
          </label>
          {a.rubricHash !== task.rubricHash && (
            <div className="warning">
              The private rubric changed. The public instruction is identical, so this answer can be
              graded again without new inference.
            </div>
          )}
          <Answers a={a} />
          {rate && (
            <button className="link" type="button" onClick={() => rate(a)}>
              Rate this response manually
            </button>
          )}
          <div>
            <h3>2. Grade the saved answers</h3>
            <p>
              This call sends private criteria to the judge. Each criterion gets a verdict and rationale.
              Studio then calculates the score locally.
            </p>
            {task.criteria.some(c => c.scoring === 'Deduct') && (
              <p>For Deduct criteria, Fail means the error is present and incurs a penalty.</p>
            )}
          </div>
          <div className="actions">
            <AIAction
              operation="judge"
              label={history.length ? 'Regrade answers' : 'Grade answers'}
              payload={judgePayload(a, task, links)}
              disabled={busy || over}
              onResult={({ value, receipt }) => record(value.verdicts, receipt)}
            />
          </div>
          {busy && (
            <div className="info">
              <Loader2 size={15} className="spin" /> Calculating the score locally…
            </div>
          )}
          <ErrorBox error={error} />
          {history.map((g) => {
            const r = data.calibrations?.find((x) => x.gradeId === g.id)
            return (
              <div className="ai-connection" key={g.id}>
                <div>
                  <b>
                    <CheckCircle2 size={15} />
                    {r ? (r.scores.mean * 100).toFixed(1) + '% rubric mean' : 'Verdicts saved'}
                  </b>
                  <TraceLine receipt={g.receipt} />
                </div>
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  onClick={() => (r ? view(r) : score(g, a))}
                >
                  {r ? 'View scorecard' : 'Retry local scoring'}
                </button>
              </div>
            )
          })}
        </>
      ) : (
        <p className="hint">
          2. After answers are saved, choose a judge and review the grading request. No generated code
          runs on this computer.
        </p>
      )}
    </div>
  )
}

export function aiTrace(r: Report, data: ReturnType<typeof useApp>['data']) {
  const grade = data.aiGrades?.find((g) => g.id === r.gradeId)
  const attempt = data.aiAttempts?.find((a) => a.id === (grade?.attemptId || r.attemptId))
  const prior = grade && attempt ? priorRating(r, data, attempt, grade) : undefined
  return { grade, attempt, prior }
}
export const reportKind = (r: Report) =>
  r.mode === 'ai'
    ? 'Model judge'
    : r.mode === 'simulation'
      ? 'Simulation'
      : r.attemptId
        ? 'Human rating'
        : 'Manual review'
