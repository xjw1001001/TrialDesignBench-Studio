import { useState } from 'react'
import { ArrowUpRight, Link2 } from 'lucide-react'
import { urlD, useApp } from './core'
import { snapshotLink } from './placement'
import type { Decision, DecisionLink, Question } from './types'
import './linkedRules.css'

const placementKinds = {
  new: 'New decision',
  existing: 'Existing decision',
  extend: 'Rule extension',
  multiple: 'Multiple decisions',
}
const sources = { manual: 'Author selection', local: 'Local match', ai: 'AI match' }

export function placementLabel(p: NonNullable<Question['placement']>) {
  return [placementKinds[p.kind], sources[p.source], p.model].filter(Boolean).join(' · ')
}

function changed(link: DecisionLink, current?: Decision) {
  return (
    !current ||
    link.revision !== current.revision ||
    link.rule !== current.rule ||
    link.title !== current.title ||
    link.scope !== current.scope ||
    link.exceptions !== current.exceptions
  )
}

export function hasChangedLink(q: Question, decisions: Decision[]) {
  return q.linkedDecisions?.some((link) =>
    changed(
      link,
      decisions.find((d) => d.id === link.id),
    ),
  )
}

function RuleText({ rule }: { rule: DecisionLink }) {
  return (
    <>
      <p>{rule.rule || 'No rule yet.'}</p>
      {rule.scope && (
        <p>
          <b>Scope</b> · {rule.scope}
        </p>
      )}
      {rule.exceptions && (
        <p>
          <b>Exceptions</b> · {rule.exceptions}
        </p>
      )}
    </>
  )
}

type Update = (v: Partial<Question>) => void

// Review and history always render the captured text. Look up current text only for comparison.
export function RuleSnapshots({ q, update }: { q: Question; update?: Update }) {
  const { ds } = useApp()
  const links = q.linkedDecisions ?? []
  if (!q.placement && !links.length) return null
  return (
    <div className="rule-snapshots">
      {q.placement && (
        <div className="rule-placement">
          <small>Initial placement</small>
          <b>{placementLabel(q.placement)}</b>
          {q.placement.reason && <p>{q.placement.reason}</p>}
        </div>
      )}
      {links.map((link) => {
        const current = ds.find((d) => d.id === link.id)
        const stale = changed(link, current)
        return (
          <div key={link.id} className="linked-rule">
            <small>Additional decision · Saved v{link.revision}</small>
            <b>{link.title || 'Untitled decision'}</b>
            <RuleText rule={link} />
            {stale && (
              <div className="rule-change">
                {current ? (
                  <details>
                    <summary>Decision changed · Compare with current v{current.revision}</summary>
                    <b>{current.title}</b>
                    <RuleText rule={current} />
                    {update && current.title.trim() && current.rule.trim() && (
                      <button
                        type="button"
                        className="link"
                        onClick={() =>
                          update({
                            linkedDecisions: links.map((l) =>
                              l.id === link.id ? snapshotLink(current) : l,
                            ),
                          })
                        }
                      >
                        Update saved rule
                      </button>
                    )}
                  </details>
                ) : (
                  'Current decision unavailable. Showing the saved rule.'
                )}
              </div>
            )}
            <div className="rule-link-actions">
              {current && (
                <a className="link" href={'#' + urlD(current.id)}>
                  Open current decision <ArrowUpRight />
                </a>
              )}
              {update && (
                <button
                  type="button"
                  className="link"
                  onClick={() => update({ linkedDecisions: links.filter((l) => l.id !== link.id) })}
                >
                  Unlink
                </button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function LinkedRules({ d, q, update }: { d: Decision; q: Question; update?: Update }) {
  const { ds } = useApp()
  const [choice, select] = useState('')
  const links = q.linkedDecisions ?? []
  const options = ds.filter(
    (other) =>
      other.id !== d.id &&
      other.projectId === d.projectId &&
      other.trialId === d.trialId &&
      other.title.trim() &&
      other.rule.trim() &&
      !links.some((l) => l.id === other.id),
  )
  const candidate = options.find((other) => other.id === choice)
  return (
    <details className="linked-rules">
      <summary>
        Decision links · {links.length + 1}
        {hasChangedLink(q, ds) && <span> · Linked rule changed</span>}
      </summary>
      <div className="linked-rule">
        <small>Primary decision · v{d.revision}</small>
        <b>{d.title || 'Untitled decision'}</b>
        <RuleText rule={d} />
      </div>
      <RuleSnapshots q={q} update={update} />
      {update && options.length > 0 && (
        <div className="rule-picker">
          <label>
            Additional decision
            <select value={candidate?.id ?? ''} onChange={(e) => select(e.target.value)}>
              <option value="">Choose another rule from this trial…</option>
              {options.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title || 'Untitled decision'} · v{item.revision}
                </option>
              ))}
            </select>
          </label>
          {candidate && (
            <>
              <RuleText rule={candidate} />
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  update({ linkedDecisions: [...links, snapshotLink(candidate)] })
                  select('')
                }}
              >
                <Link2 /> Link decision
              </button>
            </>
          )}
        </div>
      )}
      <p className="hint">
        The primary decision owns this question. Additional links preserve the rules used for
        review. The question is exported once.
      </p>
    </details>
  )
}
