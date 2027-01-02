import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import type { Grade, Attempt } from '../src/aiRuns'
import type { Mapping, Report } from '../src/calibration'
import type { Studio } from '../src/types'
import { agreement, counterparts } from '../src/agreement'

function sample() {
  const links: Mapping = ['P-001', 'P-002'].map((question, i) => ({
    question,
    prompt: 'Prompt ' + i,
    questionId: 'q' + i,
    decisionId: 'd',
    decision: 'Visit',
    revision: 2,
    evidence: [],
    criteria: ['a', 'b'].map((letter) => ({
      question,
      id: question + '/' + letter,
      text: question + ' criterion ' + letter,
      importance: 'High',
      dimension: '',
      criterionId: question + '-local-' + letter,
    })),
  }))
  const original = {
    projectId: 'p',
    trialId: 't',
    instructionHash: 'a'.repeat(64),
    rubricHash: 'b'.repeat(64),
  }
  const run: Attempt = {
    ...original,
    id: 'attempt',
    taskId: 'trial',
    items: links.map(({ question, prompt }) => ({
      id: question,
      prompt,
      answer: 'Answer ' + question,
      code: '',
    })),
    receipt: {
      id: 'response',
      operation: 'answer',
      time: '2026-12-17T10:12:05Z',
      requestedModel: 'm',
      model: 'm',
      inputTokens: 11,
      outputTokens: 4,
      elapsedMs: 4,
      host: 'localhost',
      requestHash: 'c'.repeat(64),
      status: 'completed',
    },
  }
  const grade: Grade = {
    ...original,
    id: 'grade',
    attemptId: run.id,
    links,
    receipt: { ...run.receipt, id: 'judge', operation: 'judge' },
    marks: links.flatMap((q) =>
      q.criteria.map((c) => ({
        id: c.id,
        verdict: 'pass' as const,
        rationale: 'The answer meets this criterion.',
      })),
    ),
  }
  const ai: Report = {
    ...original,
    id: 'model-report',
    mode: 'ai',
    gradeId: grade.id,
    taskId: run.taskId,
    reviewer: 'judge',
    time: run.receipt.time,
    links: structuredClone(links),
    answers: Object.fromEntries(run.items.map((i) => [i.id, i.answer])),
    verdicts: Object.fromEntries(grade.marks.map((m) => [m.id, m.verdict])),
    scores: {
      version: '1',
      mean: 1,
      dimensions: { extraction: 1 },
      questions: links.map((q) => ({ id: q.question, score: 1, earned: 6, possible: 6 })),
    },
  }
  const human = structuredClone(ai)
  delete human.gradeId
  const manual: Report = {
    ...human,
    id: 'manual-report',
    mode: 'manual',
    attemptId: run.id,
    reviewer: 'Expert',
  }
  const data: Studio = {
    projects: [],
    trials: [],
    decisions: [],
    reviews: [],
    calibrations: [manual, ai],
    aiAttempts: [run],
    aiGrades: [grade],
  }
  return { data, run, grade, manual, ai }
}

test('find matching saved reviews in both directions and preserve recorded order', () => {
  const { data, manual, ai } = sample()
  const second = { ...manual, id: 'other', reviewer: 'Another reviewer', notes: 'A different note' }
  data.calibrations = [second, { ...manual, id: 'test', mode: 'simulation' }, ai, manual]
  manual.answers = { 'P-002': 'Answer P-002', 'P-001': 'Answer P-001' }
  manual.links[0].decision = 'A new title'
  assert.deepEqual(counterparts(ai, data), [second, manual])
  assert.deepEqual(counterparts(manual, data), [ai])
  assert.deepEqual(counterparts(data.calibrations[1], data), [])
  assert.deepEqual(agreement(manual, ai), { same: 4, total: 4, differences: [] })
})

test('unlinked scores and other attempts with identical answer text are excluded', () => {
  const { data, run, manual, ai } = sample()
  data.aiAttempts!.push({ ...run, id: 'another-attempt' })
  for (const attemptId of [undefined, 'another-attempt']) {
    manual.attemptId = attemptId
    assert.deepEqual(counterparts(manual, data), [])
    assert.deepEqual(counterparts(ai, data), [])
  }
  manual.attemptId = run.id
  ai.gradeId = 'missing'
  assert.deepEqual(counterparts(manual, data), [])
  assert.deepEqual(counterparts(ai, data), [])
  ai.gradeId = 'grade'
  data.aiAttempts = []
  assert.deepEqual(counterparts(manual, data), [])
})

test('reject different study context, altered prompts, grading criteria and response edits', () => {
  const changes: ((r: Report) => void)[] = [
    (r) => {
      r.trialId = 'other'
    },
    (r) => {
      r.projectId = 'other'
    },
    (r) => {
      r.taskId = 'other'
    },
    (r) => {
      r.instructionHash = 'e'.repeat(64)
    },
    (r) => {
      r.rubricHash = 'd'.repeat(64)
    },
    (r) => {
      r.answers['P-001'] += ' '
    },
    (r) => {
      delete r.answers['P-002']
    },
    (r) => {
      r.answers.extra = 'another'
    },
    (r) => {
      r.links.reverse()
    },
    (r) => {
      r.links[0].prompt += '?'
    },
    (r) => {
      r.links[0].question = 'P-009'
    },
    (r) => {
      r.links[0].criteria.reverse()
    },
    (r) => {
      r.links[0].criteria.pop()
    },
    (r) => {
      r.links[0].criteria[0].text = 'Other'
    },
    (r) => {
      r.links[0].criteria[0].id = 'Other'
    },
    (r) => {
      r.links[0].criteria[0].dimension = 'Method'
    },
    (r) => {
      r.links[0].criteria[0].importance = 'Low'
    },
    (r) => (r.scores.version = ''),
    (r) => (r.scores.version = '2'),
    (r) => (r.scores.version = 'other'),
    (r) => (r.scores.questions[0].possible = 7),
    (r) => (r.links[0].decisionId = 'other'),
    (r) => (r.links[0].questionId = 'other'),
    (r) => (r.links[0].criteria[0].criterionId = 'other'),
  ]
  for (const change of changes) {
    const { data, manual, ai } = sample()
    change(manual)
    assert.deepEqual(counterparts(ai, data), [], String(change))
    assert.deepEqual(counterparts(manual, data), [], String(change))
    assert.throws(() => agreement(manual, ai), /compatible scoring/, String(change))
  }
})

test('same regraded rubric is comparable even if the answer predates a rubric change', () => {
  const { data, run, manual, ai } = sample()
  run.rubricHash = 'c'.repeat(64)
  assert.deepEqual(counterparts(manual, data), [ai])
  run.items[0].answer = 'Changed source answer'
  assert.deepEqual(counterparts(ai, data), [])
})

test('agreement counts exact matches and lists each discrepancy in compiled order', () => {
  const { manual, ai } = sample()
  manual.verdicts['P-002/a'] = 'error'
  manual.verdicts['P-001/b'] = 'unclear'
  ai.verdicts['P-001/b'] = 'fail'
  assert.deepEqual(agreement(manual, ai), {
    same: 2,
    total: 4,
    differences: [
      { question: 'P-001', id: 'P-001/b', text: 'P-001 criterion b', manual: 'unclear', ai: 'fail' },
      { question: 'P-002', id: 'P-002/a', text: 'P-002 criterion a', manual: 'error', ai: 'pass' },
    ],
  })
  delete ai.verdicts['P-001/a']
  assert.throws(() => agreement(manual, ai), /verdict/)
  assert.throws(() => agreement(ai, manual), /manual/)
})
