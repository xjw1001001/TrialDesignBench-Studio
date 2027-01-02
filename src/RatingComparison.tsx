import { useState } from 'react'
import { Download } from 'lucide-react'
import { useApp, stamp, download } from './core'
import { counterparts, agreement } from './agreement'
import { categories, judgeStats } from './judgeStats'
import type { Report } from './calibration'
import type { Attempt } from './aiRuns'
import './judgeStats.css'

const pct = (x: number) => (100 * x).toFixed(1) + '%'
const label = (s: string) => s[0].toUpperCase() + s.slice(1)
const kappaText = (v: number) => (Math.abs(v) < 0.005 ? '0.00' : v.toFixed(2))

function VerdictTable({ stats: s }: { stats: ReturnType<typeof judgeStats> }) {
  const estimates = s.omitOneQuestion.flatMap((row) => (row.kappa === null ? [] : [row.kappa]))
  const missing = s.omitOneQuestion.length - estimates.length
  const low = estimates.length ? kappaText(Math.min(...estimates)) : ''
  const high = estimates.length ? kappaText(Math.max(...estimates)) : ''
  return (
    <details className="judge-stats">
      <summary>
        Verdict counts · Cohen’s κ {s.kappa === null ? 'unavailable' : kappaText(s.kappa)}
      </summary>
      <table>
        <caption>Human ratings in rows · Judge ratings in columns</caption>
        <thead>
          <tr>
            <th scope="col">Human</th>
            {categories.map((v) => (
              <th key={v} scope="col">
                {label(v)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {categories.map((h) => (
            <tr key={h}>
              <th scope="row">{label(h)}</th>
              {categories.map((j) => (
                <td key={j} className={s.matrix[h][j] ? (h === j ? 'matched' : 'different') : ''}>
                  {s.matrix[h][j]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Cohen’s κ adjusts for agreement expected by chance. It counts all four verdicts as distinct
        categories and gives each criterion equal weight.{' '}
        {s.expectedAgreement !== null && (
          <>
            Expected agreement from the raters’ category frequencies is {pct(s.expectedAgreement)}
            .{' '}
          </>
        )}
        {s.total < 2
          ? 'At least two paired criteria are needed to report κ.'
          : s.kappa === null
            ? 'Both raters used a single identical category, so κ is undefined.'
            : null}
      </p>
      <p>
        {s.questionCount} {s.questionCount === 1 ? 'question' : 'questions'} in one response.
        Criteria within a question can be related. Sparse categories can make κ unstable.
      </p>
      {s.omitOneQuestion.length > 0 && (
        <p>
          We checked sensitivity by leaving out one whole question at a time.{' '}
          {estimates.length > 0 &&
            (low === high
              ? 'Available κ values round to ' + low + '. '
              : 'κ ranges from ' + low + ' to ' + high + '. ')}
          {missing > 0 && (
            <>
              κ was unavailable in {missing} of {s.omitOneQuestion.length} runs.{' '}
            </>
          )}
          No confidence interval is estimated.
        </p>
      )}
    </details>
  )
}

export function RatingComparison({ report, attempt }: { report: Report; attempt: Attempt }) {
  const { data } = useApp()
  const [otherId, choose] = useState('')
  const options = counterparts(report, data)
  const other = options.find((c) => c.id === otherId) || options[0]
  const humanFirst = report.mode === 'manual'
  if (!other)
    return (
      <div className="info">
        <b>Response {attempt.id.slice(0, 7)} · No paired rating yet</b>
        <p>
          {humanFirst
            ? 'In AI run, select this response and grade it with the same rubric, scoring version and weights.'
            : 'In Manual scoring, select this response and rate it with the same rubric, scoring version and weights.'}
        </p>
      </div>
    )
  const human = humanFirst ? report : other
  const ai = humanFirst ? other : report
  const grade = data.aiGrades?.find((g) => g.id === ai.gradeId)
  const result = agreement(human, ai)
  const { same, total, differences } = result
  const stats = judgeStats(human.links, human.verdicts, ai.verdicts)
  const delta = (human.scores.mean - ai.scores.mean) * 100
  return (
    <section className="rating-pair ai-trace stack">
      <div className="between">
        <h3>Human and model ratings</h3>
        <button
          className="btn"
          onClick={() =>
            download(
              'private_comparison_' + human.id.slice(0, 7) + '_' + ai.id.slice(0, 7) + '.json',
              {
                attempt,
                human,
                ai,
                grade,
                agreement: result,
                judgeStats: stats,
              },
            )
          }
        >
          <Download size={15} />
          Private comparison
        </button>
      </div>
      {options.length > 1 && (
        <label>
          {humanFirst ? 'Compare with judge' : 'Compare with reviewer'}
          <select value={other.id} onChange={(e) => choose(e.target.value)}>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.reviewer} · {stamp(o.time)} · Report {o.id.slice(0, 7)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="ai-metrics">
        <div>
          <small>Human score</small>
          <b>{pct(human.scores.mean)}</b>
          <small>{human.reviewer}</small>
        </div>
        <div>
          <small>Judge score</small>
          <b>{pct(ai.scores.mean)}</b>
          <small>{ai.reviewer}</small>
        </div>
        <div>
          <small>Exact agreement</small>
          <b>{total ? pct(same / total) : '—'}</b>
          <small>
            {same} of {total} verdicts
          </small>
        </div>
      </div>
      <p className="hint">
        Response {attempt.id.slice(0, 7)} · Human minus judge {delta > 0 ? '+' : ''}
        {delta.toFixed(1)} percentage points. Agreement counts each criterion once, regardless of
        its weight.
      </p>
      {differences.length > 0 && (
        <div className="judge-direction">
          <span>
            Pass from judge only <strong>{stats.judgeOnlyPass}</strong>
          </span>
          <span>
            Pass from human only <strong>{stats.humanOnlyPass}</strong>
          </span>
          <span>
            Other disagreements <strong>{stats.differentNonPass}</strong>
          </span>
        </div>
      )}
      <VerdictTable stats={stats} />
      {differences.length ? (
        <details open>
          <summary>
            {differences.length} {differences.length === 1 ? 'difference' : 'differences'} to review
          </summary>
          {differences.map((d) => (
            <div className="verdict-result" key={d.id}>
              <p>
                <b>
                  {d.question} · {d.text}
                </b>
              </p>
              <p>
                Human <strong className={d.manual}>{d.manual}</strong> Judge{' '}
                <strong className={d.ai}>{d.ai}</strong>
              </p>
              <p className="hint">{grade?.marks.find((m) => m.id === d.id)?.rationale}</p>
            </div>
          ))}
        </details>
      ) : (
        <p>{total ? 'Every verdict matches.' : 'No paired verdicts.'}</p>
      )}
      {differences.length > 0 && (
        <p className="hint">
          <a className="link" href={'#feedback/' + ai.id}>
            Review disagreements
          </a>{' '}
          against the source. After clarifying the rubric, grade the same response again if the
          public task is unchanged.
        </p>
      )}
    </section>
  )
}
