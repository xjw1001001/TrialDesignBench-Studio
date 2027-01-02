import { useState } from 'react'
import { AIAction, type Receipt } from '../ai'
import type { Mark } from '../aiRuns'
import { ErrorBox, stamp } from '../core'
import { addCriteria, readGrade, type Challenge } from '../critic'
import { scoringVersion } from '../scoringVersion'
import {
  guidedCriteria, guidedJudge, guidedPolicy, guidedScore, netPoints, validCriteria, type GuidedMark,
} from './diagnostics'
import type { Question } from '../types'
import {
  caseIssue,
  mixedStress,
  letter,
  latest,
  lockStress,
  outcome,
  recordStress,
  retireStress,
  scoreMarks,
  stressRound,
  stressStatus,
  stressSummary,
  type StressState,
} from './StressState'
import './Stress.css'

type Props = {
  q: Question
  state?: StressState
  user?: string
  change?: (state: StressState) => void
  suggestions?: Challenge[]
  protocol?: string
  revision?: number
  allowJudge?: boolean
  readOnly?: boolean
  feedback?: (text: string) => void
}
const labels = {
  correct: 'Complete answer',
  omission: 'Omission',
  mistake: 'Plausible error',
  alternative: 'Equivalent wording',
  manual: 'Other case',
}
const target = (c: Challenge) => (c.expected === 'accept' ? 'Full credit' : 'Lose points')
type Result = ReturnType<typeof latest>
const points = (r: Result, history = false) =>
  r?.score && (history || guidedScore(r.score)) ? netPoints(r.score) + '/' + r.score.possible : '—'
function comparable(a: Result, b: Result) {
  if ((a?.score && !guidedScore(a.score)) || (b?.score && !guidedScore(b.score))) return false
  return !a?.score || !b?.score || guidedPolicy(a.score) === guidedPolicy(b.score)
}
const gradeSource = (r: NonNullable<Result>) => r.receipt?.model || 'Manual'
const message = {
  mismatch: 'Unexpected score',
  match: 'As expected',
  unclear: 'Review unclear marks',
  pending: 'Unscored',
}

function Cases({
  cases,
  suggestions,
  user,
  change,
}: {
  cases: Challenge[]
  suggestions: Challenge[]
  user: string
  change: (state: StressState) => void
}) {
  function set(next: Challenge[]) {
    change({ cases: next, rounds: [] })
  }
  function edit(index: number, patch: Partial<Challenge>) {
    set(cases.map((c, i) => (i === index ? { ...c, ...patch } : c)))
  }
  const issue = caseIssue(cases)
  const fresh = Object.keys(labels).flatMap((kind) =>
    suggestions.filter((c) => c.kind === kind && !cases.some((saved) => saved.answer === c.answer)),
  )
  return (
    <>
      <p>
        Start with a complete answer. Change just one detail at a time. Predict which answers should
        lose points before checking the rubric.
      </p>
      {cases.map((c, i) => (
        <div key={i} className="wf-criterion stack">
          <div className="between">
            <b>Answer {letter(i)}</b>
            <button
              className="link"
              type="button"
              onClick={() => set(cases.filter((_, j) => j !== i))}
            >
              Remove
            </button>
          </div>
          <div className="actions">
            <label>
              Case
              <select
                value={c.kind}
                data-testid={'stress-kind-' + i}
                onChange={(e) => {
                  const kind = e.target.value as Challenge['kind']
                  edit(i, {
                    kind,
                    expected: ['correct', 'alternative'].includes(kind) ? 'accept' : 'reject',
                  })
                }}
              >
                {Object.entries(labels).map(([k, name]) => (
                  <option key={k} value={k}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Expected result
              <select
                value={c.expected}
                data-testid={'stress-expected-' + i}
                onChange={(e) => edit(i, { expected: e.target.value as Challenge['expected'] })}
              >
                <option value="accept">Full credit</option>
                <option value="reject">Lose points</option>
              </select>
            </label>
          </div>
          <textarea
            aria-label={'Synthetic answer ' + letter(i)}
            data-testid={'stress-answer-' + i}
            rows={4}
            maxLength={16000}
            value={c.answer}
            placeholder="Write a hypothetical answer."
            onChange={(e) => edit(i, { answer: e.target.value })}
          />
          {c.reason && <small>Critic suggestion · {c.reason}</small>}
        </div>
      ))}
      <div className="actions">
        {!!fresh.length && (
          <button
            className="btn"
            data-testid="stress-suggest"
            type="button"
            onClick={() => set([...cases, ...fresh])}
          >
            Use Critic suggestions ({fresh.length})
          </button>
        )}
        <button
          className="btn"
          data-testid="stress-add"
          type="button"
          onClick={() =>
            set([
              ...cases,
              { kind: 'manual', expected: 'reject', answer: '', reason: '', criterionIndex: null },
            ])
          }
        >
          Add test answer
        </button>
        {!!cases.length && (
          <button
            className="btn brandbtn"
            type="button"
            disabled={!!issue}
            data-testid="stress-lock"
            onClick={() => change(lockStress(cases, user))}
          >
            Lock answers and expectations
          </button>
        )}
      </div>
      <small>
        {issue ||
          'Keep these answers and expectations fixed for every revision. You can edit them until the first rating.'}
      </small>
    </>
  )
}

function Grade({
  q,
  state,
  index,
  user,
  change,
  protocol,
  revision,
  allowJudge,
  current,
}: Required<Pick<Props, 'q' | 'user' | 'change'>> &
  Pick<Props, 'protocol' | 'revision' | 'allowJudge'> & {
    state: StressState
    index: number
    current: Result
  }) {
  const [error, bad] = useState('')
  const [working, wait] = useState(false)
  const [votes, set] = useState<Record<number, Mark['verdict']>>({})
  const [reason, explain] = useState('')
  const payload = guidedJudge(q, state.cases[index].answer)
  const rows = guidedCriteria(q)
  const v2 = scoringVersion() === '2'
  if (!q.prompt.trim() || !validCriteria(q))
    return <p className="warning">Complete the question and 1–80 criteria including an Add row.</p>
  async function grade(marks: GuidedMark[], receipt?: Receipt) {
    if (working) return
    wait(true)
    bad('')
    let score
    try {
      score = await scoreMarks(q, marks)
    } catch (e) {
      bad((e as Error).message)
    }
    // Retain marks if local arithmetic fails. A retry does not resend the model request.
    try {
      change(recordStress(state, q, { index, by: user, marks, receipt, score }, protocol, revision))
    } catch (e) {
      bad((e as Error).message)
    } finally {
      wait(false)
    }
  }
  const form = (
    <>
      <div className="actions">
        <AIAction
          operation="judge"
          label="Preview judge request"
          payload={payload}
          disabled={working || !allowJudge}
          onResult={(r) => {
            try {
              const { marks, receipt } = readGrade(r, payload)
              void grade(marks, receipt)
            } catch (e) {
              bad((e as Error).message)
            }
          }}
        />
        <small>
          {allowJudge
            ? 'The judge sees this answer, the question and rubric rows. Your expectations stay private.'
            : 'Check the suspected answer leak before requesting a judge.'}
        </small>
      </div>
      <details>
        <summary>{v2 && rows.some(c => c.scoring === 'Deduct')
          ? 'Rate each Add and Deduct criterion manually' : 'Rate each Add criterion manually'}</summary>
        {rows.map((c, i) => (
          <label className="wf-row" key={c.id}>
            <div>{v2 && <b>{c.scoring} · </b>}{c.text}</div>
            <select
              data-testid={'stress-vote-' + i}
              disabled={working}
              value={votes[i] ?? ''}
              onChange={(e) => set({ ...votes, [i]: e.target.value as Mark['verdict'] })}
            >
              <option value="">Unrated</option>
              <option value="pass">Pass</option>
              <option value="fail">Fail</option>
              <option value="unclear">Unclear</option>
            </select>
          </label>
        ))}
        <button
          className="btn"
          type="button"
          disabled={working || rows.some((_, i) => !votes[i])}
          onClick={() =>
            void grade(
              payload.questions[0].criteria.map(({ id }, i) => ({
                id,
                verdict: votes[i],
                rationale: 'Manual rating',
              })),
            )
          }
        >
          Score manual ratings
        </button>
      </details>
    </>
  )
  return (
    <>
      {current && !current.score ? (
        <div className="warning">
          Marks saved. Local scoring is incomplete.{' '}
          <button
            className="link"
            type="button"
            disabled={working}
            onClick={() => void grade(current.marks, current.receipt)}
          >
            Retry scoring
          </button>
        </div>
      ) : current ? (
        <details>
          <summary>Rate again · earlier ratings stay in history</summary>
          {form}
        </details>
      ) : (
        form
      )}
      {working && <small role="status">Scoring with TrialDesignBench…</small>}
      <ErrorBox error={error} />
      {!!state.rounds.length && state.cases.some((_, i) => i !== index && !state.retired?.[i]) && (
        <details>
          <summary>Is this synthetic answer invalid?</summary>
          <p>
            Retiring an answer permanently excludes it from active checks. The answer and all
            ratings stay in history.
          </p>
          <label>
            Why is this test invalid?
            <textarea rows={2} value={reason} onChange={(e) => explain(e.target.value)} />
          </label>
          <button
            type="button"
            className="btn"
            disabled={!reason.trim() || working}
            onClick={() => change(retireStress(state, index, user, reason))}
          >
            Retire answer {letter(index)}
          </button>
        </details>
      )}
    </>
  )
}

function Breakdown({
  q,
  result,
  title,
  version,
}: {
  q: Pick<Question, 'criteria'>
  result: NonNullable<Result>
  title: string
  version: '1' | '2'
}) {
  return (
    <div className="wf-criterion">
      <b>
        {title} · {points(result, true)} · {gradeSource(result)}
      </b>
      <div>
        <small>
          {result.by} · {stamp(result.at)}
          {result.score && ' · TDB scoring v' + result.score.version}
          {result.score?.version === '2' &&
            ' · Add credit ' + result.score.earned + ' · Raw penalty ' + result.score.penalty}
        </small>
      </div>
      {guidedCriteria(q, version).map((c, i) => {
        const mark = result.marks[i]
        return (
          <div className="wf-finding" key={c.id}>
            <b>
              C{q.criteria.indexOf(c) + 1} · {c.scoring} · {c.importance} · {mark?.verdict}
            </b>
            <p>{c.text}</p>
            {result.receipt && <small>{mark?.rationale}</small>}
          </div>
        )
      })}
    </div>
  )
}

export function Stress({
  q,
  state,
  change,
  user = '',
  suggestions = [],
  protocol,
  revision = 1,
  readOnly = false,
  allowJudge = true,
  feedback,
}: Props) {
  const [selected, pick] = useState(0)
  const cases = state?.cases || []
  const index = cases[selected] ? selected : 0
  const c = cases[index]
  const round = stressRound(state, q, protocol, revision)
  const version = scoringVersion()
  const mixed = mixedStress(state, round)
  const first = state?.rounds.find(r => (r.scoringVersion ?? '1') === version)
  const baseline = first !== round ? first : undefined
  const status = stressStatus(state, q, protocol, revision)
  const current = latest(round, index)
  const control = cases.findIndex((x, i) => x.kind === 'correct' && !state?.retired?.[i])
  const retired = state?.retired?.[index]
  const candidate = baseline
    ? latest(baseline, index)
    : control !== index
      ? latest(round, control)
      : undefined
  const compare = !mixed && comparable(candidate, current) ? candidate : undefined
  const canEdit = !readOnly && user.trim() && change
  const summary = stressSummary(state, q, protocol, revision)
  const missing =
    q.kind === 'derivation_required' &&
    ['Inputs used', 'Method', 'Calculated value'].filter(
      (d) => !addCriteria(q.criteria).some((item) => item.dimension === d),
    )
  const locked = state?.locked
  return (
    <section className="stack stress" data-testid="stress">
      <div className="between">
        <h3>Rubric stress test</h3>
        {!!locked && (
          <b>
            v{revision} · {status.scored}/{status.count} active cases scored · {status.mismatches}{' '}
            unexpected
          </b>
        )}
      </div>
      <small>
        Synthetic answers only. {version === '2'
          ? 'Scoring v2 awards credit for Add passes and subtracts failed Deduct rows. A Deduct pass means the fault is absent.'
          : 'Scoring v1 uses Add criteria only.'} These checks stay out of benchmark scores.
      </small>
      {missing && !!missing.length && (
        <p className="warning">
          Missing {missing.join(', ')}. You can test existing criteria here. A full derivation task
          needs all dimensions.
        </p>
      )}
      {!locked ? (
        canEdit ? (
          <Cases cases={cases} suggestions={suggestions} user={user} change={canEdit} />
        ) : (
          <p>No fixed test set for this review.</p>
        )
      ) : (
        <>
          <div className="between">
            <small>
              Locked by {locked.by} · {stamp(locked.at)}
            </small>
            {!state.rounds.length && canEdit && (
              <button type="button" className="link" onClick={() => canEdit({ cases, rounds: [] })}>
                Edit test set
              </button>
            )}
          </div>
          {mixed && <p className="warning">{summary}</p>}
          {status.stale && (
            <p className="warning">
              Retest these fixed answers on the current version. Earlier ratings are shown for
              reference only.
            </p>
          )}
          <div className="stress-list">
            <div className="stress-row">
              <span>Select an answer</span>
              <span>Expected</span>
              {baseline && <span>First · v{baseline.revision}</span>}
              <span>Now · v{revision}</span>
            </div>
            {cases.map((item, i) => {
              const result = latest(round, i)
              const earlier = latest(baseline, i)
              const check = mixed ? 'pending' : outcome(item, result)
              return (
                <button
                  key={i}
                  type="button"
                  className="stress-row"
                  data-testid={'stress-case-' + i}
                  aria-pressed={i === index}
                  onClick={() => pick(i)}
                >
                  <span>
                    <b>
                      {letter(i)} · {labels[item.kind]}
                    </b>
                    <br />
                    <small data-outcome={state.retired?.[i] ? 'retired' : check}>
                      {state.retired?.[i] ? 'Retired' : message[check]}
                    </small>
                  </span>
                  <span>{target(item)}</span>
                  {baseline && <span>{!mixed && comparable(earlier, result) ? points(earlier) : '—'}</span>}
                  <b data-testid={'stress-score-' + i}>{mixed ? '—' : points(result)}</b>
                </button>
              )
            })}
          </div>
          <div className="wf-assist">
            <b>
              {letter(index)} · {labels[c.kind]} · Expect {target(c).toLowerCase()}
            </b>
            <p>{c.answer}</p>
            {c.reason && <small>{c.reason}</small>}
            {!baseline && control >= 0 && index !== control && (
              <details>
                <summary>Compare with {letter(control)} · complete answer</summary>
                <p>{cases[control].answer}</p>
              </details>
            )}
          </div>
          {retired && (
            <p>
              Retired by {retired.by} · {stamp(retired.at)} · {retired.reason}
            </p>
          )}
          {current?.score && !guidedScore(current.score) && (
            <p className="warning">Saved score excluded. Rate again to compare results.</p>
          )}
          {!mixed && !retired && outcome(c, current) === 'mismatch' && (
            <div className="warning">
              {c.expected === 'reject'
                ? 'This answer earned full credit. Identify which required detail the rubric failed to check.'
                : 'This answer lost credit. Check the failed criteria for unsupported requirements or valid alternatives.'}
            </div>
          )}
          {!retired && canEdit && (
            <Grade
              key={JSON.stringify([index, q.prompt, q.criteria, protocol, revision])}
              {...{ q, state, index, user, protocol, revision, allowJudge, current }}
              change={canEdit}
            />
          )}
          {(compare || current) && (
            <div className="stress-compare">
              {compare && (
                <Breakdown
                  version={version}
                  q={baseline?.item || q}
                  result={compare}
                  title={
                    baseline ? 'First · v' + baseline.revision : letter(control) + ' · Complete'
                  }
                />
              )}
              {current && (
                <Breakdown version={version} q={q} result={current} title={letter(index) + ' · v' + revision} />
              )}
            </div>
          )}
          {feedback && !readOnly && !!status.scored && (
            <button type="button" className="link" onClick={() => feedback(summary)}>
              Copy results to my feedback
            </button>
          )}
          {!!state.rounds.length && (
            <details>
              <summary>Rating history · answer {letter(index)}</summary>
              {state.rounds.map((r, j) => (
                <div key={j}>
                  <small>
                    Draft {j + 1} · v{r.revision} · protocol{' '}
                    {r.protocol.slice(0, 12) || 'unversioned'}
                  </small>
                  <p>{r.item.prompt}</p>
                  {r.results
                    .filter((x) => x.index === index)
                    .map((x, k) => (
                      <Breakdown
                        key={k}
                        version={r.scoringVersion ?? '1'}
                        q={r.item}
                        result={x}
                        title={letter(index) + ' · v' + r.revision}
                      />
                    ))}
                </div>
              ))}
            </details>
          )}
        </>
      )}
    </section>
  )
}
