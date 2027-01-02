import { useMemo, useState } from 'react'
import { ArrowUpRight, ChartColumn, Download, Play } from 'lucide-react'
import { download, PageTitle, stamp, useApp } from './core'
import { compareRuns, evaluationSets, type EvaluationSet } from './evaluationMetrics'
import { isV2Scores, type Scores } from './calibration'
import { scoringVersion } from './scoringVersion'
import './evaluationLab.css'

const pct = (score: number) => (score * 100).toFixed(1) + '%'
const count = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's')
function scoringLabel(scores: Scores) {
  const version = 'Scoring v' + scores.version
  if (!isV2Scores(scores)) return version
  const { High, Medium, Low } = scores.weights
  return version + ' · High ' + High + ', Medium ' + Medium + ', Low ' + Low
}

function Results({ group }: { group: EvaluationSet }) {
  const [section, choose] = useState<'Questions' | 'Decisions'>('Questions')
  const [focus, inspect] = useState<number | null>(null)
  const [changed, filter] = useState(false)
  const result = compareRuns(group)
  const { runs, questions, decisions } = result
  const sample = group.runs[0].report
  const prompt = focus === null ? undefined : sample.links[focus]
  const differing = questions.filter((q) => q.differs).length
  const rows =
    section === 'Questions'
      ? questions
          .map((q, i) => ({
            id: q.id,
            title: sample.links[i].prompt,
            scores: q.scores,
            differs: q.differs,
            index: i,
          }))
          .filter((q) => !changed || q.differs)
      : decisions.map((d) => ({
          id: d.id,
          title: d.title,
          scores: d.scores,
          count: d.count,
        }))
  return (
    <>
      <section className="panel block stack lab-runs">
        <div className="between">
          <div>
            <h2>Saved responses</h2>
            <p className="hint">
              {count(questions.length, 'question')} · {count(decisions.length, 'decision')} ·{' '}
              {group.judge}
            </p>
          </div>
          <button
            className="btn small"
            onClick={() =>
              download('private_run_comparison_' + group.id.slice(0, 8) + '.json', result)
            }
          >
            <Download /> Private comparison
          </button>
        </div>
        {runs.map((r, i) => {
          const delta = 100 * (r.score - runs[0].score)
          return (
            <div key={r.attemptId} className="lab-run">
              <span className="lab-id">R{i + 1}</span>
              <div>
                <b>{r.model}</b>
                <small>
                  {r.host} · {stamp(r.time)} · {r.attemptId.slice(0, 7)}
                </small>
              </div>
              <div className="lab-track" aria-hidden="true">
                <span style={{ width: pct(r.score) }} />
              </div>
              <strong>{pct(r.score)}</strong>
              <span className="lab-delta">
                {i === 0 ? 'Reference' : (delta > 0 ? '+' : '') + delta.toFixed(1) + ' pp'}
              </span>
            </div>
          )
        })}
        <p className="hint">
          {runs.length === 1
            ? 'Generate and grade another response to the same task to compare it here.'
            : 'Differences in percentage points use the earliest response as the reference. Each row represents a single run.'}
          {group.regrades > 0 &&
            ' Only the latest rating per response is shown. ' +
              count(group.regrades, 'earlier rating') +
              ' omitted.'}
        </p>
        <details>
          <summary>Comparison rules</summary>
          <p className="hint">
            Each comparison uses the same public task, private rubric, scoring version, weights,
            decision mapping and judge.
            Shared model names may hide configuration or version changes. Treat small differences as
            descriptive.
          </p>
          <p className="hint">
            Task {result.taskId} · Instructions {result.instructionHash.slice(0, 12)} · Rubric{' '}
          {result.rubricHash.slice(0, 12)} · {scoringLabel(sample.scores)}
          </p>
        </details>
      </section>
      <section className="panel block stack">
        <div className="between">
          <h2>Score breakdown</h2>
          <div className="lab-toggle">
            {(['Questions', 'Decisions'] as const).map((tab) => (
              <button
                key={tab}
                aria-pressed={section === tab}
                onClick={() => {
                  choose(tab)
                  inspect(null)
                }}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>
        {section === 'Decisions' ? (
          <p className="hint">
            Mean score across questions owned by each decision. Secondary links do not add weight.
          </p>
        ) : (
          <div className="between">
            <p className="hint">Select a question to inspect saved answers and grading criteria.</p>
            {runs.length > 1 && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={changed}
                  onChange={(e) => {
                    filter(e.target.checked)
                    inspect(null)
                  }}
                />
                Different verdicts ({differing})
              </label>
            )}
          </div>
        )}
        {!rows.length ? (
          <p className="info">All runs received identical verdicts on every criterion.</p>
        ) : (
          <div className="lab-matrix" role="region" aria-label="Scores by run" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{section}</th>
                  {runs.map((r, i) => (
                    <th key={r.attemptId} scope="col" title={r.model}>
                      R{i + 1}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <th scope="row">
                      {'index' in row ? (
                        <button
                          type="button"
                          aria-expanded={row.index === focus}
                          onClick={() => inspect(row.index === focus ? null : row.index)}
                        >
                          <b>{row.id}</b>
                          <span>{row.title}</span>
                        </button>
                      ) : (
                        <>
                          <b>{row.title}</b>
                          <small>{count(row.count, 'question')}</small>
                        </>
                      )}
                    </th>
                    {row.scores.map((s, i) => (
                      <td key={runs[i].attemptId}>{pct(s)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {prompt && focus !== null && (
          <div className="lab-inspect stack" aria-live="polite">
            <b>
              {prompt.question} · {prompt.decision}
            </b>
            <p>{prompt.prompt}</p>
            {group.runs.map(({ attempt, report, grade }, i) => (
              <details key={attempt.id} open={runs.length < 3}>
                <summary>
                  R{i + 1} · {attempt.receipt.model} · {pct(questions[focus].scores[i])}
                </summary>
                <p>{report.answers[prompt.question]}</p>
                {attempt.items[focus].code && (
                  <details>
                    <summary>Generated code · Unexecuted</summary>
                    <pre>{attempt.items[focus].code}</pre>
                  </details>
                )}
                {prompt.criteria.map((c) => (
                  <div key={c.id} className="lab-mark">
                    <strong>{report.verdicts[c.id]}</strong>
                    <div>
                      {c.text}
                      {grade && <small>{grade.marks.find((m) => m.id === c.id)?.rationale}</small>}
                    </div>
                  </div>
                ))}
              </details>
            ))}
            <a className="link" href="#feedback">
              Review feedback <ArrowUpRight />
            </a>
          </div>
        )}
      </section>
    </>
  )
}

export function EvaluationLab() {
  const { data, project, trials, ds } = useApp()
  const [selected, pick] = useState('')
  const [version, select] = useState('')
  const trial =
    trials.find((t) => t.id === selected) ??
    trials.find((t) =>
      data.aiAttempts?.some((a) => a.projectId === project.id && a.trialId === t.id),
    ) ??
    trials.find((t) => ds.some((d) => d.status === 'approved' && d.trialId === t.id)) ??
    trials[0]
  const { sets, excluded, pending } = useMemo(
    () => evaluationSets(data, project.id, trial?.id ?? ''),
    [data, project.id, trial?.id],
  )
  const group = sets.find((s) => s.id === version) ?? sets[0]
  const approved = ds.some((d) => d.trialId === trial?.id && d.status === 'approved')
  return (
    <div className="evaluation-lab">
      <PageTitle
        title="Evaluation lab"
        description="Compare saved model responses scored against the same task and rubric."
      >
        {scoringVersion() === '2' && (
          <a className="btn soft" href="/judge-calibration" target="_blank" rel="noopener noreferrer">
            Calibrate judges <ArrowUpRight />
          </a>
        )}
          <a className="btn soft" data-testid="solver-open" href="#solver">API-only solver</a>
          <a className="btn soft" data-testid="harbor-open" href="#harbor">
            <ChartColumn /> Harbor · Compare skills
          </a>
        <a className="btn" href="#coverage">
          <ChartColumn /> Coverage
        </a>
        <a className="btn brandbtn" href={trial ? '#exports/' + trial.id : '#exports'}>
          <Play /> Open evaluation &amp; exports
        </a>
      </PageTitle>
      <div className="stack">
        {trial && (
          <div className="lab-selectors">
            <label>
              Trial
              <select
                value={trial.id}
                onChange={(e) => {
                  pick(e.target.value)
                  select('')
                }}
              >
                {trials.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            {group && (
              <label>
                Comparison set
                <select value={group.id} onChange={(e) => select(e.target.value)}>
                  {sets.map((s, i) => {
                    const r = s.runs[0].report
                    return (
                      <option key={s.id} value={s.id}>
                        {i + 1} · {count(s.runs.length, 'response')} · {s.judge} · Task{' '}
                        {r.instructionHash.slice(0, 7)} · Rubric {r.rubricHash.slice(0, 7)} · {scoringLabel(r.scores)}
                      </option>
                    )
                  })}
                </select>
              </label>
            )}
          </div>
        )}
        {group ? (
          <Results key={group.id} group={group} />
        ) : (
          <section className="panel block stack lab-start">
            <h2>{pending ? 'Grade a saved response' : 'Start a comparison'}</h2>
            <ol>
              <li>
                {!trial
                  ? 'Add a trial and approve a decision.'
                  : !approved
                    ? 'Approve a decision for this trial or choose a trial with approved questions.'
                    : 'Select approved decisions in Exports.'}{' '}
                Choose <b>Build &amp; test task</b>.
              </li>
              <li>
                In <b>AI run</b>, generate answers or open a saved response. Grade it with a model
                or rate it manually.
              </li>
              <li>
                Generate another answer set with the same public instructions. Keep the judge and
                rubric fixed to compare outcomes.
              </li>
            </ol>
            <div className="actions">
              {!trial ? (
                <a className="btn" href="#trials">
                  Trial library
                </a>
              ) : !approved ? (
                <a className="btn" href="#reviews">
                  Review queue
                </a>
              ) : null}
              <a className="link" href="#ai">
                Choose answering and grading models <ArrowUpRight />
              </a>
            </div>
          </section>
        )}
        <p className="hint lab-note">
          {pending > 0 && count(pending, 'saved response') + ' awaiting a scorecard. '}
          {excluded > 0 && count(excluded, 'scorecard') + ' excluded. '}
          Simulations, pasted answers and scorecards without a verified response link or a supported scoring version are excluded.
          This page reads local results and sends no model requests.
        </p>
      </div>
    </div>
  )
}
