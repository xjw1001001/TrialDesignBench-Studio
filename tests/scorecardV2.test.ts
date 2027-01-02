import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { crosswalk, isV2Scores, scoreInput, type Compiled, type Intake, type ScoresV2 } from '../src/calibration'
import type { Decision } from '../src/types'

function preview(): ScoresV2 {
  return {
    version: '2', schemaVersion: '2', packageVersion: '1.8.0',
    revision: '1e44f0a024c29d842b143dec7ae5442df983d52f',
    weights: { High: 3, Medium: 2, Low: 1 },
    rubricPenalty: 0, mean: 0.5, dimensions: { extraction: 0.75 },
    questions: [
      { id: 'P-001', score: 1, earned: 3, possible: 3, penalty: 0,
        counts: { pass: 1, fail: 0, unclear: 0, error: 0 } },
      { id: 'P-002', score: 0, earned: 0, possible: 1, penalty: 0,
        counts: { pass: 0, fail: 0, unclear: 1, error: 0 } },
    ],
  }
}

test('v2 recognition preserves legacy scores and validates the pinned shape', () => {
  const legacy = { version: '1', mean: 0, questions: [], dimensions: {} }
  const before = structuredClone(legacy)
  assert.equal(isV2Scores(legacy), false)
  assert.deepEqual(legacy, before)
  const scores = preview()
  assert.equal(isV2Scores(scores), true)
  for (const key of Object.keys(scores)) {
    const changed = structuredClone(scores)
    Reflect.deleteProperty(changed, key)
    assert.equal(isV2Scores(changed), false, key)
  }
  for (const key of ['counts', 'penalty', 'earned', 'possible']) {
    const changed = structuredClone(scores)
    Reflect.deleteProperty(changed.questions[0], key)
    assert.equal(isV2Scores(changed), false, key)
  }
  for (const weight of [0, -1, Infinity, NaN, Number.MAX_VALUE]) {
    assert.equal(isV2Scores({ ...scores, weights: { ...scores.weights, Medium: weight } }), false)
  }
  assert.equal(isV2Scores({ ...scores, revision: 'a'.repeat(40) }), false)
  assert.equal(isV2Scores({ ...scores, mean: 0.75 }), false)
  scores.questions[0].counts.pass = -1
  assert.equal(isV2Scores(scores), false)
})

test('the scoring result distinguishes raw penalties from actual loss after the zero floor', () => {
  const scores = preview()
  scores.questions[0] = {
    id: 'P-001', score: 0, earned: 1, possible: 2, penalty: 3,
    counts: { pass: 1, fail: 2, unclear: 0, error: 0 },
  }
  scores.dimensions.extraction = scores.mean = 0
  scores.rubricPenalty = 0.25
  assert.equal(isV2Scores(scores), true)
  scores.rubricPenalty = 0.75
  assert.equal(isV2Scores(scores), false)
})

test('manual score requests never send polarity or silently convert Deduct to Add', () => {
  const criterion = { id: 'a', question: 'P-001', dimension: '', importance: 'High', text: 'One' }
  const task: Compiled = {
    taskId: 'task', instruction: '', instructionHash: 'a'.repeat(64), rubricHash: 'b'.repeat(64),
    criteria: [criterion],
  }
  const ds = [{ questions: [{ prompt: 'Which?', criteria: [{ ...criterion, scoring: 'Add' }] }] }] as Decision[]
  const intake = { comparison: { prompts: [{
    id: 'P-001', question: 'Which?', rubrics: [{ dimension: '', criteria: [{ scoring: 'Add' }] }],
  }] } } as Intake
  const payload = { criteria: [{ id: 'a', question: 'P-001', dimension: '', importance: 'High', verdict: 'error' }] }
  assert.deepEqual(scoreInput(task, { a: 'error' }), payload)
  assert.equal(crosswalk(ds, intake, task).length, 1)
  task.criteria[0].scoring = 'Add'
  assert.deepEqual(scoreInput(task, { a: 'error' }), payload)
  assert.throws(() => scoreInput(task, {}), /every criterion/)
  task.criteria[0].scoring = 'Deduct'
  assert.throws(() => scoreInput(task, { a: 'pass' }), /Add criteria only/)
  assert.throws(() => crosswalk(ds, intake, task), /Add criteria only/)
  task.criteria[0].scoring = 'Add'
  intake.comparison.prompts[0].rubrics[0].criteria[0].scoring = 'Deduct'
  assert.throws(() => crosswalk(ds, intake, task), /Add criteria only/)
})
