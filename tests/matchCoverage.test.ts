import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { coveragePayload, coverageResult } from '../src/matchCoverage'
import type { Mark } from '../src/aiRuns'

const rule = {
  title: 'Set',
  rule: 'Include randomized subjects.',
  scope: 'Efficacy',
  exceptions: '',
  evidence: ['Full analysis set'],
}
const draft = { ...rule, prompt: 'Which patients are included?', referenceAnswer: 'private answer' }
const candidate = { ...rule, prompts: ['old item'], criteria: ['private rubric'] }
const request = (n: number) => coveragePayload({ draft, candidates: Array(n).fill(candidate) })

function response(...cases: string[]) {
  const results: Record<string, Mark['verdict']> = { y: 'pass', n: 'fail', u: 'unclear' }
  const verdicts = request(cases.length).questions.flatMap((question, i) =>
    question.criteria.map(({ id }, j) => ({
      id,
      verdict: results[cases[i][j]],
      rationale: 'Checked ' + id,
    })),
  )
  return { verdicts: verdicts.reverse() }
}

test('coverage uses judge fields and excludes authoring extras and unrelated questions', () => {
  const payload = request(6)
  assert.equal(payload.questions.length, 6)
  assert.doesNotMatch(JSON.stringify(payload), /private|old item/)
  assert.deepEqual(JSON.parse(payload.questions[0].answer), rule)
  assert.ok(payload.questions[0].prompt.includes(draft.prompt))
  assert.equal(payload.questions[5].criteria[2].id, 'P-006/part')
  assert.throws(() => request(0))
  assert.throws(() => request(7))
  assert.throws(() =>
    coveragePayload({ draft: { ...draft, prompt: 'x'.repeat(16000) }, candidates: [candidate] }),
  )
})

test('one complete decision wins over partial matches regardless of verdict order', () => {
  const match = coverageResult(response('ynn', 'yyn', 'yny'), 3)
  assert.equal(match.kind, 'existing')
  assert.equal(match.confidence, 'strong')
  assert.deepEqual(match.indices, [1])
  assert.equal(match.reason, 'Checked P-002/full')
  assert.deepEqual(match.duplicates, [])
  assert.equal(coverageResult(response('yyn', 'yyn'), 2).confidence, 'possible')
})

test('distinguishes missing conditions, independent parts, unrelated and uncertain decisions', () => {
  assert.equal(coverageResult(response('ynn'), 1).kind, 'extend')
  const parts = coverageResult(response('yny', 'nnn', 'yny'), 3)
  assert.equal(parts.kind, 'multiple')
  assert.deepEqual(parts.indices, [0, 2])
  assert.equal(coverageResult(response('nnn'), 1).kind, 'new')
  for (const uncertain of ['yyy', 'unu', 'uun', 'nyn'])
    assert.equal(coverageResult(response(uncertain), 1).confidence, 'low')
})

test('unknown, missing, repeated and invalid verdicts cannot create a recommendation', () => {
  const { verdicts } = response('yyn')
  assert.throws(() => coverageResult({ verdicts: verdicts.slice(1) }, 1))
  assert.throws(() => coverageResult({ verdicts: [...verdicts, verdicts[0]] }, 1))
  assert.throws(() => coverageResult(response('abc'), 1))
  verdicts[0].id = 'P-001/wrong'
  assert.throws(() => coverageResult({ verdicts }, 1))
})
