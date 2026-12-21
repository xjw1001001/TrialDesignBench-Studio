import { useEffect, useRef, useState } from 'react'
import { Calculator, CheckCircle2, CircleAlert, Plus, Trash2 } from 'lucide-react'
import { ErrorBox, stamp } from '../core'
import {
  currentRReport,
  feedbackFor,
  fields,
  inputNames,
  matchesChecks,
  methods,
  newRow,
  pageLocator,
  prepareRChecks,
  rContext,
  type Method,
  type RContext,
  type RReport,
  type RRow,
  type RRun,
  type RState,
} from './rChecks.ts'
import './rChecks.css'

type Props = RContext & {
  value?: RState
  reviewer?: string
  readOnly?: boolean
  onChange: (state: RState) => void
  onFeedback?: (text: string, criterionId: string) => void
}

const sequential = (key: string) => key.startsWith('gs_') || key.startsWith('lf_')
const catalog = Object.keys(methods) as Method[]
function RowEditor({
  row,
  index,
  question,
  edit,
  remove,
}: {
  row: RRow
  index: number
  question: RContext['question']
  edit: (row: RRow) => void
  remove: () => void
}) {
  const target = question.criteria.find((c) => c.id === row.criterionId)
  const method = row.method
  const unit = methods[method][1]
  const update = (field: string, text: string) => {
    const values = { ...row.values, [field]: text }
    if (field === 'spending' && text !== 'hsd') delete values.gamma
    edit({ ...row, values })
  }
  function field(name: string) {
    const props = {
      'data-testid': 'wf-r-' + name,
      value: row.values[name] || '',
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        update(name, event.target.value),
    }
    const list = ['timing', 'spending_time', 'alphas'].includes(name)
    return (
      <label key={name}>
        {fields[name]}
        {name === 'spending' ? (
          <select {...props}>
            <option value="">Select function</option>
            <option value="hsd">Hwang–Shih–DeCani</option>
            <option value="ldof">Lan–DeMets O’Brien–Fleming</option>
            <option value="ldpocock">Lan–DeMets Pocock</option>
          </select>
        ) : (
          <input
            {...props}
            type="text"
            inputMode={list || name === 'z' || name === 'gamma' ? 'text' : 'decimal'}
            autoComplete="off"
            placeholder={list ? 'Comma-separated values' : undefined}
          />
        )}
      </label>
    )
  }
  return (
    <div className="r-edit stack">
      <div className="between">
        <b>Check {index + 1}</b>
        <button
          type="button"
          className="link"
          onClick={remove}
          aria-label={'Remove check ' + (index + 1)}
        >
          <Trash2 /> Remove
        </button>
      </div>
      <div>
        <label>
          Scoring criterion
          <select
            value={target?.id || ''}
            data-testid="wf-r-criterion"
            onChange={(e) => edit({ ...row, criterionId: e.target.value, values: {} })}
          >
            {!target && <option value="">Choose a current criterion</option>}
            {question.criteria.map((c, i) => (
              <option key={c.id} value={c.id}>
                {i + 1} · {c.dimension || c.scoring} · {c.text.slice(0, 65)}
              </option>
            ))}
          </select>
        </label>
        {target && <p>{target.text}</p>}
      </div>
      <label>
        Protocol section, table or assumption (optional)
        <input
          value={row.source}
          data-testid="wf-r-source"
          maxLength={500}
          onChange={(e) => edit({ ...row, source: e.target.value })}
        />
      </label>
      <div>
        <label>
          Calculation
          <select
            value={method}
            data-testid="wf-r-method"
            onChange={(e) => edit({ ...row, method: e.target.value as Method, values: {} })}
          >
            {[false, true].map((usesGs) => (
              <optgroup key={String(usesGs)} label={usesGs ? 'Requires gsDesign' : 'Base R'}>
                {catalog
                  .filter((key) => sequential(key) === usesGs)
                  .map((key) => (
                    <option key={key} value={key}>
                      {methods[key][0]}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <small>
          {sequential(method)
            ? 'Requires gsDesign. Enter 2–10 increasing fractions ending in 1 for both clocks. Check which clock governs spending.'
            : method.startsWith('schoenfeld_')
              ? 'For a fixed analysis. Check group allocation and whether the protocol specifies any interim efficacy looks.'
              : ''}
          {(method === 'expected_events' || method.startsWith('lf_')) &&
            ' Confirm uniform accrual, exponential survival and independent dropout.'}{' '}
          Enter probabilities as fractions (2.5% = 0.025).
        </small>
      </div>
      <div className="r-grid">{inputNames(row).map(field)}</div>
      <div className="r-target">
        <b>Compare in {unit} units</b>
        <div className="r-grid">
          {field('expected')}
          {field('tolerance')}
        </div>
        <small>
          {method === 'schoenfeld_events' &&
            'This checks the unrounded event count. Choose whole events (ceiling) if the rule requires rounding up. '}
          {method === 'schoenfeld_events_ceiling' &&
            'R rounds up before comparison. Enter a whole number and use tolerance 0 for an exact match. '}
          Use the rubric’s absolute tolerance. If it is missing, explain the proposed tolerance in
          your feedback.
        </small>
      </div>
    </div>
  )
}

function Result({
  run,
  rows,
  onFeedback,
}: {
  run: RRun
  rows?: RRow[]
  onFeedback?: Props['onFeedback']
}) {
  const { report } = run
  return (
    <div className="r-results" data-testid={rows ? 'wf-r-report' : undefined}>
      <b>
        {report.checks.filter((c) => c.passed).length} of {report.checks.length} within tolerance
      </b>
      <small>
        R {report.r_version}
        {report.gs_design_version && ' · gsDesign ' + report.gs_design_version}
        {run.by && ' · ' + run.by}
        {run.revision && ' · v' + run.revision} · {stamp(run.at)}
      </small>
      {report.checks.map((c, i) => (
        <section key={c.id} className={c.passed ? 'r-pass' : 'r-fail'}>
          <b className="actions">
            {c.passed ? <CheckCircle2 size={15} /> : <CircleAlert size={15} />}
            {c.passed ? 'Within tolerance' : 'Outside tolerance'} · {methods[c.method][0]}
          </b>
          <small>
            <code>{c.id}</code> · {c.source}
          </small>
          <dl className="r-grid">
            <div>
              <dt>Calculated ({c.unit})</dt>
              <dd title={String(c.actual)}>{Number(c.actual.toPrecision(9))}</dd>
            </div>
            <div>
              <dt>Expected ± tolerance</dt>
              <dd>
                {c.expected} ± {c.tolerance}
              </dd>
            </div>
            <div>
              <dt>Difference</dt>
              <dd title={String(c.difference)}>
                {c.difference > 0 ? '+' : ''}
                {Number(c.difference.toPrecision(7))}
              </dd>
            </div>
          </dl>
          {!c.passed && (
            <p>Recheck the source, units and method. Request a revision if the mismatch remains.</p>
          )}
          {onFeedback && rows && (
            <button
              type="button"
              className="link"
              data-testid="wf-r-feedback"
              onClick={() => onFeedback(feedbackFor(c), rows[i].criterionId)}
            >
              Copy to my feedback
            </button>
          )}
        </section>
      ))}
      <details>
        <summary>Full precision, inputs, runtime and SHA-256 hashes</summary>
        <pre>{JSON.stringify(report, null, 2)}</pre>
      </details>
      <small>
        Only the supplied calculations were tested. Check the cited inputs and coverage of every
        graded number.
      </small>
    </div>
  )
}

export function RChecks(props: Props) {
  const {
    value,
    question,
    promptId,
    trial,
    evidence,
    revision,
    onChange,
    reviewer,
    readOnly,
    onFeedback,
  } = props
  const rows = value?.rows || []
  const runs = value?.runs || []
  const current = currentRReport(value, question, promptId, evidence, trial, revision)
  const previous = current ? runs.slice(1) : runs
  const source = pageLocator(props)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const controller = useRef<AbortController | null>(null)
  useEffect(() => {
    setBusy(false)
    setError('')
    return () => controller.current?.abort()
  }, [reviewer, readOnly, promptId, revision])
  function change(next: RRow[]) {
    setError('')
    onChange({ rows: next, runs })
  }
  async function run() {
    if (readOnly || busy) return
    const abort = new AbortController()
    controller.current = abort
    setBusy(true)
    setError('')
    try {
      const checks = prepareRChecks(rows, props)
      const response = await fetch('/api/ai/r-verify', {
        method: 'POST',
        headers: { 'X-Studio-Client': 'local', 'Content-Type': 'application/json' },
        mode: 'same-origin',
        redirect: 'error',
        body: JSON.stringify({ checks }),
        signal: abort.signal,
      })
      const json = await response.json().catch(() => null)
      if (!response.ok || !json)
        throw Error(
          typeof json?.detail === 'string'
            ? json.detail
            : 'Check the Studio server and local R installation.',
        )
      const report: RReport = json
      if (!matchesChecks(report, checks))
        throw Error('The R report did not match this request. Check the inputs and retry.')
      const result = {
        at: new Date().toISOString(),
        by: reviewer,
        revision,
        context: rContext(props),
        report,
      }
      if (!abort.signal.aborted) onChange({ rows, runs: [result, ...runs], current: true })
    } catch (err) {
      if (!abort.signal.aborted) {
        if (current) onChange({ rows, runs })
        setError((err as Error).message)
      }
    } finally {
      if (!abort.signal.aborted) setBusy(false)
    }
  }
  return (
    <section className="wf-assist stack r-checks" data-testid="wf-r-checks">
      <div>
        <h3 className="actions">
          <Calculator size={17} /> R verification
        </h3>
        <p>
          Link the protocol inputs, select a numerical criterion and reproduce its value locally. No
          model call is needed.
        </p>
        {source ? (
          <details>
            <summary>{source} · inspect linked inputs</summary>
            {evidence.map((e, i) => (
              <blockquote key={i}>
                p. {e.sectionId.split(':p').at(-1)} · {e.quote}
              </blockquote>
            ))}
          </details>
        ) : (
          <small>Link an exact protocol passage to enable the calculation.</small>
        )}
      </div>
      {!readOnly && (
        <fieldset className="stack" disabled={busy}>
          {!!rows.length && (
            <details open={!current}>
              <summary>
                {current ? 'Inspect or edit inputs' : 'Enter inputs'} · {rows.length}{' '}
                {rows.length === 1 ? 'check' : 'checks'}
              </summary>
              <div className="stack">
                {rows.map((row, i) => (
                  <RowEditor
                    key={i}
                    row={row}
                    index={i}
                    question={question}
                    edit={(next) => change(rows.map((old, j) => (j === i ? next : old)))}
                    remove={() => change(rows.filter((_, j) => j !== i))}
                  />
                ))}
              </div>
            </details>
          )}
          <div className="actions">
            {!!rows.length && (
              <button
                className="btn brandbtn"
                type="button"
                data-testid="wf-r-run"
                disabled={!source}
                onClick={run}
              >
                <Calculator />
                {busy ? 'Running R…' : current ? 'Run again in R' : 'Run in R'}
              </button>
            )}
            <button
              className="btn"
              type="button"
              data-testid="wf-r-add"
              disabled={rows.length >= 64}
              onClick={() => change([...rows, newRow(question)])}
            >
              <Plus />
              {rows.length ? 'Add another check' : 'Add R check'}
            </button>
          </div>
        </fieldset>
      )}
      <ErrorBox error={error} />
      <div aria-live="polite" aria-busy={busy}>
        {current ? (
          <Result run={runs[0]} rows={rows} onFeedback={!readOnly ? onFeedback : undefined} />
        ) : (
          !!rows.length && (
            <small>
              {runs.length
                ? 'Earlier results are archived. Check the current values and rerun R.'
                : 'One check per calculated value. Run all checks together.'}
            </small>
          )
        )}
      </div>
      {!!previous.length && (
        <details>
          <summary>Previous R reports · {previous.length}</summary>
          {previous.map((old, i) => (
            <details key={i}>
              <summary>
                {stamp(old.at)}
                {old.revision && ' · v' + old.revision} ·{' '}
                {old.report.passed ? 'Within tolerance' : 'Check failed'}
              </summary>
              <Result run={old} />
            </details>
          ))}
        </details>
      )}
    </section>
  )
}
