import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { agentEvidence } from '../src/agentEvidence'
import { coverageMetrics } from '../src/coverageMetrics'
import { scoringVersion, setScoringVersion } from '../src/scoringVersion'
import type { Attempt, Grade } from '../src/aiRuns'
import type { Report } from '../src/calibration'
import type { Decision, Question, Studio } from '../src/types'

function fixture() {
  const q: Question = {
    id: 'q',
    prompt: '  Which visit? ',
    label: 'Visit',
    kind: 'extraction_only',
    element: 'Visits',
    criteria: [
      { id: 'visit', text: 'Visit 1', importance: 'High', dimension: '', scoring: 'Add' },
      { id: 'reason', text: 'Explains why', importance: 'Low', dimension: '', scoring: 'Add' },
    ],
  }
  const d: Decision = {
    id: 'd',
    projectId: 'p',
    trialId: 't',
    status: 'approved',
    revision: 2,
    title: 'Window',
    category: 'Visits',
    rule: 'Use the first visit.',
    author: 'Synthetic',
    updated: '2026-01-01',
    scope: '',
    exceptions: '',
    evidence: [],
    questions: [q],
    history: [],
  }
  const common = { projectId: 'p', trialId: 't', instructionHash: 'public', rubricHash: 'new' }
  const receipt = {
    id: 'receipt',
    time: '2026-01-01T00:00:00Z',
    model: 'agent',
    requestedModel: 'agent',
    host: 'fixture.test',
    inputTokens: null,
    outputTokens: null,
    elapsedMs: 1,
    status: 'completed' as const,
    requestHash: 'request',
  }
  const attempt: Attempt = {
    ...common,
    id: 'run',
    taskId: 'task',
    rubricHash: 'prior',
    receipt: { ...receipt, operation: 'answer' },
    items: [{ id: 'P-001', prompt: 'Which visit?', answer: 'Second', code: '' }],
  }
  const report: Report = {
    ...common,
    id: 'card',
    mode: 'ai',
    gradeId: 'grade',
    taskId: 'task',
    time: receipt.time,
    reviewer: 'Judge',
    answers: { 'P-001': 'Second' },
    verdicts: { a: 'fail', b: 'fail' },
    links: [
      {
        question: 'P-001',
        questionId: 'q',
        decisionId: 'd',
        revision: 2,
        prompt: 'Which visit?',
        decision: d.title,
        evidence: [],
        criteria: q.criteria.map((c, i) => ({
          id: i ? 'b' : 'a',
          question: 'P-001',
          criterionId: c.id,
          dimension: c.dimension,
          importance: c.importance,
          text: c.text,
        })),
      },
    ],
    scores: {
      version: '1',
      mean: 0,
      dimensions: {},
      questions: [{ id: 'P-001', score: 0, earned: 0, possible: 4 }],
    },
  }
  const grade: Grade = {
    ...common,
    id: 'grade',
    attemptId: 'run',
    receipt: { ...receipt, operation: 'judge' },
    links: structuredClone(report.links),
    marks: ['a', 'b'].map((id) => ({ id, verdict: 'fail', rationale: 'Missing' })),
  }
  const data: Studio = {
    projects: [],
    trials: [],
    decisions: [d],
    reviews: [],
    calibrations: [report],
    aiAttempts: [attempt],
    aiGrades: [grade],
  }
  return { data, d, q, report, attempt, grade }
}

test('a failed answer regraded against a new private rubric counts once at the newest valid score', () => {
  const { data, q, report } = fixture()
  assert.deepEqual(agentEvidence(data, 'p').get(q), { reportId: 'card', attemptId: 'run' })
  const human: Report = {
    ...report,
    id: 'human',
    mode: 'manual',
    reviewer: 'Reviewer',
    time: '2026-01-02T00:00:00Z',
    attemptId: 'run',
    gradeId: undefined,
  }
  data.calibrations = [human, report]
  assert.deepEqual([...agentEvidence(data, 'p')], [[q, { reportId: 'human', attemptId: 'run' }]])
  assert.equal(agentEvidence(data, 'another').size, 0)
  data.aiGrades = []
  assert.equal(agentEvidence(data, 'p').get(q)?.reportId, 'human')
  delete human.attemptId
  assert.equal(agentEvidence(data, 'p').size, 0)
})

test('mixed v2 evidence keeps its saved policy after rollback and rejects changed polarity', (t) => {
  const previous = scoringVersion()
  t.after(() => setScoringVersion(previous))
  setScoringVersion('2')
  const { data, q, report, grade, attempt } = fixture()
  report.instructionHash = attempt.instructionHash = grade.instructionHash = 'a'.repeat(64)
  report.rubricHash = grade.rubricHash = 'b'.repeat(64)
  attempt.rubricHash = 'c'.repeat(64)
  attempt.receipt.requestHash = 'd'.repeat(64)
  grade.receipt.requestHash = 'e'.repeat(64)
  q.criteria[1].scoring = 'Deduct'
  for (const links of [report.links, grade.links]) {
    links[0].criteria[0].scoring = 'Add'
    links[0].criteria[1].scoring = 'Deduct'
  }
  report.scores = {
    version: '2',
    schemaVersion: '2',
    packageVersion: '1.8.0',
    revision: '1e44f0a024c29d842b143dec7ae5442df983d52f',
    weights: { High: 3, Medium: 2, Low: 1 },
    rubricPenalty: 0,
    dimensions: { extraction: 0 },
    mean: 0,
    questions: [{
      id: 'P-001', earned: 0, possible: 3, penalty: 1, score: 0,
      counts: { pass: 0, fail: 2, unclear: 0, error: 0 },
    }],
  }
  const snapshot = structuredClone(report)
  assert.equal(agentEvidence(data, 'p').get(q)?.reportId, report.id)
  setScoringVersion('1')
  assert.equal(agentEvidence(data, 'p').get(q)?.reportId, report.id)
  assert.equal(coverageMetrics(data, 'p').scored, 1)
  for (const source of [attempt, grade]) {
    const hash = source.receipt.requestHash
    source.receipt.requestHash = 'invalid'
    assert.equal(agentEvidence(data, 'p').size, 0)
    source.receipt.requestHash = hash
  }
  q.criteria[1].scoring = 'Add'
  assert.equal(agentEvidence(data, 'p').size, 0)
  assert.equal(coverageMetrics(data, 'p').scored, 0)
  assert.deepEqual(report, snapshot)
})

test('practice, pasted answers, simulation and unverified model responses are excluded', () => {
  const cases: Record<string, (f: ReturnType<typeof fixture>) => void> = {
    practice: ({ data }) => {
      data.practice = true
    },
    example: ({ attempt }) => {
      attempt.receipt.host = 'practice.invalid'
    },
    pasted: ({ report }) => {
      report.mode = 'manual'
    },
    simulation: ({ report }) => {
      report.mode = 'simulation'
      report.attemptId = 'run'
    },
    missing: ({ data }) => {
      data.aiAttempts = []
    },
    unscored: ({ data }) => {
      data.calibrations = []
    },
    incomplete: ({ attempt }) => {
      attempt.receipt.status = 'failed'
    },
    foreign: ({ attempt }) => {
      attempt.projectId = 'other'
    },
    changed: ({ report }) => {
      report.answers['P-001'] = 'altered'
    },
    blank: ({ attempt, report }) => {
      attempt.items[0].answer = report.answers['P-001'] = ' '
    },
    instruction: ({ attempt }) => {
      attempt.instructionHash = 'changed'
    },
    hash: ({ grade }) => {
      grade.rubricHash = 'old'
    },
    marks: ({ grade }) => {
      grade.marks[0].verdict = 'pass'
    },
    score: ({ report }) => {
      report.scores.questions = []
    },
    staleGrade: ({ grade }) => {
      grade.links[0].revision--
    },
    wrongGradeMapping: ({ grade }) => {
      grade.links[0].criteria[0].criterionId = 'other'
    },
  }
  for (const [label, change] of Object.entries(cases)) {
    const f = fixture()
    change(f)
    assert.equal(agentEvidence(f.data, 'p').size, 0, label)
  }
})

test('the saved mapping must still identify the current approved prompt and all criteria', () => {
  const cases: Record<string, (f: ReturnType<typeof fixture>) => void> = {
    trial: ({ d }) => {
      d.trialId = 'other'
    },
    project: ({ d }) => {
      d.projectId = 'other'
    },
    pending: ({ d }) => {
      d.status = 'review'
    },
    revision: ({ d }) => {
      d.revision++
    },
    question: ({ q }) => {
      q.id = 'replaced'
    },
    prompt: ({ q }) => {
      q.prompt = 'New?'
    },
    shorter: ({ q }) => {
      q.criteria.pop()
    },
    duplicate: ({ q }) => {
      q.criteria[1].id = 'visit'
    },
    wording: ({ q }) => {
      q.criteria[0].text = 'Different'
    },
    importance: ({ q }) => {
      q.criteria[0].importance = 'Low'
    },
    dimension: ({ q }) => {
      q.criteria[0].dimension = 'Method'
    },
    scoring: ({ q }) => {
      q.criteria[0].scoring = 'Deduct'
    },
  }
  for (const [label, change] of Object.entries(cases)) {
    const f = fixture()
    change(f)
    assert.equal(agentEvidence(f.data, 'p').size, 0, label)
  }
})
