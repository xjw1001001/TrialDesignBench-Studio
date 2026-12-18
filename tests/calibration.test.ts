import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { makeIntake } from '../src/domain'
import { crosswalk, scoreInput, decisionScores, type Compiled, type Report } from '../src/calibration'
import type { Trial, Decision } from '../src/types'
const trials: Trial[] = JSON.parse(readFileSync('data/trials.json', 'utf8').replace(/^\uFEFF/, ''))
const ds: Decision[] = JSON.parse(readFileSync('data/seed.json', 'utf8')).decisions.filter(
  (d: Decision) => d.id === 'teae',
)
const intake = makeIntake(trials.find((t) => t.id === 'bgb')!, ds, 'test')
const task: Compiled = {
  taskId: 'task',
  instruction: '',
  instructionHash: 'a'.repeat(64),
  rubricHash: 'b'.repeat(64),
  criteria: intake.comparison.prompts.flatMap((p) =>
    p.rubrics.flatMap((r) =>
      r.criteria.map((c, i) => ({
        id: p.id + '/' + (r.dimension || 'extraction') + '/' + (i + 1),
        question: p.id,
        dimension: r.dimension,
        importance: c.importance,
        text: c.criterion,
      })),
    ),
  ),
}

test('private mapping ties compiled criteria back to each locked question', () => {
  const rows = crosswalk(ds, intake, task)
  assert.equal(rows.length, 3)
  assert.equal(rows[1].criteria[2].criterionId, ds[0].questions[1].criteria[2].id)
  assert.equal(rows[1].questionId, ds[0].questions[1].id)
  const changed = structuredClone(task)
  changed.criteria[0].text = 'different'
  assert.throws(() => crosswalk(ds, intake, changed), /differs/)
})
test('manual scoring sends only complete, minimal verdict records', () => {
  assert.throws(() => scoreInput(task, {}), /every criterion/)
  const payload = scoreInput(task, Object.fromEntries(task.criteria.map((c) => [c.id, 'pass'])))
  assert.equal(payload.criteria.length, 9)
  assert.deepEqual(Object.keys(payload.criteria[0]).sort(), [
    'dimension',
    'id',
    'importance',
    'question',
    'verdict',
  ])
})
test('decision breakdown uses the question mean and stable decision ID', () => {
  const links = crosswalk(ds, intake, task)
  const report = {
    links,
    scores: { questions: links.map((q, i) => ({ id: q.question, score: i === 2 ? 1 : 0 })) },
  } as Report
  assert.equal(decisionScores(report)[0].mean, 1 / 3)
})
