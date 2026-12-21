import { useState } from 'react'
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
        {kindLabels[probe.kind]} · {expected}
        <Outcome probe={probe} criteria={criteria} />
        <Outcome probe={probe} criteria={criteria} judge />
      </summary>
      <div className="ca-body">
        <p className="ca-text">{probe.answer}</p>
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
  probes,
  change,
  draft,
  type,
  allowJudge,
}: {
  q: Question
  probes: Probe[]
  change: (ps: Probe[]) => void
  draft: string
  type: (s: string) => void
  allowJudge: boolean
}) {
  const [reject, setReject] = useState(true)
  const [open, toggle] = useState(!probes.length || !!draft)
  return (
    <>
      <p className="hint">
        Synthetic tests only. Try an incomplete answer that could earn full credit, or a valid
        answer phrased differently. You can rate it yourself or ask the judge.
      </p>
      {!addCriteria(q.criteria).length && (
        <div className="warning">Add a scored criterion to test the rubric.</div>
      )}
      {!allowJudge && (
        <div className="warning">
          Check the suspected answer leak before model grading. Manual ratings are available here.
        </div>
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
                rows={4}
                value={draft}
                maxLength={16000}
                onChange={(e) => type(e.target.value)}
                placeholder="Enter a hypothetical response without the answer key."
              />
            </label>
            <div className="ca-ask">
              <select
                aria-label="Expected result"
                value={reject ? 'reject' : 'accept'}
                onChange={(e) => setReject(e.target.value === 'reject')}
              >
                <option value="reject">Should lose points</option>
                <option value="accept">Should earn full credit</option>
              </select>
              <button
                type="button"
                className="btn"
                disabled={!draft.trim()}
                onClick={() => {
                  change([
                    freshProbe({
                      kind: 'manual',
                      answer: draft.trim(),
                      expected: reject ? 'reject' : 'accept',
                      reason: '',
                      criterionIndex: null,
                    }),
                    ...probes,
                  ])
                  type('')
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
        Full credit is a diagnostic target. Add criteria earn 3, 2 or 1 point by importance. Deduct
        is ignored. Unclear ratings need review. These tests stay out of benchmark scores.
      </small>
    </>
  )
}
