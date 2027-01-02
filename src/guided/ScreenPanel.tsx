import { useState } from 'react'
import { useApp } from '../core'
import { scoringVersion } from '../scoringVersion'
import type { Props } from './Assist'
import { question } from './state'
import { reviewVersion } from './panel'
import { advice, planError, screenKey, screenResult, type Screen } from './screening'
import './screen.css'

export function ScreenPanel({
  s,
  trial,
  update,
  readOnly = false,
}: Props & { readOnly?: boolean }) {
  const { user } = useApp()
  const protocol = trial.workflowProtocol?.hash || ''
  const q = question(s)
  const active = screenResult(s, q, protocol)
  const prev = s.screens?.[0]
  const [editing, edit] = useState(false)
  const [models, setModels] = useState(prev?.models || ['', ''])
  const [keys, setKeys] = useState<string[]>(prev?.keys || [])
  const [note, setNote] = useState('')
  const validKeys = keys.filter((k) =>
    q.criteria.some((c) => c.id === k && c.scoring === 'Add' && c.importance === 'High'),
  )
  const issue = !protocol ? 'Pin a protocol first.' : planError(q, models, validKeys)
  function start() {
    if (issue) return
    const lock: Screen = {
      ...(scoringVersion() === '2' && { scoringVersion: '2' }),
      id: crypto.randomUUID(),
      by: user,
      lockedAt: new Date().toISOString(),
      keys: validKeys,
      models,
      revision: reviewVersion(s),
      snapshot: screenKey(s, q, protocol),
    }
    update({ screens: [lock, ...(s.screens || [])], checked: false })
    edit(false)
    setNote('')
  }
  function resolve() {
    if (!active || active.status === 'incompatible' || !note.trim()) return
    const resolution = {
      by: user,
      at: new Date().toISOString(),
      reason: note.trim(),
      status: active.status,
      receipts: active.receipts,
    }
    update({ screens: [{ ...active.lock, resolution }, ...s.screens!.slice(1)], checked: false })
    setNote('')
  }
  const pending = active?.status === 'pending'
  return (
    <section className="stack strong-screen" data-testid="wf-screen" tabIndex={-1}>
      <div className="between">
        <h3>Strong-model screen</h3>
        <span className="qa-badge">
          {!active || editing
            ? '1 · Plan'
            : active.status === 'incompatible'
              ? 'Incompatible scores'
              : active.resolved
                ? pending ? 'Deferred' : 'Reviewed'
              : pending
                ? '2 · Trial'
                : '3 · Decide'}
        </span>
      </div>
      {(!active || editing) && !readOnly ? (
        <>
          {prev && !active && (
            <p className="warning">
              The draft or revision changed. Lock a new screen and retest. Earlier trials are saved.
            </p>
          )}
          <p>
            Choose two distinct strong solvers and one or two decisive High Add rows before seeing
            the answers. Each solver receives only the question and pinned protocol.
          </p>
          {models.map((m, i) => (
            <label key={i}>
              Solver {i + 1} · exact model ID
              <input
                data-testid={'screen-model-' + i}
                value={m}
                maxLength={180}
                onChange={(e) => setModels(models.map((x, j) => (j === i ? e.target.value : x)))}
              />
            </label>
          ))}
          <b>Key conclusions · select the final decisions</b>
          {q.criteria.map(
            (c, i) =>
              c.scoring === 'Add' &&
              c.importance === 'High' && (
                <label key={c.id} className="wf-check">
                  <input
                    type="checkbox"
                    data-testid="screen-key"
                    checked={validKeys.includes(c.id)}
                    disabled={!validKeys.includes(c.id) && validKeys.length >= 2}
                    onChange={(e) =>
                      setKeys(
                        e.target.checked
                          ? [...validKeys, c.id]
                          : validKeys.filter((k) => k !== c.id),
                      )
                    }
                  />
                  {i + 1} · {c.text || 'Complete this criterion first'}
                </label>
              ),
          )}
          <small>
            {issue ||
              'Both solvers must pass every key and earn a net score of at least 90% to flag the draft for revision.'}
          </small>
          <div className="actions">
            <button
              type="button"
              className="btn"
              disabled={!!issue}
              data-testid="screen-lock"
              onClick={start}
            >
              Lock screening plan
            </button>
            {editing && (
              <button className="link" onClick={() => edit(false)}>
                Cancel
              </button>
            )}
          </div>
        </>
      ) : active ? (
        <>
          <small>
            Locked by {active.lock.by} · v{active.lock.revision} · High Add outcomes
          </small>
          {q.criteria.map(
            (c, i) =>
              active.lock.keys.includes(c.id) && (
                <p key={c.id}>
                  {i + 1} · {c.text}
                </p>
              ),
          )}
          {active.entries.map(({ model, score, run, complete }) => (
            <div className="screen-row" key={model}>
              <strong>{model}</strong>
              <span>
                {active.status === 'incompatible'
                  ? score ? 'Saved · TDB ' + (score.version || 'unknown') : 'Unscored'
                  : complete && score?.conclusion
                  ? Math.round(score.score! * 1000) / 10 +
                    '% · Key ' +
                    score.conclusion.status +
                    ' (' +
                    score.conclusion.passed +
                    '/' +
                    score.conclusion.total +
                    ')'
                  : run
                    ? 'Grade answer'
                    : 'No answer'}
              </span>
            </div>
          ))}
          <p role="status">{advice[active.status]}</p>
          {active.resolved && (
            <p className="qa-answer">
              <b>
                {pending ? 'Deferred' : 'Reviewed'} · {active.lock.resolution!.by}
              </b>
              <br />
              {active.lock.resolution!.reason}
            </p>
          )}
          {!readOnly && (
            <>
              {active.next && !active.resolved && (
                <small>
                  {active.next.run
                    ? 'Preview grading below. The judge sees the public task, answer and rubric rows.'
                    : 'Preview the answer below. In Settings select ' +
                      active.next.model +
                      ' for Answer. Confirm each call separately.'}
                </small>
              )}
              {!active.resolved && active.status !== 'incompatible' && (
                <details open={!pending}>
                  <summary>
                    {pending
                      ? 'Unable to run both models? Record a deferral'
                      : 'Record your decision'}
                  </summary>
                  <label>
                    {pending
                      ? 'Explain what remains untested for the peer reviewer.'
                      : 'Review missed decisions and evidence. Explain any reason to retain a high-scoring item.'}
                    <textarea
                      data-testid="screen-note"
                      value={note}
                      rows={3}
                      maxLength={2000}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn"
                    disabled={!note.trim()}
                    data-testid="screen-decide"
                    onClick={resolve}
                  >
                    {pending ? 'Record as untested' : 'Save screening decision'}
                  </button>
                </details>
              )}
              <button className="link" onClick={() => edit(true)}>
                Start a new screen · retain history
              </button>
            </>
          )}
        </>
      ) : (
        <p>Screen unavailable for this revision.</p>
      )}
      {!!s.screens?.length && (
        <details>
          <summary>Screen history · {s.screens.length}</summary>
          {s.screens.map((lock) => (
            <div className="wf-criterion" key={lock.id}>
              <b>
                v{lock.revision} · {lock.by} · {lock.lockedAt}
              </b>
              <p>{lock.models.join(' · ')}</p>
              <small>
                {lock.resolution
                  ? (lock.resolution.status === 'pending' ? 'deferred' : lock.resolution.status) +
                    ' · ' +
                    lock.resolution.reason
                  : 'No decision recorded'}
              </small>
            </div>
          ))}
        </details>
      )}
    </section>
  )
}
