import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { crosswalk, isV2Compiled, isV2Scores, scoreCompiled, scoreInput, type Compiled, type Intake, type ScoresV2 } from '../src/calibration'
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
    id: 'P-001', question: 'Which?', rubrics: [{
      dimension: '', criteria: [{ criterion: 'One', importance: 'High', scoring: 'Add' }],
    }],
  }] } } as Intake
  const payload = { criteria: [{ id: 'a', question: 'P-001', dimension: '', importance: 'High', verdict: 'error' }] }
  assert.deepEqual(scoreInput(task, { a: 'error' }), payload)
  assert.equal(crosswalk(ds, intake, task).length, 1)
  assert.throws(() => scoreInput(task, {}), /every criterion/)
  task.criteria[0].scoring = 'Add'
  assert.throws(() => scoreInput(task, { a: 'error' }), /compiled rubric/)
  task.criteria[0].scoring = 'Deduct'
  assert.throws(() => scoreInput(task, { a: 'pass' }), /Add criterion/)
  assert.throws(() => crosswalk(ds, intake, task), /Add criterion/)
  task.criteria[0].scoring = 'Add'
  intake.comparison.prompts[0].rubrics[0].criteria[0].scoring = 'Deduct'
  assert.throws(() => crosswalk(ds, intake, task), /differs/)
})

test('only a complete ordered mapping retains private v2 polarity, even for identical text', () => {
  const same = { question: 'P-001', dimension: '', importance: 'High', text: 'Private' }
  const task: Compiled = {
    taskId: 'task', instruction: 'Public', instructionHash: 'a'.repeat(64), rubricHash: 'b'.repeat(64),
    criteria: [{ ...same, id: 'a', scoring: 'Deduct' }, { ...same, id: 'b', scoring: 'Add' }],
  }
  const criteria = task.criteria.map((c, i) => ({ ...c, id: 'stable-' + i }))
  const ds = [{ questions: [{ prompt: 'Which?', criteria }] }] as Decision[]
  const intake = { comparison: { prompts: [{
    id: 'P-001', question: 'Which?', rubrics: [{ dimension: '', criteria: criteria.map(c =>
      ({ criterion: c.text, scoring: c.scoring, importance: c.importance })) }],
  }] } } as Intake
  const mapped = crosswalk(ds, intake, task)[0].criteria
  assert.deepEqual(mapped.map(c => [c.criterionId, c.scoring]), [['stable-0', 'Deduct'], ['stable-1', 'Add']])
  for (const mutate of [
    (r: Compiled) => r.criteria.reverse(),
    (r: Compiled) => r.criteria.pop(),
    (r: Compiled) => r.criteria.push({ ...same, scoring: 'Add', id: 'extra', question: 'P-002' }),
    (r: Compiled) => r.criteria[1].id = 'a',
    (r: Compiled) => r.criteria[0].dimension = 'Method',
    (r: Compiled) => delete r.criteria[0].scoring,
    (r: Compiled) => Object.assign(r.criteria[0], { scoring: null }),
    (r: Compiled) => r.criteria.forEach(c => delete c.scoring),
  ]) {
    const broken = structuredClone(task)
    mutate(broken)
    assert.throws(() => crosswalk(ds, intake, broken))
  }
})

test('server-owned v2 scoring receives only hashes, task identity and complete verdicts', async (t) => {
  const task: Compiled = {
    taskId: 'task', instruction: 'Public', instructionHash: 'a'.repeat(64), rubricHash: 'b'.repeat(64),
    criteria: [
      { id: 'a', question: 'P-001', dimension: '', importance: 'High', text: 'Private', scoring: 'Add' },
      { id: 'b', question: 'P-002', dimension: '', importance: 'Low', text: 'Private', scoring: 'Add' },
    ],
  }
  const votes = { a: 'pass', b: 'unclear' } as const
  const old = { version: '1', mean: 0.5, dimensions: { extraction: 0.75 },
    questions: preview().questions.map(({ id, score, earned, possible }) => ({ id, score, earned, possible })) }
  let response: typeof old | ScoresV2 = old
  let denied = false
  const calls: { route: string; version: string | null; body: unknown }[] = []
  t.mock.method(globalThis, 'fetch', async (route: string, init: RequestInit) => {
    calls.push({ route, version: new Headers(init.headers).get('X-Studio-Scoring-Version'),
      body: JSON.parse(init.body as string) })
    return denied ? Response.json({ detail: 'Unknown private rubric' }, { status: 409 }) : Response.json(response)
  })
  const legacy = structuredClone(task)
  legacy.criteria.forEach(c => delete c.scoring)
  assert.equal(isV2Compiled(legacy), false)
  assert.deepEqual(await scoreCompiled(legacy, votes), old)
  assert.deepEqual(calls.pop(), { route: '/api/score', version: '1', body: scoreInput(legacy, votes) })
  assert.equal(isV2Compiled(task), true)
  await assert.rejects(scoreCompiled(task, { a: 'pass' }), /every criterion/)
  await assert.rejects(scoreCompiled(task, { ...votes, extra: 'error' }), /every criterion/)
  assert.equal(calls.length, 0)
  await assert.rejects(scoreCompiled(task, votes), /does not match/)
  assert.equal(calls.pop()?.route, '/api/score-compiled')
  const { taskId, instructionHash, rubricHash } = task
  response = preview()
  for (const verdicts of [votes, { ...votes, c: 'fail' as const }]) {
    if ('c' in verdicts) {
      task.criteria.splice(1, 0, { ...task.criteria[0], id: 'c', scoring: 'Deduct', importance: 'Low' })
      response.questions[0].counts.fail++
      response.questions[0].penalty = 1
      response.questions[0].score = 2 / 3
      response.mean = 1 / 3
      response.rubricPenalty = 1 / 6
      response.dimensions.extraction = .5
    }
    assert.deepEqual(await scoreCompiled(task, verdicts), response)
    assert.deepEqual(calls.pop(), { route: '/api/score-compiled', version: '2',
      body: { taskId, instructionHash, rubricHash, verdicts } })
  }
  denied = true
  await assert.rejects(scoreCompiled(task, { ...votes, c: 'fail' }), /Unknown private rubric/)
  assert.deepEqual(calls.map(c => c.route), ['/api/score-compiled'])
})
