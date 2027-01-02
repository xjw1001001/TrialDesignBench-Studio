import { useState } from 'react'
import { stamp } from '../core'
import type { SavedScore, ScoreHistory } from './types'
import { scoreBreakdown } from './scoring'

const percent = (n: number) => Number((100 * n).toFixed(1)) + '%'

function Details({ entry }: { entry: SavedScore }) {
  const { policy, owner, at, items } = entry
  return (
    <>
      <p>
        {owner} · {stamp(at)} · Scoring v{policy.scoringVersion} · TDB {policy.packageVersion ?? 'version unknown'}
      </p>
      <p>
        Weights · {['High', 'Medium', 'Low'].map((name) => name + ' ' + policy.weights[name]).join(' · ')}
      </p>
      <small>Source revision · {policy.revision || 'Unknown'}</small>
      {policy.scoringVersion === '2' && entry.rubricPenalty != null && (
        <p>Schema v{policy.schemaVersion} · Mean score lost to deductions · {percent(entry.rubricPenalty)}</p>
      )}
      {items.map((q) => (
        <div className="pw-between" key={q.itemId}>
          <span>{q.itemId}</span>
          <span>
            {scoreBreakdown(q) ?? `${q.earned} / ${q.possible} · ${percent(q.score)}`}
          </span>
        </div>
      ))}
    </>
  )
}

export function FrozenScores({ history, disabled, recompute }: {
  history: ScoreHistory
  disabled: boolean
  recompute: (sourceHash: string) => Promise<void>
}) {
  const [confirm, setConfirm] = useState(false)
  const { original, recomputations, sourceHash } = history
  return (
    <section className="pw-score-history" aria-label="Score history">
      <div className="pw-between">
        <strong>
          {original ? 'Frozen average · ' + percent(original.mean) : 'Original score unavailable'}
        </strong>
        <button className="pw-link" disabled={disabled} onClick={() => setConfirm(true)}>
          Recompute separately
        </button>
      </div>
      {original ? (
        <details>
          <summary>Scoring v{original.policy.scoringVersion} · View frozen scores and provenance</summary>
          <Details entry={original} />
          <div><small>Snapshot · {sourceHash}</small></div>
          <div><small>Rubric · {history.rubricHash}</small></div>
          <div><small>Manifest · {history.manifestHash}</small></div>
        </details>
      ) : (
        <p>This older edition saved the answers and judgments. Its original scores and scoring version are unknown.</p>
      )}
      {recomputations.map((entry) => (
        <details className="pw-calculation" key={entry.id}>
          <summary>Separate calculation · {percent(entry.mean)} · {stamp(entry.at)}</summary>
          <Details entry={entry} />
        </details>
      ))}
      {confirm && (
        <div className="pw-calculation">
          <p>
            {original
              ? 'Use the edition’s scoring version on the saved judgments and rubric.'
              : 'Use scoring v1 on the saved judgments and rubric. The original scoring version is unknown.'}
            {' '}This saves a separate local result.
            The frozen record stays unchanged. No model requests will be sent.
          </p>
          <div className="pw-line">
            <button className="btn" disabled={disabled} onClick={() => setConfirm(false)}>Cancel</button>
            <button className="btn brandbtn" disabled={disabled} onClick={async () => {
              setConfirm(false)
              await recompute(sourceHash)
            }}>Confirm local calculation</button>
          </div>
        </div>
      )}
    </section>
  )
}
