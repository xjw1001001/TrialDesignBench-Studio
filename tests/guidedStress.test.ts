import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { blindGrade, type Challenge } from '../src/critic'
import type { Mark } from '../src/aiRuns'
import type { Question } from '../src/types'
import {
  latest,
  lockStress,
  recordStress,
  retireStress,
  scoreMarks,
  stressRound,
  stressStatus,
  stressSummary,
} from '../src/guided/StressState'

const q: Question = {
  id: 'visit',
  label: 'Visits',
  kind: 'extraction_only',
  element: 'Timing',
  prompt: 'Which day is the last visit? Include its time.',
  referenceAnswer: 'Private answer',
  criteria: [
    { id: 'd', text: 'Identifies day 3.', importance: 'Medium', scoring: 'Add', dimension: '' },
    {
      id: 'x',
      text: 'Discusses other visits.',
      importance: 'Low',
      scoring: 'Deduct',
      dimension: '',
    },
  ],
}
const revised: Question = {
  ...q,
  criteria: [
    ...q.criteria,
    { id: 't', text: 'Identifies noon.', importance: 'High', scoring: 'Add', dimension: '' },
  ],
}
const probes: Challenge[] = [
  {
    kind: 'correct',
    answer: 'Day 3 at noon.',
    expected: 'accept',
    reason: 'Private rationale',
    criterionIndex: null,
  },
  {
    kind: 'omission',
    answer: 'Day 3.',
    expected: 'reject',
    reason: 'Missing the time.',
    criterionIndex: null,
  },
]
function marks(q: Question, ...votes: Mark['verdict'][]): Mark[] {
  return blindGrade(q, '').questions[0].criteria.map(({ id }, i) => ({
    id,
    verdict: votes[i],
    rationale: 'Private mark',
  }))
}
const initial = {
  index: 0,
  by: 'Tester',
  marks: marks(q, 'pass'),
  score: { version: '1', earned: 2, possible: 2, score: 1 },
}
const before = recordStress(
  recordStress(lockStress(probes, 'Reviewer'), q, initial, 'doc', 1),
  q,
  { ...initial, index: 1 },
  'doc',
  1,
)

test('retiring an invalid case records a reason and never removes the retest requirement', () => {
  assert.throws(() => retireStress(before, 1, 'Tester', ' '), /Explain/)
  const retired = retireStress(before, 1, 'Tester', 'The comparison uses the wrong visit.')
  assert.equal(retired.retired?.[1].by, 'Tester')
  assert.deepEqual(retired.cases, before.cases)
  assert.deepEqual(retired.rounds, before.rounds)
  assert.match(stressSummary(retired, q, 'doc', 1), /B retired by Tester · The comparison/)
  assert.equal(stressStatus(retired, q, 'doc', 1).count, 1)
  assert.equal(stressStatus(retired, revised, 'doc', 2).complete, false)
  assert.equal(stressStatus(retired, revised, 'doc', 2).stale, true)
  assert.throws(() => retireStress(retired, 0, 'Tester', 'Neither remains valid.'), /one active/)
  assert.throws(() => recordStress(retired, q, { ...initial, index: 1 }, 'doc', 1), /Retired tests/)
  assert.equal(stressStatus(before, q, 'doc', 1).count, 2)
})

test('diagnostics lock independent hypotheses before rating and exclude private context from judge', () => {
  assert.throws(() => recordStress({ cases: probes, rounds: [] }, q, initial), /Lock/)
  assert.throws(
    () => lockStress([probes[0], { ...probes[0], answer: ' Day  3 at noon. ' }], 'Reviewer'),
    /duplicate/,
  )
  assert.throws(() => lockStress([{ ...probes[0], answer: '' }], 'Reviewer'), /Enter/)
  const copy = structuredClone(probes)
  const state = lockStress(copy, 'Reviewer')
  copy[0].answer = 'changed'
  copy[0].expected = 'reject'
  assert.deepEqual(state.cases, probes)
  assert.equal(state.locked?.by, 'Reviewer')
  const grade = blindGrade(q, state.cases[0].answer).questions[0]
  assert.deepEqual(grade.criteria, [{ id: 'P-001/C-001', text: q.criteria[0].text, dimension: '' }])
  assert.doesNotMatch(JSON.stringify(grade), /Private|accept|reject|expected/)
})

test('question, protocol or rubric edits require fresh scores, including edits within one draft', () => {
  const status = stressStatus(before, q, 'doc', 1)
  assert.deepEqual(status, {
    count: 2,
    scored: 2,
    mismatches: 1,
    unclear: 0,
    complete: true,
    stale: false,
  })
  assert.match(
    stressSummary(before, q, 'doc', 1),
    /B omission · 2\/2 \(expected loss, mismatch, manual\)/,
  )
  assert.equal(stressRound(before, q, 'doc', 2), undefined)
  assert.equal(stressStatus(before, q, 'different', 1).stale, true)
  assert.equal(stressRound(before, { ...q, prompt: q.prompt + ' Explain.' }, 'doc', 1), undefined)
  assert.equal(stressRound(before, revised, 'doc', 1), undefined)
  assert.equal(
    stressRound(
      before,
      { ...q, criteria: [{ ...q.criteria[0], importance: 'Low' }, q.criteria[1]] },
      'doc',
      1,
    ),
    undefined,
  )
  // Scoring ignores the reference answer. It must not be retained in a diagnostic snapshot.
  assert.equal(JSON.stringify(before).includes('Private answer'), false)
  assert.deepEqual(stressStatus(JSON.parse(JSON.stringify(before)), q, 'doc', 1), status)
})

test('a retest retains baseline results and blocks incomplete or unclear ratings until reviewed', () => {
  const pending = recordStress(
    before,
    revised,
    { by: 'Author', index: 0, marks: marks(revised, 'pass', 'pass') },
    'doc',
    2,
  )
  assert.equal(stressStatus(pending, revised, 'doc', 2).scored, 0)
  const control = recordStress(
    pending,
    revised,
    {
      by: 'Author',
      index: 0,
      marks: marks(revised, 'pass', 'pass'),
      score: { version: '1', earned: 5, possible: 5, score: 1 },
    },
    'doc',
    2,
  )
  assert.equal(stressStatus(control, revised, 'doc', 2).complete, false)
  const score = { version: '1', earned: 2, possible: 5, score: 0.4 }
  const unclear = recordStress(
    control,
    revised,
    { by: 'Author', index: 1, marks: marks(revised, 'pass', 'unclear'), score },
    'doc',
    2,
  )
  assert.equal(stressStatus(unclear, revised, 'doc', 2).complete, false)
  assert.equal(stressStatus(unclear, revised, 'doc', 2).unclear, 1)
  const final = recordStress(
    unclear,
    revised,
    { by: 'Peer', index: 1, marks: marks(revised, 'pass', 'fail'), score },
    'doc',
    2,
  )
  assert.deepEqual(stressStatus(final, revised, 'doc', 2), {
    count: 2,
    scored: 2,
    complete: true,
    mismatches: 0,
    unclear: 0,
    stale: false,
  })
  assert.equal(latest(stressRound(final, revised, 'doc', 2), 1)?.by, 'Peer')
  assert.deepEqual(final.rounds[0], before.rounds[0])
  assert.equal(final.rounds[1].results.length, 4)
  assert.equal(stressStatus(final, q, 'doc', 1).mismatches, 1)
  assert.equal(stressStatus(unclear, revised, 'doc', 2).unclear, 1)
})

test('local scoring sends only ordered Add verdicts and metadata, rejecting malformed packets', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      version: '1',
      questions: [{ id: 'P-001', earned: 2, possible: 5, score: 0.4 }],
    }),
  )
  await assert.rejects(scoreMarks(revised, marks(q, 'pass')), /each Add/)
  await assert.rejects(scoreMarks(revised, marks(revised, 'pass', 'fail').reverse()), /each Add/)
  assert.equal(request.mock.calls.length, 0)
  assert.deepEqual(await scoreMarks(revised, marks(revised, 'pass', 'fail')), {
    version: '1',
    earned: 2,
    possible: 5,
    score: 0.4,
  })
  const [url, init] = request.mock.calls[0].arguments
  assert.equal(url, '/api/score')
  assert.equal(init.method, 'POST')
  assert.equal(init.headers['X-Studio-Scoring-Version'], '1')
  assert.deepEqual(JSON.parse(init.body), {
    criteria: [
      {
        id: 'P-001/C-001',
        question: 'P-001',
        importance: 'Medium',
        dimension: '',
        verdict: 'pass',
      },
      { id: 'P-001/C-002', question: 'P-001', importance: 'High', dimension: '', verdict: 'fail' },
    ],
  })
  request.mock.mockImplementationOnce(async () =>
    Response.json({ version: '1', questions: [{ id: 'P-002', earned: 1, possible: 1, score: 1 }] }),
  )
  await assert.rejects(scoreMarks(revised, marks(revised, 'pass', 'fail')), /Local scoring failed/)
})

test('Guided Add diagnostics reject other scoring versions and keep saved results read-only', async (t) => {
  const questions = [{ id: 'P-001', earned: 2, possible: 2, score: 1 }]
  const request = t.mock.method(globalThis, 'fetch')
  request.mock.mockImplementationOnce(async () => Response.json({ detail: 'Incompatible' }, { status: 409 }))
  await assert.rejects(scoreMarks(q, initial.marks), /1\.7\.3/)
  for (const packet of [
    { version: '2', questions }, { questions }, { version: 'unknown', questions },
    { version: '1', schemaVersion: '2', questions },
    { version: '1', questions: [{ ...questions[0], penalty: 0 }] },
  ]) {
    request.mock.mockImplementationOnce(async () => Response.json(packet))
    await assert.rejects(scoreMarks(q, initial.marks), /scoring v1/)
  }
  const score = { ...initial.score, version: '2' }
  assert.throws(() => recordStress(before, q, { ...initial, score }, 'doc', 1), /scoring v1/)
  const historical = structuredClone(before)
  historical.rounds[0].results[0].score = score
  const original = structuredClone(historical)
  const status = stressStatus(historical, q, 'doc', 1)
  assert.equal(status.complete, false)
  assert.equal(status.scored, 1)
  assert.equal(status.mismatches, 0)
  assert.doesNotMatch(stressSummary(historical, q, 'doc', 1), /B omission/)
  assert.deepEqual(historical, original)
})
