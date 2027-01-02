import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { compareRuns, evaluationSets } from '../src/evaluationMetrics'
import type { Grade, Attempt } from '../src/aiRuns'
import type { Mapping, Report, ScoresV2 } from '../src/calibration'
import { priorRating } from '../src/scoreCompatibility'
import type { Studio } from '../src/types'

function sample(id: string, values: number[] = [1, 0, 1]) {
  const shared = { projectId: 'p', trialId: 't', instructionHash: 'a'.repeat(64), rubricHash: 'b'.repeat(64) }
  const receipt = {
    id,
    model: 'model-' + id,
    requestedModel: 'model-' + id,
    time: '2026-02-01T00:00:0' + id + 'Z',
    status: 'completed' as const,
    host: 'local',
    requestHash: id.repeat(64),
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
function v2(r: ReturnType<typeof sample>) {
  const { scores } = r.report
  const next: ScoresV2 = {
    version: '2',
    schemaVersion: '2',
    packageVersion: '1.8.0',
    revision: '1e44f0a024c29d842b143dec7ae5442df983d52f',
    weights: { High: 3, Medium: 2, Low: 1 },
    mean: scores.mean,
    rubricPenalty: 0,
    dimensions: { extraction: scores.mean },
    questions: scores.questions.map((q) => ({
      ...q, penalty: 0, counts: { pass: q.score, fail: 1 - q.score, unclear: 0, error: 0 },
    })),
  }
  r.report.scores = next
  return next
}
function mixed(id: string) {
  const run = sample(id, [1, 1])
  const { report, grade } = run
  const scores = v2(run)
  const [one, two] = report.links
  for (const link of report.links) {
    const c = link.criteria[0]
    c.importance = link === one ? 'Low' : 'High'
    c.scoring = 'Add'
    link.criteria.unshift({
      ...c, id: c.id + '-d', text: 'Invents a visit', criterionId: 'penalty',
      importance: 'Medium', scoring: 'Deduct',
    })
  }
  grade.marks = report.links.flatMap(q => q.criteria.map(c => ({
    id: c.id, rationale: 'Synthetic review.',
    verdict: c.scoring === 'Add' ? 'pass' : q === one ? 'fail' : 'unclear',
  })))
  report.verdicts = Object.fromEntries(grade.marks.map(m => [m.id, m.verdict]))
  // The pooled dimension is (max(0, 1 - 2) + 3) / 4, distinct from the mean.
  scores.mean = scores.rubricPenalty = 0.5
  scores.dimensions = { extraction: 0.75 }
  scores.questions = [
    { id: one.question, earned: 1, possible: 1, penalty: 2, score: 0,
      counts: { pass: 1, fail: 1, unclear: 0, error: 0 } },
    { id: two.question, earned: 3, possible: 3, penalty: 0, score: 1,
      counts: { pass: 1, fail: 0, unclear: 1, error: 0 } },
  ]
  return { ...run, scores }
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
      r.report.links[0].criteria[0].criterionId = 'other'
    },
    (r: ReturnType<typeof sample>) => {
      r.report.scores.questions[1].possible = 2
    },
    v2,
    (r: ReturnType<typeof sample>) => {
      r.grade.receipt.model = 'another judge'
    },
    (r: ReturnType<typeof sample>) => {
      r.grade.receipt.host = 'other'
    },
  ]) {
    const a = sample('1'), b = sample('2')
    change(b)
    const { sets } = collect(a, b)
    assert.equal(sets.length, 2)
    assert.throws(() => compareRuns({ ...sets[0], runs: [a, b] }), /scoring/)
  }
})
test('only fully identified cards can enter a comparison or export', () => {
  for (const version of ['', ' ', 'other', '2']) {
    const a = sample('1')
    a.report.scores.version = version
    const original = structuredClone(a)
    assert.equal(collect(a).excluded, 1)
    assert.throws(() => compareRuns({ id: 'manual', judge: 'judge', regrades: 0, runs: [a] }), /scoring/)
    assert.deepEqual(a, original)
  }
})
test('v2 comparisons keep immutable policy metadata and reject even unused weight changes', () => {
  const a = sample('1'), b = sample('2', [0, 0, 1])
  const left = v2(a), right = v2(b)
  const original = structuredClone([a, b])
  const set = collect(a, b).sets[0]
  const result = compareRuns(set)
  assert.equal(result.scoringVersion, '2')
  assert.equal(result.schemaVersion, '2')
  assert.equal(result.packageVersion, left.packageVersion)
  assert.equal(result.revision, left.revision)
  assert.deepEqual(result.weights, left.weights)
  assert.deepEqual([a, b], original)
  right.weights.Medium = 1
  assert.equal(collect(a, b).sets.length, 2)
  assert.throws(() => compareRuns(set), /scoring/)
})
test('mixed v2 scores distinguish raw penalties, actual losses and pooled dimensions', () => {
  const a = mixed('1'), b = mixed('2')
  b.report.verdicts[b.grade.marks[2].id] = b.grade.marks[2].verdict = 'pass'
  b.scores.questions[1].counts.unclear = 0
  b.scores.questions[1].counts.pass = 2
  const before = structuredClone([a, b])
  const { sets, excluded } = collect(a, b)
  assert.equal(excluded, 0)
  assert.equal(sets.length, 1)
  const result = compareRuns(sets[0])
  assert.deepEqual(result.runs.map(r => r.score), [0.5, 0.5])
  assert.deepEqual(result.questions.map(q => q.scores), [[0, 0], [1, 1]])
  assert.deepEqual([a, b], before)
  b.report.rubricHash = b.grade.rubricHash = 'd'.repeat(64)
  assert.equal(collect(a, b).sets.length, 2)
  assert.throws(() => compareRuns(sets[0]), /scoring/)
})
test('mixed cards require an unambiguous rubric and scoring policy even at the zero floor', () => {
  const changes: ((r: ReturnType<typeof mixed>) => void)[] = [
    r => { delete r.report.links[1].criteria[1].scoring },
    r => { r.report.links[0].criteria[0].scoring = 'Add' },
    r => { r.report.links[0].criteria[1].scoring = 'Deduct' },
    r => { r.report.links[0].criteria[0].dimension = 'Method' },
    r => { r.report.rubricHash = r.grade.rubricHash = 'unknown' },
    r => { r.scores.questions[0].penalty = 3 },
    r => { r.scores.dimensions.extraction = 0.5 },
    r => { r.grade.receipt.requestHash = 'unknown' },
    r => { r.attempt.receipt.requestHash = 'unknown' },
    r => { r.scores.rubricPenalty = 1 },
    r => { r.scores.weights.Medium = 1 },
    r => { r.report.scores.version = '1' },
  ]
  for (const change of changes) {
    const row = mixed('2')
    change(row)
    assert.equal(collect(row).excluded, 1, String(change))
  }
})
test('reject mismatched saved verdict counts, weights, polarity, IDs and grade links', () => {
  for (const change of [
    (r: ReturnType<typeof sample>) => { v2(r).questions[0].counts.error++ },
    (r: ReturnType<typeof sample>) => { v2(r).weights.High = 1 },
    (r: ReturnType<typeof sample>) => { v2(r).dimensions.extraction = 0 },
    (r: ReturnType<typeof sample>) => { v2(r).revision = 'unknown' },
    (r: ReturnType<typeof sample>) => {
      v2(r)
      r.report.scores.version = '1'
    },
    (r: ReturnType<typeof sample>) => { r.report.links[0].criteria[0].scoring = 'Deduct' },
    (r: ReturnType<typeof sample>) => { r.report.scores.questions[0].id = 'wrong' },
    (r: ReturnType<typeof sample>) => {
      r.grade.links = structuredClone(r.grade.links)
      r.grade.links[0].questionId = 'wrong'
    },
  ]) {
    const a = sample('1')
    change(a)
    assert.equal(collect(a).excluded, 1, String(change))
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
  const data: Studio = {
    projects: [], trials: [], decisions: [], reviews: [],
    calibrations: [b.report, a.report], aiGrades: [b.grade, a.grade],
  }
  const prior = () => priorRating(b.report, data, b.attempt, b.grade)
  assert.equal(prior(), a.report)
  assert.throws(() => compareRuns({ ...sets[0], runs: [a, b] }), /distinct/)
  a.report.rubricHash = a.grade.rubricHash = 'other'
  assert.equal(prior(), undefined)
  a.report.rubricHash = a.grade.rubricHash = b.report.rubricHash
  v2(a)
  assert.equal(prior(), undefined)
  v2(b)
  assert.equal(prior(), a.report)
  v2(a).weights.Low = 2
  assert.equal(prior(), undefined)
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
