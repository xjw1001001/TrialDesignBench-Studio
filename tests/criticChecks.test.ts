import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { criticChecks } from '../src/criticChecks'
import { setScoringVersion } from '../src/scoringVersion'
import type { Content, Criterion, Decision, Question, Trial } from '../src/types'

const quote = 'Study days 5 to 9 are eligible, including both endpoints.'
const trial: Trial = {
  id: 'synthetic',
  name: 'Synthetic',
  phase: '',
  indication: '',
  doi: '',
  title: 'Practice only',
  sourceName: 'Example',
  sourceUrl: '',
  sections: [
    { id: 'window', section: '1', page: '1', title: 'Window', text: 'Protocol. ' + quote },
  ],
}
const row = (text: string, dimension = '', scoring: Criterion['scoring'] = 'Add'): Criterion => ({
  id: text,
  text,
  dimension,
  scoring,
  importance: 'Medium',
})
const q: Question = {
  id: 'visit',
  kind: 'extraction_only',
  label: 'Eligibility',
  element: 'Visit timing',
  prompt: 'An observation occurs on day 9. Is it eligible? Explain why.',
  criteria: [row('Accepts the day 9 observation.'), row('Explains that both endpoints count.')],
  referenceAnswer: 'Yes. Day 9 is the last day, and the window includes both endpoints.',
}
const d: Content = {
  title: 'Visit window',
  rule: quote,
  scope: 'Study visits',
  category: 'Other',
  exceptions: '',
  questions: [q],
  evidence: [{ sectionId: 'window', quote }],
}
const check = (
  question: Partial<Question> = {},
  decision: Partial<Content> = {},
  source: Partial<Trial> = {},
) => criticChecks({ ...q, ...question }, { ...d, ...decision }, { ...trial, ...source })

test('a supported synthetic question is clean and the scan preserves all input', () => {
  const snapshot = structuredClone({ q, d, trial })
  assert.deepEqual(check(), [])
  assert.deepEqual({ q, d, trial }, snapshot)
})

test('ignored penalties and missing dimensions cannot supply a scored derivation check', () => {
  const question: Question = {
    ...q,
    kind: 'derivation_required',
    criteria: [
      row('Identifies the upper bound.', 'Inputs used'),
      row('Ignores the supplied rule.', 'Method', 'Deduct'),
      row('TBD', 'Calculated value'),
    ],
  }
  const original = structuredClone(question)
  const findings = check(question)
  assert.equal(findings.find((f) => f.issue.includes('Deduct'))?.criterionIndex, 1)
  assert.match(
    findings.find((f) => f.issue.includes('Missing Add'))!.issue,
    /Method, Calculated value/,
  )
  assert.equal(findings.find((f) => f.issue.includes('usable wording'))?.criterionIndex, 2)
  assert.deepEqual(question, original)
  assert.deepEqual(
    check({
      ...question,
      criteria: [
        question.criteria[0],
        row('Applies inclusive limits.', 'Method'),
        row('Reports day 9.', 'Calculated value'),
      ],
    }),
    [],
  )
  assert.ok(
    check({ criteria: [row('Rejects day 9.', '', 'Deduct')] }).some((f) =>
      f.issue.includes('No usable Add'),
    ),
  )
  assert.ok(
    check({ kind: 'derivation_required' }).some((f) => f.issue.includes('invalid derivation')),
  )
})

test('v2 treats penalties as supported without counting them as available credit', (t) => {
  t.after(() => setScoringVersion('1'))
  setScoringVersion('2')
  const penalty = row('Invents a visit.', '', 'Deduct')
  assert.deepEqual(check({ criteria: [penalty, ...q.criteria] }), [])
  assert.ok(check({ criteria: [penalty] }).some((finding) => finding.issue.includes('No usable Add')))
})

test('custom design elements respect the same category fallback as Studio', () => {
  assert.match(check({ element: 'Others' })[0].issue, /Others/)
  assert.deepEqual(check({ element: 'Others' }, { category: 'Visit timing' }), [])
  assert.deepEqual(check({ element: 'Safety' }), [])
})

test('a missing requested clause is a hint, not a claim about study facts', () => {
  const prompt =
    'Which rules apply to new anti-cancer therapy, loss to follow-up, and end of observation?'
  const criteria = [
    row('Describes the rule for subsequent treatment.'),
    row('Describes end of observation.'),
  ]
  const findings = check({ prompt, criteria })
  assert.equal(findings.length, 1)
  assert.equal(findings[0].category, 'coverage')
  assert.equal(findings[0].severity, 'medium')
  assert.match(findings[0].issue, /loss to follow-up/)
  assert.equal(findings[0].criterionIndex, null)
  assert.deepEqual(check({ prompt, criteria: [...criteria, row('States the LTFU rule.')] }), [])
  assert.ok(
    check({ prompt, criteria: [...criteria, row('Misses the LTFU rule.', '', 'Deduct')] }).some(
      (f) => f.category === 'coverage',
    ),
  )
  assert.deepEqual(
    check({
      prompt: 'Suppose a new anticancer therapy began on day 10. Which visit was eligible?',
    }),
    [],
  )
  assert.deepEqual(
    check({ prompt: 'Do not discuss loss to follow-up. Which visit is eligible?' }),
    [],
  )
})

test('targeted terms allow synonyms and do not treat private answers as scoring criteria', () => {
  const prompt = 'Describe the DMC arrangement and cite the source.'
  const criteria = [row('Describes the committee role.')]
  assert.match(check({ prompt, criteria, referenceAnswer: 'See page 1.' })[0].issue, /citation/)
  assert.deepEqual(check({ prompt, criteria: [...criteria, row('Identifies section 1.')] }), [])
  assert.match(check({ prompt: 'Which estimands are requested?' })[0].issue, /estimands/)
})

test('missing, stale and unavailable citations have different outcomes', () => {
  const missing = check({}, { rule: 'TBD', scope: '', evidence: [] })
  assert.equal(missing.length, 1)
  assert.match(missing[0].issue, /decision rule.*scope.*source passage/)
  const stale = check(
    {},
    { evidence: [...d.evidence, { sectionId: 'window', quote: quote.replace('9', '11') }] },
  )
  assert.equal(stale[0].sourceIndex, 1)
  assert.equal(stale[0].severity, 'high')
  assert.equal(stale[0].quote, '')
  assert.match(stale[0].issue, /exactly match/)
  const legacy = check(
    {},
    { evidence: [{ sectionId: 'page-7', quote }] },
    { sourceUrl: 'https://example.test/public.pdf' },
  )
  assert.equal(legacy[0].severity, 'low')
  assert.match(legacy[0].suggestion, /original PDF/)
  assert.equal(check({}, { evidence: [{ sectionId: 'window', quote: '' }] })[0].severity, 'high')
  assert.match(
    check({ aiSource: { id: 'draft', model: 'mock', time: '', evidenceIndex: null } })[0].issue,
    /lost its evidence link/,
  )
})

test('leakage checks avoid echoing private text and ignore incidental short overlap', () => {
  const prompt = q.prompt + '\n' + q.referenceAnswer
  const findings = check({ prompt })
  assert.equal(findings[0].category, 'leakage')
  assert.ok(!JSON.stringify(findings).includes(q.referenceAnswer!))
  assert.deepEqual(check({ referenceAnswer: 'day 9' }), [])
  assert.ok(
    check({ prompt: q.prompt + '\nAnswer key: Yes.' }).some((f) => f.category === 'leakage'),
  )
})

test('duplicate prompts are scoped to other items in this project and trial', () => {
  const current: Decision = {
    ...d,
    id: 'one',
    trialId: trial.id,
    projectId: 'team',
    status: 'draft',
    revision: 1,
    author: 'demo',
    updated: '',
    history: [],
  }
  const other = {
    ...current,
    id: 'two',
    questions: [{ ...q, id: 'copy', prompt: '  ' + q.prompt.toUpperCase() }],
  }
  const peers = [structuredClone(current), { ...other, trialId: 'a' }, { ...other, projectId: 'b' }]
  assert.deepEqual(criticChecks(q, current, trial, peers), [])
  assert.equal(criticChecks(q, current, trial, [...peers, other])[0].category, 'redundancy')
  assert.equal(check({}, { questions: [q, ...other.questions] })[0].category, 'redundancy')
})

test('ambiguous and repeated scoring rows keep their original indices', () => {
  const findings = check({
    criteria: [
      q.criteria[0],
      row('The answer is appropriate.'),
      row('  Accepts   the day 9 observation.'),
    ],
  })
  assert.equal(findings.find((f) => f.category === 'ambiguity')?.criterionIndex, 1)
  assert.equal(findings.find((f) => f.category === 'redundancy')?.criterionIndex, 2)
})
