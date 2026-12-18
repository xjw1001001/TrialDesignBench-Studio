import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { compareRuns, evaluationSets } from '../src/evaluationMetrics'
import type { Grade, Attempt } from '../src/aiRuns'
import type { Mapping, Report } from '../src/calibration'
import type { Studio } from '../src/types'

function sample(id: string, values: number[] = [1, 0, 1]) {
  const shared = { projectId: 'p', trialId: 't', instructionHash: 'i', rubricHash: 'h' }
  const receipt = {
    id,
    model: 'model-' + id,
    requestedModel: 'model-' + id,
    time: '2026-02-01T00:00:0' + id + 'Z',
    status: 'completed' as const,
    host: 'local',
    requestHash: id,
    elapsedMs: 5,
    inputTokens: 12,
    outputTokens: 14,
  }
  const links: Mapping = values.map((_, i) => {
    const question = 'P-00' + (i + 1)
    return {
      question,
      questionId: 'q' + i,
      decisionId: i < 2 ? 'd' : 'e',
      decision: i < 2 ? 'Window' : 'Outcome',
      revision: 1,
      evidence: [],
      prompt: 'Scenario ' + i,
      criteria: [
        {
          id: question + '/c',
          question,
          text: 'Criterion ' + i,
          importance: 'High',
          dimension: '',
          criterionId: 'c' + i,
        },
      ],
    }
  })
  const attempt: Attempt = {
    ...shared,
    id: 'run' + id,
    taskId: 'task',
    receipt: { ...receipt, operation: 'answer' },
    items: links.map((q) => ({
      id: q.question,
      prompt: q.prompt,
      code: '',
      answer: 'Response ' + id + ' ' + q.question,
    })),
  }
  const grade: Grade = {
    ...shared,
    id: 'grade' + id,
    attemptId: attempt.id,
    receipt: { ...receipt, model: 'judge', operation: 'judge' },
    links,
    marks: links.map((q, i) => ({
      id: q.criteria[0].id,
      verdict: values[i] ? 'pass' : 'fail',
      rationale: 'Explanation',
    })),
  }
  const report: Report = {
    ...shared,
    id: 'report' + id,
    mode: 'ai',
    reviewer: 'judge',
    gradeId: grade.id,
    taskId: attempt.taskId,
    time: receipt.time,
    links,
    verdicts: Object.fromEntries(grade.marks.map((m) => [m.id, m.verdict])),
    scores: {
      version: '1',
      mean: values.reduce((s, v) => s + v, 0) / values.length,
      questions: links.map((q, i) => ({
        id: q.question,
        score: values[i],
        earned: values[i] * 3,
        possible: 3,
      })),
      dimensions: {},
    },
    answers: Object.fromEntries(attempt.items.map((item) => [item.id, item.answer])),
  }
  return { attempt, grade, report }
}
function collect(...items: ReturnType<typeof sample>[]) {
  const data: Studio = {
    projects: [],
    trials: [],
    decisions: [],
    reviews: [],
    aiAttempts: items.map((item) => item.attempt),
    aiGrades: items.map((item) => item.grade),
    calibrations: items.map((item) => item.report),
  }
  return evaluationSets(data, 'p', 't')
}
test('compare distinct saved responses by question and decision with the earliest response first', () => {
  const a = sample('1'),
    b = sample('2', [0, 0, 1])
  const { sets } = collect(b, a)
  assert.equal(sets.length, 1)
  const result = compareRuns(sets[0])
  assert.deepEqual(
    result.runs.map((r) => r.model),
    ['model-1', 'model-2'],
  )
  assert.deepEqual(
    result.questions.map((q) => q.differs),
    [true, false, false],
  )
  assert.deepEqual(
    result.decisions.map((d) => d.scores),
    [
      [0.5, 0],
      [1, 1],
    ],
  )
  assert.doesNotMatch(JSON.stringify(result), /Response |Scenario |Explanation|Criterion /)
})
test('task, rubric, scoring version, decision mapping and judge mismatches stay separate', () => {
  for (const change of [
    (r: ReturnType<typeof sample>) => {
      r.report.rubricHash = r.grade.rubricHash = 'new'
    },
    (r: ReturnType<typeof sample>) => {
      r.report.instructionHash = r.grade.instructionHash = r.attempt.instructionHash = 'new'
    },
    (r: ReturnType<typeof sample>) => {
      r.report.taskId = r.attempt.taskId = 'new'
    },
    (r: ReturnType<typeof sample>) => {
      r.report.links[0].criteria[0].text = 'changed'
    },
    (r: ReturnType<typeof sample>) => {
      r.report.links[0].decisionId = 'other'
    },
    (r: ReturnType<typeof sample>) => {
      r.report.scores.version = '2'
    },
    (r: ReturnType<typeof sample>) => {
      r.grade.receipt.model = 'another judge'
    },
    (r: ReturnType<typeof sample>) => {
      r.grade.receipt.host = 'other'
    },
  ]) {
    const b = sample('2')
    change(b)
    assert.equal(collect(sample('1'), b).sets.length, 2)
  }
})
test('regrading an unchanged public response uses only the newest rating under the same rubric', () => {
  const a = sample('1'),
    b = sample('2', [0, 0, 0])
  a.attempt.rubricHash = 'earlier rubric'
  b.attempt = a.attempt
  b.report.answers = a.report.answers
  b.grade.attemptId = a.attempt.id
  const { sets } = collect(a, b)
  assert.equal(sets[0].runs.length, 1)
  assert.equal(sets[0].regrades, 1)
  assert.equal(sets[0].runs[0].report.id, b.report.id)
})
test('human judges compare only their own ratings of saved model answers', () => {
  const a = sample('1'),
    b = sample('2')
  const asHuman = (row: ReturnType<typeof sample>) => {
    row.report.mode = 'manual'
    delete row.report.gradeId
    row.report.attemptId = row.attempt.id
    row.report.reviewer = 'Reviewer'
  }
  asHuman(a)
  asHuman(b)
  assert.equal(collect(a, b, sample('3')).sets[0].runs.length, 2)
  b.report.reviewer = 'Another reviewer'
  assert.equal(collect(a, b, sample('3')).sets.length, 3)
})
test('do not treat simulations, pasted answers, other projects, missing or altered attempts as benchmark runs', () => {
  const a = sample('1'),
    b = sample('2'),
    c = sample('3'),
    d = sample('4'),
    e = sample('5'),
    f = sample('6')
  a.report.mode = 'simulation'
  b.report.mode = 'manual'
  c.attempt.items[0].answer = 'Changed'
  d.report.projectId = 'foreign'
  e.grade.attemptId = 'missing'
  f.grade.marks[0].verdict = 'unclear'
  const result = collect(a, b, c, d, e, f)
  assert.equal(result.excluded, 5)
  assert.equal(result.pending, 6)
  assert.equal(result.sets.length, 0)
})
