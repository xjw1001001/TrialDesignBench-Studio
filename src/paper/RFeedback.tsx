import { useEffect, useRef, useState } from 'react'
import { api, errText } from './api'
import { RunPreview, type Preview } from './RunPreview'
import type { Review } from './types'

const fields = [
  ['calculated_value', 'Calculated value'],
  ['inputs_used', 'Inputs used'],
  ['method', 'Method'],
] as const

type Answer = Record<(typeof fields)[number][0], string>
type Comparison =
  | { scores: number[]; criteria: { text: string; scoring?: 'Add' | 'Deduct'; marks: NonNullable<Review['marks']>[string][] }[] }
  | { scores: null; checks: { text: string; marks: NonNullable<Review['grade']>['value']['verdicts'] }[] }
type Feedback = {
  model: string
  before: Answer
  after?: Answer
  codeChanged?: boolean
  stage: 'r_feedback' | 'r_compare' | null
  count: number
  running: boolean
  error: string
  comparison?: Comparison & { model: string }
}

const percent = (score: number) =>
  score.toLocaleString('en-US', { style: 'percent', maximumFractionDigits: 1 })

function Compare({ data }: { data: Feedback }) {
  const { before, after, comparison } = data
  if (!after) return null
  const changed = fields.filter(([name]) => before[name] !== after[name])
  const unchanged = fields.filter(([name]) => before[name] === after[name])
  return (
    <div className="stack" style={{ overflowWrap: 'anywhere' }}>
      <strong>{changed.length ? 'Original → revised' : 'The written answer is unchanged.'}</strong>
      {changed.map(([name, label]) => (
        <div key={name} className="pw-diff pw-long">
          <b>{label}</b>
          <del>Before · {before[name]}</del>
          <ins>After · {after[name]}</ins>
        </div>
      ))}
      {unchanged.length > 0 && (
        <details>
          <summary>Unchanged fields · {unchanged.length}</summary>
          {unchanged.map(([name, label]) => (
            <p className="pw-long" key={name}>
              <b>{label}</b>
              <br />
              {before[name]}
            </p>
          ))}
        </details>
      )}
      {data.codeChanged && (
        <p className="warning">
          The model returned a different script. Studio ignored it and kept the executed script.
        </p>
      )}
      {comparison?.scores === null && (
        <div className="stack">
          <b>Original R comparison scores unavailable</b>
          <small>This older edition saved the individual judgments from {comparison.model}.</small>
          {comparison.checks.map(({ text, marks }) => (
            <details key={marks[0].id}>
              <summary>{marks.map((m) => m.verdict).join(' → ')} · {text}</summary>
              {marks.map((mark, i) => (
                <p key={i}><b>{i ? 'After' : 'Before'}</b> · {mark.id} · {mark.rationale}</p>
              ))}
            </details>
          ))}
        </div>
      )}
      {comparison?.scores && (
        <div className="stack">
          <b>Rubric score · {comparison.scores.map(percent).join(' → ')}</b>
          <small>Two independent calls to {comparison.model} with the same rubric and script.</small>
          {comparison.criteria.map(({ text, scoring, marks }, i) => (
            <details key={i}>
              <summary>
                {scoring ?? 'Add'} · {marks.map((m) => m.verdict).join(' → ')} · {text}
              </summary>
              {marks.map(({ checks }, j) => (
                <p key={j}>
                  <b>{j ? 'After' : 'Before'}</b> · {checks.map((c) => c.rationale).join(' ')}
                </p>
              ))}
            </details>
          ))}
          <small>The difference includes an extra chance to revise and possible grading variation.</small>
        </div>
      )}
    </div>
  )
}

type Props = { url: string; onRefresh?: () => Promise<unknown>; readOnly?: boolean }

export function RFeedback({ url, onRefresh, readOnly }: Props) {
  const notify = useRef(onRefresh)
  notify.current = onRefresh
  const pending = useRef(false)
  const [opened, open] = useState(false)
  const [data, setData] = useState<Feedback>()
  const [preview, setPreview] = useState<Preview>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [retry, reload] = useState(0)

  useEffect(() => {
    if (!opened) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const state = await api<Feedback>(url)
        if (!active) return
        setData(state)
        if (state.running) {
          pending.current = true
          timer = setTimeout(refresh, 1200)
        } else if (pending.current) {
          pending.current = false
          await notify.current?.()
        }
      } catch (e) {
        if (active) setError(errText(e))
      }
    }
    refresh()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [url, opened, retry])

  async function inspect() {
    setLoading(true)
    try {
      setPreview(await api<Preview>(url + '/preview', { stage: data?.stage }))
    } catch (e) {
      setError(errText(e))
    } finally {
      setLoading(false)
    }
  }

  const refresh = () => {
    setError('')
    setData(undefined)
    reload((n) => n + 1)
  }

  return (
    <details data-testid="r-feedback" onToggle={(e) => open(e.currentTarget.open)}>
      <summary>
        R feedback ·{' '}
        {data?.comparison
          ? data.comparison.scores?.map(percent).join(' → ') ?? 'Recorded judgments'
          : readOnly
            ? 'View history'
            : 'Revise from output'}
      </summary>
      <div className="stack">
        {data && (
          <>
            <p className="hint">
              {data.model} · One revision using the protocol, original answer and R output. The executed
              script, prior grades and study score stay unchanged.
            </p>
            <Compare data={data} />
            {data.error && <p className="warning">{data.error}</p>}
          </>
        )}
        {error ? (
          <div className="actions" role="alert">
            <span className="warning">{error}</span>
            <button className="btn" onClick={refresh}>
              Reload
            </button>
          </div>
        ) : !data || data.running ? (
          <p role="status">{!data ? 'Loading…' : 'Working… You can close this window.'}</p>
        ) : data.stage && readOnly ? (
          <small>{data.after ? 'No paired grades saved.' : 'No revision saved.'}</small>
        ) : data.stage ? (
          <div className="actions">
            <button className="btn brandbtn" disabled={loading} onClick={inspect}>
              {data.stage === 'r_feedback' ? 'Preview revision' : 'Preview paired grading'}
            </button>
            <small>
              {data.count} {data.count === 1 ? 'call' : 'separate calls'}
            </small>
          </div>
        ) : null}
      </div>
      {preview && !readOnly && (
        <RunPreview
          preview={preview}
          firstDraft={false}
          refinement={false}
          close={() => {
            setPreview(undefined)
            refresh()
          }}
          confirm={async () => {
            await api(url + '/runs', { stage: preview.stage, ticket: preview.ticket, confirm: true })
            pending.current = true
          }}
        />
      )}
    </details>
  )
}
