import { test } from 'node:test'
import assert from 'node:assert/strict'
import { refinementRequest, observations, matchesResults } from '../src/paper/refinement'
import type { Paper } from '../src/paper/types'

function fixture(count = 2) {
  const items = Array.from({ length: count }, (_, i) => ({ id: 'F' + i, criteria: [{ id: 'C01' }] }))
  const reviews = Object.fromEntries(
    items.map(({ id }) => [
      id,
      {
        grade: { receipt: { id: id + '-grade' } },
        score: 0.75,
        answer: { value: { answers: [{ answer: 'sample response ' + id, code: 'NEVER_EXECUTE' }] } },
        marks: { C01: { verdict: 'fail', checks: [{ verdict: 'fail', rationale: 'Missed a boundary' }] } },
        decision: { owner: 'private-user', note: 'private note' },
      },
    ]),
  )
  return { edition: { items, sapIds: ['F0'] }, reviews } as unknown as Paper
}

test('only selected results enter a test adjustment request', () => {
  const data = fixture()
  const request = refinementRequest(data, ['F0'], 'Explain the boundary.')
  assert(request.feedback)
  assert.match(request.feedback, /Missed a boundary/)
  assert.match(request.feedback, /sample response F0/)
  assert.match(request.feedback, /Explain the boundary/)
  assert.match(request.feedback, /SAP/)
  assert.doesNotMatch(request.feedback, /"scoring":/)
  assert.doesNotMatch(request.feedback, /private-user|private note|NEVER_EXECUTE|F1/)
  const rows = observations(request)!
  assert.deepEqual(
    rows.map((r) => r.id),
    ['F0'],
  )
  assert(matchesResults(rows, data.reviews))
  assert.equal(observations({ feedback: 'Please adjust the rubric' }), undefined)
  assert.equal(observations({ feedback: 'Post-test adjustments v1\nTest results\nnot JSON' }), undefined)
})

test('private adjustment feedback retains the polarity of a failed deduction', () => {
  const paper = fixture(1)
  paper.edition.items[0].criteria = [
    { id: 'C01', text: 'Invents a visit', dimension: '', importance: 'Low', scoring: 'Deduct', checks: [] },
    { id: 'C02', text: 'States the date', dimension: '', importance: 'High', scoring: 'Add', checks: [] },
  ]
  const feedback = refinementRequest(paper, ['F0']).feedback
  assert.ok(feedback)
  assert.match(feedback, /"criterion":"C01","scoring":"Deduct","verdict":"fail"/)
})

test('a changed grade or finding invalidates older choices, while unrelated grades do not', () => {
  const data = fixture()
  const rows = observations(refinementRequest(data, ['F1']))!
  data.reviews.F0.grade!.receipt.id = 'second'
  assert(matchesResults(rows, data.reviews))
  data.reviews.F1.findingId = 'finding'
  assert(!matchesResults(rows, data.reviews))
  const next = observations(refinementRequest(data, ['F1']))!
  assert(matchesResults(next, data.reviews))
  data.reviews.F1.grade!.receipt.id = 'again'
  assert(!matchesResults(next, data.reviews))
  delete data.reviews.F1.grade
  assert(!matchesResults(next, data.reviews))
  for (const ids of [[], ['F1'], ['F2'], ['F0', 'F0']]) assert(refinementRequest(data, ids).error)
})

test('long results are explicitly excerpted or rejected without silently dropping selected marks', () => {
  const data = fixture(12)
  for (const r of Object.values(data.reviews)) r.answer!.value.answers[0].answer = 'x'.repeat(12000)
  const request = refinementRequest(data, Object.keys(data.reviews))
  assert(request.feedback && request.feedback.length <= 16000)
  assert.match(request.feedback, /\[excerpt\]/)
  assert.equal(observations(request)?.length, 12)
  const many = fixture(110)
  assert(refinementRequest(many, Object.keys(many.reviews)).error)
})
