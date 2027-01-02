import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { AIResult, Receipt } from '../src/ai'
import {
  addCriteria,
  blindGrade,
  blocked,
  criticPayload,
  freshProbe,
  readCritique,
  readGrade,
  recordCritique,
  reviewKeys,
  testScore,
  verified,
  type Challenge,
  type CriticReport,
  type Probe,
} from '../src/critic'
import type { CriticFinding } from '../src/criticChecks'
import { setScoringVersion } from '../src/scoringVersion'
import type { Decision, Question, Studio, Trial } from '../src/types'

const quote = 'Visits on days 3 through 6 are eligible, including both endpoints.'
const trial: Trial = {
  id: 'private-study',
  name: 'Private title',
  title: 'Synthetic trial',
  phase: '',
  indication: '',
  doi: '',
  sourceName: 'private.txt',
  sourceUrl: '',
  sections: [
    {
      id: 'p1',
      page: '1',
      section: '1',
      title: 'Visit timing',
      text: quote + ' Extra private material.',
    },
    { id: 'p2', page: '2', section: '2', title: 'Other', text: 'A separate unselected excerpt.' },
  ],
}
const q: Question = {
  id: 'private-item',
  label: 'Private label',
  prompt: 'Is day 6 eligible? Explain the rule.',
  kind: 'extraction_only',
  element: 'Visit window',
  referenceAnswer: 'Private key only.',
  criteria: [
    { id: 'first', text: 'Accepts day 6.', dimension: '', importance: 'High', scoring: 'Add' },
    {
      id: 'second',
      text: 'Invents an exception.',
      dimension: '',
      importance: 'Medium',
      scoring: 'Deduct',
    },
    {
      id: 'third',
      text: 'Explains the inclusive boundary.',
      dimension: '',
      importance: 'Low',
      scoring: 'Add',
    },
  ],
}
const decision: Decision = {
  id: 'private-decision',
  trialId: trial.id,
  projectId: 'a',
  status: 'draft',
  revision: 3,
  author: 'Private author',
  updated: '',
  history: [],
  questions: [q],
  title: 'Visit eligibility',
  category: 'Other',
  scope: 'Private scope',
  rule: 'Both boundary days count.',
  exceptions: 'Private exceptions',
  evidence: [
    { sectionId: 'p1', quote, aiSource: { id: 'private-origin', model: 'example', time: '' } },
    { sectionId: 'p2', quote: trial.sections[1].text },
  ],
}
const selected = [
  { sectionId: 'p2', quote }, // Correct text, wrong section.
  { sectionId: 'p1', quote: '   ' },
  { sectionId: 'p1', quote: 'Visits on days 3 through 7 are eligible.' },
  { sectionId: 'p1', quote: '' },
  { sectionId: 'missing', quote },
  decision.evidence[0],
]
const input = criticPayload(q, decision, trial, selected)
const finding: CriticFinding = {
  category: 'coverage',
  severity: 'medium',
  issue: 'Does the rubric check the reason?',
  suggestion: 'Check the response for an explanation.',
  criterionIndex: 2,
  sourceIndex: 0,
  quote: 'including both endpoints',
}
const challenges: Challenge[] = [
  {
    kind: 'correct',
    answer: 'Yes. The last day counts.',
    reason: 'Complete.',
    expected: 'accept',
    criterionIndex: null,
  },
  {
    kind: 'alternative',
    answer: 'Eligible because day 6 is included.',
    reason: 'Same rule.',
    expected: 'accept',
    criterionIndex: 2,
  },
  {
    kind: 'omission',
    answer: 'Yes.',
    reason: 'No explanation.',
    expected: 'reject',
    criterionIndex: 2,
  },
  {
    kind: 'mistake',
    answer: 'No, the upper bound is excluded.',
    reason: 'Wrong boundary.',
    expected: 'reject',
    criterionIndex: 0,
  },
]
function result(
  operation: Receipt['operation'],
  value: unknown,
  status: Receipt['status'] = 'completed',
): AIResult {
  return {
    value,
    receipt: {
      operation,
      status,
      id: 'fake',
      time: '2026-01-01',
      model: 'offline',
      requestedModel: 'offline',
      host: 'demo.invalid',
      inputTokens: null,
      outputTokens: null,
      elapsedMs: 0,
      requestHash: 'example',
    },
  }
}
const critique = { findings: [finding], challenges }
const verdicts = [
  { id: 'P-001/C-001', verdict: 'pass', rationale: 'Accepts day 6.' },
  { id: 'P-001/C-002', verdict: 'fail', rationale: 'The answer omits the rule.' },
]
const item = blindGrade(q, challenges[2].answer)

test('the critic receives only verified selections and allowed question fields', () => {
  assert.deepEqual(verified(trial, selected), [decision.evidence[0]])
  assert.deepEqual(input, {
    prompt: q.prompt,
    kind: q.kind,
    rule: decision.rule,
    evidence: [quote],
    criteria: q.criteria.map(({ text, dimension, importance, scoring }) => ({
      text,
      dimension,
      importance,
      scoring,
    })),
  })
  assert.doesNotMatch(JSON.stringify(input), /private|unselected|origin/i)
  assert.deepEqual(criticPayload(q, decision, trial, []).evidence, [])
  assert.deepEqual(criticPayload(q, decision, { ...trial, sections: [] }, selected).evidence, [])
})

test('preview limits admit a structural review but reject blank questions, rows and oversized requests', () => {
  assert.equal(blocked({ ...input, evidence: [] }), '')
  assert.equal(blocked({ ...input, evidence: ['a'.repeat(30000)] }), '')
  for (const patch of [
    { prompt: ' ' },
    { criteria: [] },
    { criteria: [{ ...input.criteria[0], text: '\t' }] },
    { evidence: Array(13).fill(quote) },
    { evidence: ['a'.repeat(30000), 'b'] },
    { criteria: Array(81).fill(input.criteria[0]) },
    { criteria: Array(10).fill({ ...input.criteria[0], text: 'x'.repeat(8001) }) },
  ])
    assert.ok(blocked({ ...input, ...patch }))
})

test('a critique binds quotes and all four distinct challenges to the submitted item', () => {
  const r = result('critic', critique)
  assert.deepEqual(readCritique(r, input), { ...critique, receipt: r.receipt })
  const empty = { ...input, evidence: [] }
  const only = { findings: [{ ...finding, sourceIndex: null, quote: '' }], challenges: [] }
  assert.deepEqual(readCritique(result('critic', only), empty).challenges, [])
  assert.throws(() => readCritique(result('critic', { ...only, challenges }), empty))
  assert.throws(() => readCritique(result('critic', only), input))
  assert.throws(() => readCritique(result('judge', critique), input))
  assert.throws(() => readCritique(result('critic', critique, 'failed'), input))
})

test('a stale criterion index or invented source quote invalidates the whole response', () => {
  for (const patch of [
    { criterionIndex: 3 },
    { criterionIndex: -1 },
    { criterionIndex: 0.5 },
    { sourceIndex: 1 },
    { sourceIndex: -1 },
    { sourceIndex: null },
    { quote: 'Contains day 7' },
    { quote: ' ' },
    { quote: 'Including both endpoints' },
    { issue: '' },
    { suggestion: ' ' },
    { severity: 'fatal' },
    { category: 'custom' },
  ])
    assert.throws(() =>
      readCritique(result('critic', { findings: [{ ...finding, ...patch }], challenges }), input),
    )
  assert.throws(() =>
    readCritique(result('critic', { ...critique, findings: Array(9).fill(finding) }), input),
  )
})

test('challenge kind, answer, expected outcome and target must be coherent', () => {
  for (const patch of [
    { kind: 'alternative' },
    { kind: 'manual' },
    { answer: ' YES. ' },
    { answer: '' },
    { reason: '\n' },
    { expected: 'reject' },
    { criterionIndex: 3 },
  ]) {
    const changed = [{ ...challenges[0], ...patch }, ...challenges.slice(1)]
    assert.throws(() => readCritique(result('critic', { ...critique, challenges: changed }), input))
  }
  assert.throws(() =>
    readCritique(result('critic', { ...critique, challenges: challenges.slice(0, 3) }), input),
  )
})

test('the critic rejects a repeated prompt, equivalent answers and malformed non-text responses', () => {
  for (const answer of [
    q.prompt,
    '  IS DAY ６   ELIGIBLE?\nExplain the rule. ',
    'eligible   because day ６ is included.',
    5,
    null,
    {},
  ]) {
    const changed = [{ ...challenges[0], answer }, ...challenges.slice(1)]
    assert.throws(
      () => readCritique(result('critic', { ...critique, challenges: changed }), input),
      /critique did not match/,
    )
  }
})

test('blind grading uses fresh contiguous IDs, with no expected outcome, answer key, weights or penalty', () => {
  assert.deepEqual(addCriteria(q.criteria), [q.criteria[0], q.criteria[2]])
  assert.deepEqual(item, {
    questions: [
      {
        id: 'P-001',
        prompt: q.prompt,
        answer: 'Yes.',
        code: '',
        criteria: [
          { id: 'P-001/C-001', text: q.criteria[0].text, dimension: '' },
          { id: 'P-001/C-002', text: q.criteria[2].text, dimension: '' },
        ],
      },
    ],
  })
  assert.doesNotMatch(JSON.stringify(item), /private|reject|exception|High|Low|omission|rationale/i)
})

test('judgment must cover each anonymous scored criterion exactly once and returns in rubric order', () => {
  const r = result('judge', { verdicts: [...verdicts].reverse() })
  assert.deepEqual(readGrade(r, item), { receipt: r.receipt, marks: verdicts })
  for (const bad of [
    [],
    [verdicts[0]],
    [verdicts[0], verdicts[0]],
    [...verdicts, verdicts[0]],
    [{ ...verdicts[0], id: 'first' }, verdicts[1]],
    [verdicts[0], { ...verdicts[1], verdict: 'error' }],
    [verdicts[0], { ...verdicts[1], rationale: ' ' }],
  ])
    assert.throws(() => readGrade(result('judge', { verdicts: bad }), item))
  assert.throws(() => readGrade(result('critic', { verdicts }), item))
  assert.throws(() => readGrade(result('judge', { verdicts }, 'failed'), item))
  assert.throws(() =>
    readGrade(result('judge', { verdicts: [] }), blindGrade({ ...q, criteria: [] }, 'Yes.')),
  )
})

test('weighted full credit is checked in both directions, incomplete and uncertain grades stay unresolved', () => {
  assert.equal(testScore(q.criteria, ['pass', null], 'accept'), null)
  assert.equal(testScore(q.criteria, ['pass'], 'reject'), null)
  assert.equal(testScore([q.criteria[1]], [], 'reject'), null)
  assert.equal(testScore(q.criteria, ['pass', 'unclear'], 'reject')?.points, '')
  const lost = testScore(q.criteria, ['pass', 'fail'], 'accept')
  assert.equal(lost?.points, '3 / 4')
  assert.equal(lost?.mismatch, true)
  assert.equal(testScore(q.criteria, ['pass', 'fail'], 'reject')?.mismatch, false)
  assert.equal(testScore(q.criteria, ['pass', 'pass'], 'accept')?.mismatch, false)
  const gap = testScore(q.criteria, ['pass', 'pass'], 'reject')
  assert.equal(gap?.points, '4 / 4')
  assert.equal(gap?.mismatch, true)
})

test('Critic keeps unversioned Add-only diagnostics and their original mark positions under v2', (t) => {
  const probe: Probe = {
    ...freshProbe(challenges[2]),
    votes: ['pass', 'fail'],
    graded: readGrade(result('judge', { verdicts }), item),
  }
  const snapshot = structuredClone(probe)
  const prior = testScore(q.criteria, probe.votes, probe.expected)
  setScoringVersion('2')
  t.after(() => setScoringVersion('1'))
  assert.deepEqual(blindGrade(q, 'Yes.'), item)
  assert.deepEqual(testScore(q.criteria, probe.votes, probe.expected), prior)
  assert.equal(prior?.points, '3 / 4')
  assert.equal(testScore(q.criteria, ['pass', 'fail', 'pass'], 'reject'), null)
  assert.deepEqual(probe, snapshot)
})

test('task identity allows a rescore after a rubric revision but not a change of prompt or source', async () => {
  const before = await reviewKeys(trial, decision, q)
  assert.deepEqual(await reviewKeys(structuredClone(trial), decision, structuredClone(q)), before)
  for (const after of [
    await reviewKeys(trial, { ...decision, revision: 4 }, q),
    await reviewKeys(trial, { ...decision, rule: 'Revised rule' }, q),
    await reviewKeys(trial, { ...decision, evidence: [] }, q),
    await reviewKeys(trial, decision, { ...q, referenceAnswer: 'Revised private key' }),
    await reviewKeys(trial, decision, { ...q, criteria: [...q.criteria].reverse() }),
    await reviewKeys(trial, decision, {
      ...q,
      criteria: q.criteria.map((c) => ({ ...c, importance: 'Low' })),
    }),
    await reviewKeys(trial, decision, {
      ...q,
      criteria: [{ ...q.criteria[0], text: 'A new check.' }, ...q.criteria.slice(1)],
    }),
  ]) {
    assert.equal(after.taskKey, before.taskKey)
    assert.notEqual(after.itemKey, before.itemKey)
  }
  for (const after of [
    await reviewKeys({ ...trial, sections: [{ ...trial.sections[0], text: quote }] }, decision, q),
    await reviewKeys(trial, decision, { ...q, prompt: 'Is day 7 eligible?' }),
    await reviewKeys(trial, decision, { ...q, kind: 'derivation_required' }),
    await reviewKeys(trial, decision, { ...q, id: 'different-question' }),
  ]) {
    assert.notEqual(after.taskKey, before.taskKey)
    assert.notEqual(after.itemKey, before.itemKey)
  }
})

test('retesting discards votes, prior judgments and outdated criterion positions', () => {
  const probe: Probe = {
    ...freshProbe(challenges[2]),
    votes: ['pass', 'fail'],
    graded: readGrade(result('judge', { verdicts }), item),
  }
  const before = structuredClone(probe)
  const retry = freshProbe(probe, 'r1')
  assert.deepEqual(retry, { ...challenges[2], criterionIndex: null, fromReport: 'r1', votes: [] })
  assert.equal(probe.criterionIndex, 2)
  assert.deepEqual(probe, before)
})

test('saved reports are isolated snapshots under the intended project with no change to the question or ratings', async () => {
  const project = { id: 'a', name: 'Synthetic workspace', description: '', trialIds: [trial.id] }
  const state: Studio = {
    trials: [trial],
    decisions: [decision],
    projects: [project, { ...project, id: 'b' }],
    reviews: [],
  }
  const original = structuredClone(state)
  const report: CriticReport = {
    ...(await reviewKeys(trial, decision, q)),
    id: 'r1',
    time: '2026-01-01',
    user: 'Synthetic author',
    decisionId: decision.id,
    trialId: trial.id,
    questionId: q.id,
    revision: decision.revision,
    prompt: q.prompt,
    criteria: structuredClone(q.criteria),
    evidence: structuredClone(decision.evidence),
    local: [{ ...finding }],
    model: structuredClone(readCritique(result('critic', critique), input)),
    probes: [freshProbe(challenges[0])],
    note: 'Verify first.',
    action: 'investigate',
  }
  const snapshot = structuredClone(report)
  const s1 = recordCritique(state, project.id, report)
  report.note = 'Edited'
  report.probes[0].votes.push('pass')
  report.model!.challenges[0].answer = 'Edited answer'
  report.criteria[0].text = 'Edited criterion'
  report.evidence[0].quote = ''
  const s2 = recordCritique(s1, project.id, { ...report, id: 'r2' })
  assert.deepEqual(state, original)
  assert.deepEqual(s1.projects[0].criticReports, [snapshot])
  assert.deepEqual(
    s2.projects[0].criticReports?.map((r) => r.id),
    ['r2', 'r1'],
  )
  assert.deepEqual(s2.projects[0].criticReports?.[1], snapshot)
  assert.equal(s2.projects[1].criticReports, undefined)
  assert.deepEqual(s2.decisions, original.decisions)
  assert.deepEqual(s2.reviews, [])
  assert.equal(s2.calibrations, undefined)
})
