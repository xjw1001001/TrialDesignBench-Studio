import { useState } from 'react'

type Metrics = {
  labels: number
  verdicts: number
  agree: number
  expected_fail: number
  false_accept: number
  expected_pass: number
  false_reject: number
  unclear: number
  error: number
  unstable: number
}
type Judgment = {
  answer_id: string
  criterion_id: string
  criterion: string
  scoring: string
  expected: string
  expected_rationale: string
  verdicts: string[]
  rationales: string[]
}
type Run = {
  judge: {
    name: string
    model?: string
    prompt_sha256: string
    votes: number
    sdk_version?: string
  }
  overall: Metrics
  by_scoring: Record<string, Metrics>
  judgments: Judgment[]
}
type Report = {
  package_version: string
  scoring_version: string
  repeats: number
  calibration_set: { digest: string; answers: number; labels: number }
  judges: Run[]
}
const ratio = (n: number, d: number) => (d ? n + ' / ' + d : 'N/A')

export function ReportPreview({ read }: { read: (value: string) => Promise<Response> }) {
  const [report, show] = useState<Report>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  return (
    <section>
      <h2>Review a judge report</h2>
      <p>
        Select calibration.json from this export alone. The local TDB 1.8.0 environment checks the
        digest, labels and counts. Preview only, separate from agent scores.
      </p>
      <input
        type="file"
        aria-label="Calibration report"
        accept=".json"
        disabled={busy}
        onChange={async (e) => {
          const file = e.target.files?.[0]
          if (!file) return
          e.target.value = ''
          show(undefined)
          fail('')
          wait(true)
          try {
            if (file.size > 2 * 1024 * 1024) throw Error('Choose a report under 2 MiB.')
            // Preserve duplicate keys so the server can reject ambiguous reports.
            const response = await read(await file.text())
            show(await response.json())
          } catch (e) {
            fail(
              e instanceof SyntaxError ? 'Choose a valid calibration.json.' : (e as Error).message,
            )
          } finally {
            wait(false)
          }
        }}
      />
      {error && <p role="alert">{error}</p>}
      {report && (
        <>
          <small>
            TDB {report.package_version} · scoring v{report.scoring_version} · set{' '}
            {report.calibration_set.digest.slice(0, 12)} · {report.calibration_set.answers} answers
            · {report.calibration_set.labels} labels × {report.repeats} repeats
          </small>
          {report.judges.map(({ judge, overall, by_scoring, judgments }, i) => {
            const contested = judgments.filter((j) => j.verdicts.some((v) => v !== j.expected))
            return (
              <div className="jc-rule" key={i}>
                <h3>
                  {judge.name === 'fake'
                    ? 'FakeJudge · simulation only'
                    : judge.model || judge.name}
                </h3>
                <small>
                  Prompt {judge.prompt_sha256.slice(0, 12)} · {judge.votes} vote(s) · SDK{' '}
                  {judge.sdk_version || 'N/A'}
                </small>
                <div style={{ overflowX: 'auto' }}>
                  <table>
                    <thead>
                      <tr>
                        {[
                          'Scope',
                          'Agreement',
                          'False accept',
                          'False reject',
                          'Unclear',
                          'Error',
                          'Unstable',
                        ].map((x) => (
                          <th key={x}>{x}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries({ All: overall, ...by_scoring }).map(([k, m]) => (
                        <tr key={k}>
                          <td>{k}</td>
                          <td>{ratio(m.agree, m.verdicts)}</td>
                          <td>{ratio(m.false_accept, m.expected_fail)}</td>
                          <td>{ratio(m.false_reject, m.expected_pass)}</td>
                          <td>{ratio(m.unclear, m.verdicts)}</td>
                          <td>{ratio(m.error, m.verdicts)}</td>
                          <td>{report.repeats > 1 ? ratio(m.unstable, m.labels) : 'N/A'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <small>
                  For Deduct, false acceptance is a missed penalty and false rejection is an
                  unwarranted penalty. Instability counts labels across repeats.
                </small>
                <details>
                  <summary>{contested.length} labels with differences or errors</summary>
                  {contested.map((j) => (
                    <div key={j.answer_id + '-' + j.criterion_id} className="jc-rule">
                      <b>
                        {j.answer_id} · {j.scoring} · {j.criterion_id}
                      </b>
                      <p>{j.criterion}</p>
                      <p>
                        Signed {j.expected} — {j.expected_rationale}
                      </p>
                      {j.verdicts.map((v, n) => (
                        <p key={n}>
                          Run {n + 1} · {v} — {j.rationales[n]}
                        </p>
                      ))}
                    </div>
                  ))}
                </details>
              </div>
            )
          })}
        </>
      )}
    </section>
  )
}
