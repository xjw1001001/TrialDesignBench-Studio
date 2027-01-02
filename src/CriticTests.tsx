import { useState, useRef } from 'react'
import { CriticVariants } from './judgeCalibration/CriticVariants'
import { scoringVersion } from './scoringVersion'
import { AIAction } from './ai'
import { ErrorBox } from './core'
import { addCriteria, blindGrade, freshProbe, kindLabels, readGrade, testScore } from './critic'
import type { Probe } from './critic'
import type { Criterion, Question } from './types'

function Outcome({
  criteria,
  probe,
  judge = false,
}: {
  criteria: Criterion[]
  probe: Probe
  judge?: boolean
}) {
  const votes = judge ? probe.graded?.marks.map((m) => m.verdict) : probe.votes
  const result = votes && testScore(criteria, votes, probe.expected)
  if (!result) return null
  return (
    <span className={'ca-outcome ' + (result.mismatch ? 'ca-mismatch' : '')}>
      {judge ? 'Judge' : 'Human'} {result.points} · {result.label}
    </span>
  )
}

export function TestCase({
  probe,
  criteria,
  question,
  update,
  initiallyOpen = false,
}: {
  probe: Probe
  criteria: Criterion[]
  question?: Question
  update?: (p: Probe) => void
  initiallyOpen?: boolean
}) {
  const [error, setError] = useState('')
  const add = addCriteria(criteria)
  const target = probe.criterionIndex === null ? undefined : criteria[probe.criterionIndex]
  const payload = question && blindGrade(question, probe.answer)
  const canGrade =
    !!question?.prompt.trim() &&
    add.length > 0 &&
    add.length <= 80 &&
    add.every((c) => c.text.trim())
  const expected = probe.expected === 'accept' ? 'Full credit' : 'Should lose points'
  return (
    <details className="ca-case" open={initiallyOpen}>
      <summary>
        {kindLabels[probe.kind]} · Add-only diagnostic · {expected}
        <Outcome probe={probe} criteria={criteria} />
        <Outcome probe={probe} criteria={criteria} judge />
      </summary>
      <div className="ca-body">
        <p className="ca-text">{probe.answer}</p>
        {scoringVersion() === '2' && target && probe.criterionIndex !== null && (
          <small>Target · C{probe.criterionIndex + 1} · {target.scoring} · {target.id}</small>
        )}
        {probe.reason && (
          <p className="hint">
            {probe.criterionIndex !== null ? 'C' + (probe.criterionIndex + 1) + ' · ' : ''}
            {probe.reason}
          </p>
        )}
        {probe.fromReport && (
          <small>Retest · recheck the hypothesis against the current rubric.</small>
        )}
        {!!add.length && (
          <div className="ca-checks">
            {add.map((c, i) => {
              const mark = probe.graded?.marks[i]
              const name = 'C' + (criteria.indexOf(c) + 1)
              return (
                <div key={c.id}>
                  <div className="ca-rating">
                    <div>
                      <small>
                        {name} · {c.importance}
                      </small>
                      <p>{c.text}</p>
                    </div>
                    {update ? (
                      <select
                        aria-label={'Human rating ' + name}
                        value={probe.votes[i] ?? ''}
                        onChange={(e) => {
                          const votes = add.map((_, index) =>
                            index === i
                              ? ((e.target.value || null) as Probe['votes'][number])
                              : (probe.votes[index] ?? null),
                          )
                          update({ ...probe, votes })
                        }}
                      >
                        <option value="">Unrated</option>
                        <option value="pass">Pass</option>
                        <option value="fail">Fail</option>
                        <option value="unclear">Unclear</option>
                      </select>
                    ) : (
                      <small>Human · {probe.votes[i] ?? 'Unrated'}</small>
                    )}
                  </div>
                  {mark && (
                    <p className="ca-judge">
                      <b>Judge · {mark.verdict}</b> {mark.rationale}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        )}
        {probe.graded ? (
          <small>
            Graded by {probe.graded.receipt.model} ·{' '}
            <Outcome probe={probe} criteria={criteria} judge />
          </small>
        ) : (
          payload &&
          update &&
          canGrade && (
            <div className="ca-ask">
              <AIAction
                operation="judge"
                label="Grade answer"
                payload={payload}
                onResult={(r) => {
                  try {
                    update({ ...probe, graded: readGrade(r, payload) })
                    setError('')
                  } catch (e) {
                    setError((e as Error).message)
                  }
                }}
              />
              <small>
                Only this answer, the prompt and Add criteria go to the judge. The expected result
                stays hidden.
              </small>
            </div>
          )
        )}
        <Outcome probe={probe} criteria={criteria} />
        <ErrorBox error={error} />
      </div>
    </details>
  )
}

export function CriticTests({
  q,
  rule,
  quotes,
  probes,
  change,
  draft,
  target,
  type,
  allowJudge,
}: {
  q: Question
  rule: string
  quotes: string[]
  probes: Probe[]
  change: (ps: Probe[]) => void
  draft: string
  target: number | null
  type: (s: string, target: number | null) => void
  allowJudge: boolean
}) {
  const [expected, setExpected] = useState<Probe['expected'] | ''>(draft ? '' : 'reject')
  const [open, toggle] = useState(!probes.length || !!draft)
  const [local, showLocal] = useState(false)
  const response = useRef<HTMLTextAreaElement>(null)
  return (
    <>
      <p className="hint">
        These synthetic tests check Add criteria only. Full credit here means every Add criterion
        passed. A scoring v2 benchmark can still apply Deduct penalties.
      </p>
      {!addCriteria(q.criteria).length && (
        <div className="warning">This diagnostic needs at least one Add criterion.</div>
      )}
      {!allowJudge && (
        <div className="warning">
          Check the suspected answer leak before model grading. Manual ratings are available here.
        </div>
      )}
      {scoringVersion() === '2' && (
        <details className="ca-setup ca-variants" onToggle={() => showLocal(true)}>
          <summary>Generate local variants · no model call</summary>
          {local && (
            <CriticVariants
              q={q}
              rule={rule}
              quotes={quotes}
              occupied={!!draft.trim()}
              choose={(text, index) => {
                toggle(true)
                type(text, index)
                setExpected('')
                requestAnimationFrame(() => response.current?.focus())
              }}
            />
          )}
        </details>
      )}
      <div className="ca-box">
        {probes.map((probe, i) => (
          <TestCase
            key={i}
            initiallyOpen={i === 0}
            probe={probe}
            criteria={q.criteria}
            question={allowJudge ? q : undefined}
            update={(next) => change(probes.map((p, index) => (i === index ? next : p)))}
          />
        ))}
        {open ? (
          <div className="ca-body">
            <label>
              Test answer
              <textarea
                ref={response}
                rows={4}
                value={draft}
                maxLength={16000}
                onChange={(e) => type(e.target.value, e.target.value.trim() ? target : null)}
                placeholder="Enter a hypothetical response without the answer key."
              />
            </label>
            {target !== null && q.criteria[target] && (
              <small>
                Local variant · C{target + 1} · {q.criteria[target].scoring} · {q.criteria[target].id}
              </small>
            )}
            <div className="ca-ask">
              <select
                aria-label="Expected result"
                value={expected}
                onChange={(e) => setExpected(e.target.value as Probe['expected'])}
              >
                <option value="" disabled>
                  Choose a hypothesis…
                </option>
                <option value="reject">Should lose points</option>
                <option value="accept">Should earn full credit</option>
              </select>
              <button
                type="button"
                className="btn"
                disabled={!draft.trim() || !expected}
                onClick={() => {
                  if (!expected) return
                  change([
                    freshProbe({
                      kind: 'manual',
                      answer: draft.trim(),
                      expected,
                      reason: '',
                      criterionIndex: target,
                    }),
                    ...probes,
                  ])
                  type('', null)
                  toggle(false)
                }}
              >
                Add test answer
              </button>
            </div>
          </div>
        ) : (
          <button className="btn small" type="button" onClick={() => toggle(true)}>
            Write a test answer
          </button>
        )}
      </div>
      <small>
        Add criteria earn 3, 2 or 1 point by importance. Unclear ratings need review. These tests
        stay out of benchmark scores.
      </small>
    </>
  )
}
