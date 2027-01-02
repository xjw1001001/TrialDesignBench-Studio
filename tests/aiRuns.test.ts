import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { makeIntake, validateDecision } from '../src/domain'
import { type Compiled, type Mapping, scoreInput } from '../src/calibration'
import {
  answerPayload,
  judgePayload,
  canResumeGrade,
  gradeVotes,
  answerRecord,
  matches,
  writeAttempt,
  writeGrade,
  type Attempt,
  type Grade,
} from '../src/aiRuns'
import type { Studio, Trial } from '../src/types'

const criterion = {
  id: 'P-001/1',
  text: 'Gives the private reference.',
  dimension: '',
  question: 'P-001',
  importance: 'High',
}
const task: Compiled = {
  taskId: 'example',
  instruction: 'Synthetic source and public task',
  instructionHash: 'a'.repeat(64),
  rubricHash: 'b'.repeat(64),
  criteria: [criterion],
}
const links: Mapping = [
  {
    question: 'P-001',
    prompt: 'What rule applies?',
    decisionId: 'd',
    decision: 'Private decision',
    revision: 3,
    evidence: [{ sectionId: 's', quote: 'Reviewer-only selection' }],
    questionId: 'local-q',
    criteria: [{ ...criterion, criterionId: 'local-c' }],
  },
]
const a: Attempt = {
  id: 'a1',
  trialId: 'study',
  projectId: 'project',
  taskId: task.taskId,
  instructionHash: task.instructionHash,
  rubricHash: task.rubricHash,
  receipt: {
    id: 'r1',
    time: '2026-12-17T12:00:01Z',
    operation: 'answer',
    model: 'candidate',
    requestedModel: 'candidate',
    host: 'localhost',
    inputTokens: 2,
    outputTokens: 3,
    elapsedMs: 1,
    status: 'completed',
    requestHash: 'c'.repeat(64),
  },
  items: [{ id: 'P-001', prompt: links[0].prompt, answer: 'A candidate response', code: '60 - 0' }],
}
const g: Grade = {
  id: 'g1',
  trialId: a.trialId,
  projectId: a.projectId,
  attemptId: a.id,
  instructionHash: a.instructionHash,
  rubricHash: a.rubricHash,
  links,
  receipt: { ...a.receipt, id: 'r2', operation: 'judge', model: 'judge', requestedModel: 'judge' },
  marks: [{ id: criterion.id, verdict: 'unclear', rationale: 'Insufficient evidence.' }],
}

test('answering receives only the public task and question IDs with prompts', () => {
  assert.deepEqual(answerPayload(task, links), {
    instruction: task.instruction,
    questions: [{ id: 'P-001', prompt: links[0].prompt }],
  })
})
test('judge sees only relevant items, with no full source, model identity, history or private weights', () => {
  assert.deepEqual(judgePayload(a, task, links), {
    questions: [
      { ...a.items[0], criteria: [{ id: criterion.id, text: criterion.text, dimension: '' }] },
    ],
  })
})
test('only the private v2 judge sees polarity and old marks cannot follow a polarity change', () => {
  const mixed: Compiled = {
    ...task,
    criteria: [{ ...criterion, scoring: 'Add' },
      { ...criterion, id: 'P-001/2', text: 'Private error', scoring: 'Deduct' }],
  }
  const mapping = structuredClone(links)
  mapping[0].criteria = mixed.criteria.map((c, i) => ({ ...c, criterionId: 'local-' + i }))
  const grade = { ...g, links: mapping, marks: [...g.marks, { ...g.marks[0], id: 'P-001/2' }] }
  assert.deepEqual(answerPayload(mixed, mapping), answerPayload(task, links))
  const judged = judgePayload(a, mixed, mapping)
  assert.deepEqual(judged.questions[0].criteria, [
    { id: criterion.id, text: criterion.text, dimension: '', scoring: 'Add' },
    { id: 'P-001/2', text: 'Private error', dimension: '', scoring: 'Deduct' },
  ])
  assert.equal(canResumeGrade(grade, a, mixed, mapping), true)
  assert.equal(canResumeGrade({ ...grade, marks: g.marks }, a, mixed, mapping), false)
  assert.equal(canResumeGrade(g, a, mixed, mapping), false)
  assert.equal(canResumeGrade(grade, a, { ...mixed, rubricHash: 'f'.repeat(64) }, mapping), false)
  const changed = structuredClone(mapping)
  changed[0].criteria[1].scoring = 'Add'
  assert.throws(() => judgePayload(a, mixed, changed), /changed/)
  assert.equal(canResumeGrade({ ...grade, links: changed }, a, mixed, mapping), false)
  const allAdd = { ...mixed, criteria: changed[0].criteria }
  assert.equal(matches(a, allAdd, changed), true)
  assert.equal(canResumeGrade(grade, a, allAdd, changed), false)
  assert.equal(canResumeGrade(g, a, task, links), true)
  const explicit = structuredClone(links)
  explicit[0].criteria[0].scoring = 'Add'
  assert.equal(canResumeGrade(g, a, { ...task, criteria: explicit[0].criteria }, explicit), false)
})
test('private rubric edits allow regrading, public task or item changes require fresh answers', () => {
  const changed = structuredClone(links)
  changed[0].criteria[0].text = 'Revised criterion'
  const revision = { ...task, rubricHash: 'd'.repeat(64), criteria: [changed[0].criteria[0]] }
  assert.equal(matches(a, revision, changed), true)
  assert.equal(judgePayload(a, revision, changed).questions[0].criteria[0].text, 'Revised criterion')
  for (const mismatch of [
    { ...a, instructionHash: 'different' },
    { ...a, taskId: 'elsewhere' },
    { ...a, items: [] },
    { ...a, items: [{ ...a.items[0], id: 'P-002' }] },
    { ...a, items: [{ ...a.items[0], prompt: 'Changed' }] },
  ]) {
    assert.equal(matches(mismatch, task, links), false)
    assert.throws(() => judgePayload(mismatch, task, links), /different task/)
  }
})
test('a regrade appends a separate set of marks and reuses the original answer', () => {
  const initial: Studio = { projects: [], trials: [], decisions: [], reviews: [] }
  const saved = writeAttempt(initial, a)
  const graded = writeGrade(saved, g)
  const repeated = writeGrade(graded, { ...g, id: 'g2', marks: [{ ...g.marks[0], verdict: 'pass' }] })
  assert.equal(initial.aiAttempts, undefined)
  assert.equal(saved.aiGrades, undefined)
  assert.deepEqual(graded.aiGrades, [g])
  assert.deepEqual(repeated.aiAttempts, [a])
  assert.deepEqual(answerRecord(a), { 'P-001': 'A candidate response' })
  assert.deepEqual(
    repeated.aiGrades!.map((x) => scoreInput(task, gradeVotes(x)).criteria[0].verdict),
    ['pass', 'unclear'],
  )
})
test('AI provenance stays in Studio and orphaned evidence blocks submission and export', () => {
  const data: Studio = JSON.parse(readFileSync('data/seed.json', 'utf8'))
  const trials: Trial[] = JSON.parse(readFileSync('data/trials.json', 'utf8').replace(/^\uFEFF/, ''))
  const d = data.decisions.find((x) => x.id === 'teae')!
  const t = trials.find((x) => x.id === d.trialId)!
  const clean = makeIntake(t, [d], 'test')
  const trace = { id: 'private-request', model: 'local-model', time: a.receipt.time }
  d.evidence[0].aiSource = trace
  d.questions[0].aiSource = { ...trace, evidenceIndex: 0 }
  const exported = makeIntake(t, [d], 'test')
  assert.deepEqual(exported.comparison, clean.comparison)
  assert.doesNotMatch(JSON.stringify(exported), /private-request|local-model|aiSource/)
  for (const evidenceIndex of [null, d.evidence.length]) {
    d.questions[0].aiSource.evidenceIndex = evidenceIndex
    assert.ok(validateDecision(d).some((x) => x.includes('relinked')))
    assert.throws(() => makeIntake(t, [d], 'test'), /relinked/)
  }
})
