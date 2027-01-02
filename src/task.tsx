import { RatingComparison } from './RatingComparison'
import { RReview } from './RReview'
import { answerRecord, matches, type Attempt } from './aiRuns'
import { ModelRun, aiTrace, reportKind, TraceLine } from './ModelRun'
import { useState, useRef, useLayoutEffect } from 'react'
import { ClipboardCheck, Download, Loader2, Play, CheckCircle2 } from 'lucide-react'
import { useApp, Modal, saveText, download, uid, now, stamp, ErrorBox, ActionRow } from './core'
import { scoreCompiled, requestLocal, buildDocument, crosswalk, decisionScores, isV2Scores } from './calibration'
import type { Intake, Compiled, Judgments, Mapping, Report, Verdict } from './calibration'
import type { Trial, Decision } from './types'
import { onProtocol, verifiedProtocol } from './guided/protocol'
import { v2Policy } from './scoreCompatibility'

const pct = (x: number) => (x * 100).toFixed(1) + '%'
const verdictOptions = ['pass', 'fail', 'unclear', 'error'] as const
type Preview = { task: Compiled; links: Mapping }

export function BuildButton({
  trial,
  ds,
  intake,
}: {
  trial: Trial
  ds: Decision[]
  intake: Intake
}) {
  const [busy, work] = useState(false),
    [error, bad] = useState(''),
    [preview, set] = useState<Preview>()
  async function build() {
    work(true)
    bad('')
    try {
      const refs=ds.flatMap(d=>d.evidence)
      if(refs.some(e=>e.sectionId.startsWith('protocol:'))&&!verifiedProtocol(trial,refs))
        throw Error('Select questions supported by the same pinned protocol. Build other documents separately.')
      const document = await buildDocument(onProtocol(trial,refs))
      const task = await requestLocal<Compiled>('compile', { document, intake })
      set({ task, links: crosswalk(ds, intake, task) })
    } catch (e) {
      bad((e as Error).message)
    } finally {
      work(false)
    }
  }
  return (
    <>
      <button className="btn brandbtn" disabled={busy} onClick={build}>
        {busy ? <Loader2 className="spin" /> : <Play />}
        {busy ? 'Building…' : 'Build & test task'}
      </button>
      <p className="hint">
        Build locally with TrialDesignBench, then inspect the instructions, try manual scoring or
        preview an AI run.
      </p>
      <ErrorBox error={error} />
      {preview && <Workspace trial={trial} preview={preview} close={() => set(undefined)} />}
    </>
  )
}

function Workspace({
  trial,
  preview,
  close,
}: {
  trial: Trial
  preview: Preview
  close: () => void
}) {
  const { user, project, edit, data } = useApp()
  const { task, links } = preview
  const mixed = task.criteria.some(c => c.scoring === 'Deduct')
  const [tab, go] = useState(0),
    [pos, choose] = useState(0),
    [votes, vote] = useState<Judgments>({}),
    [answers, answer] = useState<Record<string, string>>({})
  const [sim, simulate] = useState(false),
    [result, show] = useState<Report>(),
    [busy, work] = useState(false),
    [message, bad] = useState('')
  const [aiReport, viewAI] = useState<Report>()
  const [responseId, selectResponse] = useState('')
  const candidates = (data.aiAttempts || []).filter(
    (a) => a.trialId === trial.id && a.projectId === project.id && matches(a, task, links),
  )
  const response = candidates.find((a) => a.id === responseId)
  function rate(a: Attempt) {
    selectResponse(a.id)
    choose(0)
    go(1)
  }
  const [discard, ask] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    panel.current?.closest('dialog')?.scrollTo(0, 0)
  }, [tab, discard])
  const q = links[pos],
    remaining = task.criteria.filter((c) => !votes[c.id]).length
  const started = !!(Object.keys(votes).length || Object.values(answers).some(Boolean))
  const changed = started && !result
  const next = () => {
    const i = links.findIndex((x) => x.criteria.some((c) => !votes[c.id]))
    if (i >= 0) choose(i)
  }
  function apply(c: string, v: Verdict) {
    vote({ ...votes, [c]: v })
    show(undefined)
    bad('')
  }
  async function score() {
    bad('')
    work(true)
    try {
      const scores = await scoreCompiled(task, votes)
      const report: Report = {
        id: uid(),
        projectId: project.id,
        trialId: trial.id,
        reviewer: user,
        time: now(),
        mode: sim ? 'simulation' : 'manual',
        taskId: task.taskId,
        instructionHash: task.instructionHash,
        rubricHash: task.rubricHash,
        links,
        scores,
        answers: response ? answerRecord(response) : answers,
        ...(response ? { attemptId: response.id } : {}),
        verdicts: votes,
      }
      edit((s) => ({ ...s, calibrations: [report, ...(s.calibrations || [])] }))
      show(report)
      go(2)
    } catch (e) {
      bad((e as Error).message)
    } finally {
      work(false)
    }
  }
  const requestClose = () => {
    if (busy) return
    if (changed) {
      ask(true)
      return
    }
    close()
  }
  return (
    <Modal wide title={'Trial task · ' + trial.name} close={requestClose}>
      {discard ? (
        <>
          <p>Your unscored verdicts and answers are temporary. Discard these edits?</p>
          <div className="modalfoot">
            <button className="btn" onClick={() => ask(false)}>
              Continue scoring
            </button>
            <button className="btn dangerbtn" onClick={close}>
              Discard edits
            </button>
          </div>
        </>
      ) : (
        <div className="stack builder" ref={panel}>
          <div className="info">
            <b>
              <CheckCircle2 size={16} /> Task built
            </b>{' '}
            · {links.length} question{links.length === 1 ? '' : 's'} · {task.criteria.length}{' '}
            {task.criteria.length === 1 ? 'criterion' : 'criteria'}
            <br />
            No full criterion text was found in the generated instruction. Check the source
            rendering and wording before use.
          </div>
          <div className="segments">
            {['Agent view', 'Manual scoring', 'Scorecard', 'AI run'].map((name, i) => (
              <button
                key={i}
                className={tab === i ? 'selected' : ''}
                disabled={busy || (i === 2 && !result)}
                onClick={() => go(i)}
              >
                {name}
              </button>
            ))}
          </div>
          {tab === 0 ? (
            <>
              <div className="between">
                <b>instruction.md</b>
                <span className="hint">Agent-visible content</span>
              </div>
              <pre className="instruction" tabIndex={0}>
                {task.instruction}
              </pre>
              <details>
                <summary>Build details</summary>
                <p className="hint">
                  Local dataset check and task generation only. No code execution, model or
                  automated grading.
                </p>
                <pre>
                  Task · {task.taskId}
                  {'\n'}Instructions SHA-256 · {task.instructionHash}
                  {'\n'}Rubric SHA-256 · {task.rubricHash}
                </pre>
              </details>
              <div className="actions">
                <button
                  className="btn"
                  onClick={() => saveText('instruction.md', task.instruction, 'text/markdown')}
                >
                  <Download />
                  Agent instructions
                </button>
                <button
                  className="btn"
                  onClick={() =>
                    download(trial.name + '_private_mapping.json', {
                      taskId: task.taskId,
                      instructionHash: task.instructionHash,
                      rubricHash: task.rubricHash,
                      links,
                    })
                  }
                >
                  <Download />
                  Private mapping
                </button>
                <button className="btn brandbtn" onClick={() => go(1)}>
                  Test rubric
                </button>
              </div>
            </>
          ) : tab === 1 ? (
            <fieldset disabled={busy} className="stack">
              {!!candidates.length && !sim && (
                <label>
                  Response to grade
                  <select
                    aria-label="Response to grade"
                    disabled={started}
                    value={responseId}
                    onChange={(e) => {
                      selectResponse(e.target.value)
                      choose(0)
                    }}
                  >
                    <option value="">Paste an answer or simulate</option>
                    {candidates.map((a) => (
                      <option key={a.id} value={a.id}>
                        Response {a.id.slice(0, 7)} · {stamp(a.receipt.time)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="between">
                <b>
                  {task.criteria.length - remaining} of {task.criteria.length} rated
                </b>
                {!started && !response ? (
                  <button
                    className="link"
                    onClick={() => {
                      simulate(true)
                      vote(Object.fromEntries(task.criteria.map((c) => [c.id, 'pass'])))
                    }}
                  >
                    Simulate all pass
                  </button>
                ) : (
                  <span className="hint">{sim ? 'Simulation' : 'Manual verdicts'}</span>
                )}
              </div>
              <p className="hint">
                {response
                  ? 'Rate the saved answers without seeing the model name or judge verdicts here. After saving, compare with a model judge on this rubric. This step runs locally.'
                  : sim
                    ? 'All criteria started as pass. Change a verdict to see how the score responds. The saved result will be labeled simulation.'
                    : mixed
                      ? 'Rate an answer yourself or simulate outcomes. Scoring runs locally without execution checks.'
                      : 'Rate an answer yourself or simulate outcomes. Only Pass earns points. The Python package calculates the rubric score. No execution checks run.'}
              </p>
              {mixed && (
                <p className="hint">
                  Add earns credit on Pass. For Deduct, choose Fail if the error is present and Pass
                  if it is absent. Only Fail incurs a penalty. Unclear and Error give no credit or penalty.
                </p>
              )}
              <select
                aria-label="Question to score"
                value={pos}
                onChange={(e) => choose(Number(e.target.value))}
              >
                {links.map((s, i) => (
                  <option key={s.question} value={i}>
                    {s.question} · {s.decision} · {s.criteria.filter((c) => votes[c.id]).length}/
                    {s.criteria.length}
                  </option>
                ))}
              </select>
              <div>
                <b>
                  {q.question} · v{q.revision}
                </b>
                <p>{q.prompt}</p>
              </div>
              <details>
                <summary>Review evidence</summary>
                {q.evidence.map((e, i) => (
                  <blockquote key={i}>{e.quote}</blockquote>
                ))}
              </details>
              {response && (
                <div className="sample ai-trace">
                  <b>Saved answer · {response.id.slice(0, 7)}</b>
                  <blockquote>{response.items[pos].answer}</blockquote>
                  {response.items[pos].code && (
                    <>
                      <p className="hint">Generated R · Not executed</p>
                      <pre className="answer-copy">{response.items[pos].code}</pre>
                    </>
                  )}
                </div>
              )}
              {!sim && !response && (
                <label>
                  Answer or reviewer notes (optional)
                  <textarea
                    rows={2}
                    value={answers[q.question] || ''}
                    onChange={(e) => {
                      answer({ ...answers, [q.question]: e.target.value })
                      show(undefined)
                    }}
                    placeholder="Paste a synthetic answer here. Verdicts are assigned manually."
                  />
                </label>
              )}
              {q.criteria.map((c) => (
                <div className="verdict" key={c.id}>
                  <div>
                    <b>
                      {c.scoring && <>{c.scoring} · </>}{c.dimension || 'Extraction'} · {c.importance}
                    </b>
                    <p>{c.text}</p>
                  </div>
                  <select
                    aria-label={'Verdict for ' + c.id}
                    value={votes[c.id] || ''}
                    onChange={(e) => apply(c.id, e.target.value as Verdict)}
                  >
                    <option disabled value="">
                      Choose…
                    </option>
                    {verdictOptions.map((v) => (
                      <option key={v} value={v}>
                        {v[0].toUpperCase() + v.slice(1)}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
              <ErrorBox error={message} />
              <div className="actions">
                {remaining > 0 ? (
                  <button
                    className="btn"
                    disabled={q.criteria.some((c) => !votes[c.id])}
                    onClick={next}
                  >
                    Next unrated question
                  </button>
                ) : result ? (
                  <button className="btn brandbtn" onClick={() => go(2)}>
                    View scorecard
                  </button>
                ) : (
                  <button className="btn brandbtn" onClick={score}>
                    <ClipboardCheck />
                    {busy ? 'Scoring…' : 'Score & save'}
                  </button>
                )}
              </div>
            </fieldset>
          ) : tab === 3 ? (
            <ModelRun
              trial={trial}
              task={task}
              links={links}
              view={viewAI}
              rate={started ? undefined : rate}
            />
          ) : result ? (
            <Card report={result} />
          ) : null}
        </div>
      )}
      {aiReport && (
        <Modal wide title="Model scorecard" close={() => viewAI(undefined)}>
          <Card report={aiReport} />
        </Modal>
      )}
    </Modal>
  )
}

function Card({ report: r }: { report: Report }) {
  const { data } = useApp()
  const { attempt, grade, prior } = aiTrace(r, data)
  const v2 = isV2Scores(r.scores) ? r.scores : undefined
  if (r.scores.version === '2' && (!v2 || !v2Policy(v2, r.links, r.verdicts)))
    return <p role="alert">This scorecard has incomplete or inconsistent scoring v2 data.</p>
  return (
    <div className="stack card-report">
      <div className="between">
        <div>
          <h2>Rubric mean · {pct(r.scores.mean)}</h2>
          <p className="hint">
            {reportKind(r)} · {r.reviewer} · {stamp(r.time)}
            {attempt ? ' · Report ' + r.id.slice(0, 7) : ''}
          </p>
        </div>
        <button
          className="btn"
          onClick={() =>
            download(
              r.taskId + '_private_scorecard_' + r.id.slice(0, 8) + '.json',
              attempt ? { ...r, grade, attempt } : r,
            )
          }
        >
          <Download />
          Private report
        </button>
      </div>
      <p className="hint">
        {r.scores.version === '1' || v2
          ? <>TrialDesignBench scoring v{r.scores.version} averages the weighted question scores.</>
          : <>The original scoring policy{r.scores.version && <> ({r.scores.version})</>} is unknown.
              This saved record is excluded from comparisons.</>}{' '}
        The decision breakdown groups related questions for review. This score excludes code
        execution and Harbor reward checks.
      </p>
      {v2 && (
        <details className="sample">
          <summary>
            Scoring details · Mean loss to penalties · {(100 * v2.rubricPenalty).toFixed(1)} percentage points
          </summary>
          <p>Weights · High {v2.weights.High} · Medium {v2.weights.Medium} · Low {v2.weights.Low}</p>
          <p>
            Each question starts with Add credit and loses points for each failed Deduct criterion.
            Scores stop at zero. Dimensions apply that floor separately within each question.
          </p>
          <small style={{ overflowWrap: 'anywhere' }}>
            TDB {v2.packageVersion} · Schema v{v2.schemaVersion} · Source revision {v2.revision}
          </small>
        </details>
      )}
      {r.mode !== 'simulation' && (
        <a className="btn brandbtn" href={'#feedback/' + r.id}>
          Review feedback
        </a>
      )}
      {attempt && <RatingComparison report={r} attempt={attempt} />}
      {attempt && grade && (
        <div className="ai-trace info">
          <b>Answering model</b>
          <TraceLine receipt={attempt.receipt} />
          <b>Judge</b>
          <TraceLine receipt={grade.receipt} />
          {prior && (
            <p>
              Previous score on the same answers · {pct(prior.scores.mean)} · Change{' '}
              {((r.scores.mean - prior.scores.mean) * 100).toFixed(1)} percentage points
            </p>
          )}
        </div>
      )}
      <div>
        <h3>By decision</h3>
        {decisionScores(r).map((s, i) => (
          <div className="between sample" key={i}>
            <span>
              {s.title} · v{s.revision}
            </span>
            <b>{pct(s.mean)}</b>
          </div>
        ))}
      </div>
      <div>
        <h3>By dimension</h3>
        {Object.entries(r.scores.dimensions).map(([name, s]) => (
          <div className="between sample" key={name}>
            <span>{name}</span>
            <b>{pct(s)}</b>
          </div>
        ))}
      </div>
      <div>
        <h3>Questions & verdicts</h3>
        {r.links.map((q, i) => {
          const score = r.scores.questions[i]
          const detail = v2?.questions[i]
          return (
            <details className="sample" key={q.question}>
              <summary>
                {q.question} · {score.earned}/{score.possible} {detail ? 'gross points' : 'points'}
                {detail && <> · Raw penalty {detail.penalty}</>} · {pct(score.score)}
              </summary>
              {detail && (
                <p className="hint">
                  Pass {detail.counts.pass} · Fail {detail.counts.fail} · Unclear {detail.counts.unclear} · Error {detail.counts.error}
                </p>
              )}
              <p>{q.prompt}</p>
              {r.answers[q.question] && <blockquote>{r.answers[q.question]}</blockquote>}
              {attempt &&
                (attempt.items[i]?.code ||
                  q.criteria.some((c) => c.dimension === 'Calculated value')) && (
                  <details>
                    <summary>Generated R · Not executed</summary>
                    <RReview code={attempt.items[i]?.code || ''} question={q.question} />
                  </details>
                )}
              <div className="ai-trace">
                {q.criteria.map((c) => (
                  <div key={c.id} className="verdict-result">
                    <strong className={r.verdicts[c.id]}>{r.verdicts[c.id]}</strong>
                    {c.scoring && <b>{c.scoring} · {c.importance} · {c.dimension || 'Extraction'}</b>}
                    {c.text}
                    {grade && (
                      <p className="hint">{grade.marks.find((m) => m.id === c.id)?.rationale}</p>
                    )}
                  </div>
                ))}
              </div>
            </details>
          )
        })}
      </div>
      <p className="hint">
        Instruction {r.instructionHash.slice(0, 12)} · Rubric {r.rubricHash.slice(0, 12)}
      </p>
    </div>
  )
}

export function Reports({ trial }: { trial: Trial }) {
  const { project, data } = useApp(),
    [current, open] = useState<Report>()
  const reports = (data.calibrations || []).filter(
    (r) => r.projectId === project.id && r.trialId === trial.id,
  )
  if (!reports.length) return null
  return (
    <section className="panel block score-history">
      <h2>Saved scorecards · {trial.name}</h2>
      {reports.map((r) => (
        <ActionRow
          key={r.id}
          title={reportKind(r) + ' · ' + pct(r.scores.mean)}
          sub={
            stamp(r.time) +
            ' · ' +
            r.reviewer +
            ' · ' +
            r.links.length +
            (r.links.length === 1 ? ' question · ' : ' questions · ') +
            r.rubricHash.slice(0, 10) +
            (r.scores.version === '2' ? ' · Scoring v2' : '') +
            (r.gradeId || r.attemptId ? ' · Report ' + r.id.slice(0, 7) : '')
          }
          onClick={() => open(r)}
        />
      ))}
      {current && (
        <Modal title="Saved scorecard" wide close={() => open(undefined)}>
          <Card report={current} />
        </Modal>
      )}
    </section>
  )
}
