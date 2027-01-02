import { useMemo, useState } from 'react'
import type { Question } from '../types'
import { captions, type Answer } from './development'
import { localTests, testText } from './localTests'

export function CriticVariants({
  q,
  rule,
  quotes,
  choose,
  occupied,
}: {
  q: Question
  rule: string
  quotes: string[]
  choose: (candidate: string, target: number | null) => void
  occupied: boolean
}) {
  const [edits, setEdits] = useState<Answer>({})
  const [index, pick] = useState(0)
  const { baseline, variants } = useMemo(
    () => localTests(q, rule, quotes, edits),
    [q, rule, quotes, edits],
  )
  const v = variants[index] ?? variants[0]
  const target = q.criteria.findIndex(c => c.id === v?.target)
  const criterion = q.criteria[target]
  const [showReference, setShowReference] = useState(!v)
  const text = v ? testText(baseline, v) : ''
  return (
    <div className="ca-body">
      <small>
        Private working reference · local only. No R execution. Changes here last until you leave
        Test answers.
      </small>
      {!q.referenceAnswer?.trim() && (
        <small>
          No saved reference. Verify this draft against the original source, including any listing
          rule.
        </small>
      )}
      <details open={showReference} onToggle={(e) => setShowReference(e.currentTarget.open)}>
        <summary>Check or complete reference fields</summary>
        {Object.entries(baseline).map(([field, value]) => (
          <label key={field}>
            {captions[field]}
            <textarea
              aria-label={'Working reference ' + captions[field]}
              value={value}
              maxLength={16000}
              rows={field === 'code' ? 7 : 3}
              onChange={(e) => {
                pick(0)
                setEdits({ ...edits, [field]: e.target.value })
              }}
            />
          </label>
        ))}
      </details>
      {!v ? (
        <small>
          Complete the reference, question and at least one Add criterion. Suggestions require a
          matching rule.
        </small>
      ) : (
        <>
          <label>
            Local variants · {variants.length}
            <select
              aria-label="Local variant"
              value={variants.indexOf(v)}
              onChange={(e) => pick(Number(e.target.value))}
            >
              {variants.map((x, i) => (
                <option value={i} key={i}>
                  {x.description} · {captions[x.field]}
                </option>
              ))}
            </select>
          </label>
          <div>
            <small>Changed field · {captions[v.field]}</small>
            {criterion && (
              <small>Target · C{target + 1} · {criterion.scoring} · {criterion.id}</small>
            )}
            <blockquote>{v.replacement}</blockquote>
            <p className="hint">{v.rationale}</p>
          </div>
          {v.field !== 'extracted_value' && (
            <details>
              <summary>Full synthetic answer</summary>
              <blockquote>{text}</blockquote>
            </details>
          )}
          <button
            type="button"
            className="btn small"
            disabled={occupied || text.length > 16000}
            onClick={() => choose(text, target < 0 ? null : target)}
          >
            Edit as test answer
          </button>
          <small>
            {occupied
              ? 'Finish or clear your current draft first.'
              : text.length > 16000
                ? 'Shorten the reference to fit 16,000 characters.'
                : 'Choose a hypothesis yourself. The Critic checks Add criteria only. Review any penalty separately in calibration.'}
          </small>
        </>
      )}
    </div>
  )
}
