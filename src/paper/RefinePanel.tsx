import { useState } from 'react'
import { ArrowRight, Sparkles } from 'lucide-react'
import { actionLabel, matchesResults, observations, refinementRequest } from './refinement'
import type { Paper, Proposal } from './types'

type Props = {
  data: Paper
  disabled: boolean
  suggest: (feedback: string) => void
  review: (p: Proposal, ids: string[]) => void
}

export function RefinePanel({ data, disabled, suggest, review }: Props) {
  const { edition, reviews, proposals } = data
  const graded = edition.items.filter((q) => reviews[q.id].grade)
  const proposal = proposals.find((p) => observations(p))
  const rows = observations(proposal)
  const current = rows && matchesResults(rows, reviews)
  const [chosen, choose] = useState<string[]>([])
  const [scope, select] = useState<string[]>()
  const [note, write] = useState('')
  const [again, reset] = useState(false)
  const ids = scope?.filter((id) => reviews[id]?.grade) ?? graded.map((q) => q.id)
  const request = refinementRequest(data, ids, note)
  const duplicate = !!request.feedback && proposals.some((p) => p.feedback === request.feedback)
  const options = current && !again ? proposal : undefined
  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((i) => i !== id) : [...list, id]
  return (
    <section className="pw-refine" aria-label="Refine after testing">
      <div className="pw-between">
        <h2>
          <Sparkles size={17} /> {options?.changes.length ? 'What should we adjust?' : 'Refine after testing'}
        </h2>
        {options ? (
          <small>
            Based on {rows?.length === 1 ? rows[0].id : rows?.length + ' graded questions'}
            {options.changes.length ? ' · Choose any that apply' : ''}
          </small>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={disabled || !request.feedback || duplicate}
            onClick={() => request.feedback && suggest(request.feedback)}
          >
            Suggest adjustments <ArrowRight size={14} />
          </button>
        )}
      </div>
      {options ? (
        <>
          {!options.changes.length && <p>No changes suggested for these results.</p>}
          {options.changes.map(({ item, reason, op }) => (
            <label className="pw-option" key={item.id}>
              <input
                type="checkbox"
                checked={chosen.includes(item.id)}
                onChange={() => choose(toggle(chosen, item.id))}
              />
              <span>
                {reason}
                <small>
                  {actionLabel[op]} · {op === 'add_item' ? item.label : item.id}
                  {op !== 'add_item' &&
                    reviews[item.id]?.score != null &&
                    ' · ' + Number((100 * reviews[item.id].score!).toFixed(1)) + '%'}
                </small>
              </span>
            </label>
          ))}
          <div className="pw-between">
            <button className="link" onClick={() => reset(true)}>
              Change scope or add context
            </button>
            {!!options.changes.length && (
              <button
                type="button"
                className="btn brandbtn"
                disabled={disabled || !chosen.length}
                onClick={() => review(options, chosen)}
              >
                Review selected changes ({chosen.length})
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          {rows && !current && (
            <small>Test results changed. Request updated options for the latest grades.</small>
          )}
          <details open={again || !!request.error || undefined}>
            <summary>
              {ids.length === 1 ? ids[0] : ids.length + ' of ' + graded.length + ' graded questions'} ·{' '}
              {request.detail || 'Choose results'}
            </summary>
            <div className="stack">
              <div className="pw-line">
                <button className="link" onClick={() => select(undefined)}>
                  All graded
                </button>
                <button className="link" onClick={() => select([])}>
                  None
                </button>
              </div>
              {graded.map(({ id, label }) => (
                <label className="pw-option" key={id}>
                  <input
                    type="checkbox"
                    checked={ids.includes(id)}
                    onChange={() => select(toggle(ids, id))}
                  />
                  {id} · {label}
                </label>
              ))}
              <textarea
                aria-label="Adjustment note"
                rows={2}
                maxLength={2000}
                value={note}
                onChange={(e) => write(e.target.value)}
                placeholder="Optional focus for the agent…"
              />
              {request.error && <small role="alert">{request.error}</small>}
              {duplicate && (
                <small>
                  Suggestions already exist for this request. Change the questions or add a note to request
                  new options.
                </small>
              )}
              {again && (
                <button className="link" onClick={() => reset(false)}>
                  Back to suggestions
                </button>
              )}
            </div>
          </details>
        </>
      )}
    </section>
  )
}
