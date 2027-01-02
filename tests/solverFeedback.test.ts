import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { HarborPair, HarborScore } from '../src/harbor'
import { criterionNotes } from '../src/harborFeedbackData'
import { mixedReplay } from './harborV2Fixture'
import type { SolverAttempt, SolverTrace } from '../src/solverTypes'
import {
  matchesSolver,
  solverModelComparison,
  solverRows,
  solverNotes,
  saveSolverNote,
  solverSources,
} from '../src/solverFeedbackData'
import type { Studio, Question } from '../src/types'

function fixture() {
  const question: Question = {
    id: 'question',
    label: 'Example',
    prompt: 'Which visits qualify?',
    kind: 'extraction_only',
    element: 'Visits',
    criteria: ['Includes the fictional week 3 visit.', 'Excludes the week 6 visit.'].map(
      (text, index) => ({
        id: 'criterion-' + index,
        text,
        importance: 'High',
        scoring: 'Add',
        dimension: '',
      }),
    ),
  }
  const time = '2026-01-01T00:00:00.000Z'
  const score = (arm: string): HarborScore => ({
    version: '1',
    requestHash: arm.repeat(64),
    mean: arm === 'c' ? 0.5 : 1,
    earned: arm === 'c' ? 1 : 2,
    possible: 2,
    dimensions: {},
    criteria: question.criteria.map((c, i) => ({
      id: 'P-019/visit/' + (i + 1),
      criterionId: c.id,
      text: c.text,
      question: 'P-019',
      importance: c.importance,
      dimension: c.dimension,
      rubricIndex: 0,
      criterionIndex: i,
      verdict: arm === 'c' && i === 1 ? 'fail' : 'pass',
      evidence: 'Week 3',
      rationale: 'Fictional review.',
    })),
  })
  const common = {
    taskHash: '1'.repeat(64),
    protocolHash: '2'.repeat(64),
    rubricHash: '3'.repeat(64),
    created: time,
    status: 'scored',
  } as const
  const replay = {
    status: 'passed',
    reward: 1,
    stdout: 'Week 3',
    reason: '',
    skillHash: null,
  } as const
  const runtime = { harborVersion: 'test', image: 'synthetic', imageId: 'example' }
  const pair: HarborPair = {
    ...common,
    id: 'pair',
    trialId: 'trial',
    decisionId: 'decision',
    questionId: question.id,
    revision: 1,
    promptId: 'P-019',
    prompt: question.prompt,
    question,
    skillHash: '4'.repeat(64),
    skillName: 'Synthetic',
    model: 'Previous model',
    judge: 'Reviewer',
    updated: time,
    scores: { control: score('a'), skill: score('b') },
    replay: {
      ...runtime,
      control: { ...replay, trialId: 'one' },
      skill: { ...replay, trialId: 'two', skillHash: '4'.repeat(64) },
    },
  }
  const model = 'Synthetic model'
  const stages: SolverTrace['calls'][number]['stage'][] = [
    'plan',
    'evidence',
    'method',
    'draft',
    'audit',
    'final',
  ]
  const attempt: SolverAttempt = {
    ...common,
    id: 'third',
    pairId: pair.id,
    answer: { output: { output: [] }, code: 'print(3)' },
    trace: {
      protocolHash: pair.protocolHash,
      version: '1.0.0',
      model,
      sourcePages: [1],
      calls: stages.map((stage) => ({
        stage,
        model,
        requestHash: 'a',
        responseHash: 'b',
        inputTokens: 5,
        outputTokens: 2,
      })),
    },
    replay: { ...runtime, ...replay, trialId: 'three', codeHash: 'c', answerHash: 'd' },
    score: score('c'),
  }
  const data: Studio = {
    projects: [
      {
        id: 'project',
        name: 'Synthetic',
        description: '',
        trialIds: ['trial'],
        harborPairs: [pair],
        solverAttempts: [attempt],
      },
    ],
    trials: [],
    reviews: [],
    decisions: [
      {
        id: 'decision',
        status: 'draft',
        author: 'Writer',
        updated: time,
        revision: 2,
        projectId: 'project',
        trialId: 'trial',
        title: 'Visits',
        category: 'Other',
        scope: '',
        rule: '',
        exceptions: '',
        questions: [question],
        evidence: [],
        history: [],
      },
    ],
  }
  return {
    pair,
    attempt,
    data,
    fields: { id: 'note', time, reviewer: 'Review', note: ' Check week 6. ' },
  }
}

function recordedFixture() {
  const { pair, attempt } = fixture()
  pair.model = attempt.trace.model
  const receipt = {
    requestedModel: pair.model,
    model: 'Synthetic model 2026-01-01',
    billing: 'chatgpt',
    inputTokens: 15,
    outputTokens: 4,
  }
  pair.answerReceipts = {
    control: { ...receipt, requestHash: 'a'.repeat(64) },
    skill: { ...receipt, inputTokens: 28, requestHash: 'b'.repeat(64) },
  }
  for (const call of attempt.trace.calls) call.model = receipt.model
  return { pair, attempt }
}

test('matched aliases and returned model versions show separate call and token budgets', () => {
  const { pair, attempt } = recordedFixture()
  const { status, arms } = solverModelComparison(pair, attempt)
  assert.equal(status, 'matched')
  assert.deepEqual(arms.solver, {
    requested: 'Synthetic model',
    models: ['Synthetic model 2026-01-01'],
    calls: 6,
    inputTokens: 30,
    outputTokens: 12,
  })
  assert.equal(arms.control.calls, 1)
  assert.equal(arms.skill.calls, 1)
  assert.equal(arms.control.inputTokens, 15)
  assert.equal(arms.skill.inputTokens, 28)
  assert.equal(arms.skill.outputTokens, 4)
})

test('different requested IDs or any returned model change flags the comparison', () => {
  for (const arm of ['control', 'skill'] as const) {
    for (const field of ['requestedModel', 'model'] as const) {
      const { pair, attempt } = recordedFixture()
      pair.answerReceipts![arm][field] = 'Another model'
      assert.equal(solverModelComparison(pair, attempt).status, 'mixed')
    }
  }
  const { pair, attempt } = recordedFixture()
  for (const call of attempt.trace.calls) {
    const original = call.model
    call.model = 'Different returned model'
    assert.equal(solverModelComparison(pair, attempt).status, 'mixed')
    call.model = original
  }
  attempt.trace.model = 'Different request'
  assert.equal(solverModelComparison(pair, attempt).status, 'mixed')
})

test('manual Harbor labels alone never prove a match or establish a call count', () => {
  const { pair, attempt } = fixture()
  const historical = solverModelComparison(pair, attempt)
  assert.equal(historical.status, 'labels-differ')
  assert.equal(historical.arms.control.calls, null)
  assert.equal(historical.arms.skill.inputTokens, null)
  pair.model = attempt.trace.model
  assert.equal(solverModelComparison(pair, attempt).status, 'unknown')
})

test('incomplete receipts and missing or duplicate stages never claim a model match', () => {
  const { pair, attempt } = recordedFixture()
  const receipts = pair.answerReceipts!
  receipts.skill.requestedModel = ' '
  assert.equal(solverModelComparison(pair, attempt).status, 'unknown')
  receipts.skill.requestedModel = pair.model
  const calls = attempt.trace.calls
  calls[1].model = ''
  assert.equal(solverModelComparison(pair, attempt).status, 'unknown')
  calls[1].model = calls[0].model
  calls[5].stage = 'audit'
  assert.equal(solverModelComparison(pair, attempt).status, 'unknown')
  calls.pop()
  assert.equal(solverModelComparison(pair, attempt).status, 'unknown')
})

test('missing token counts stay unknown independently of model matching and other totals', () => {
  const { pair, attempt } = recordedFixture()
  pair.answerReceipts!.control.inputTokens = 0
  pair.answerReceipts!.skill.outputTokens = null
  attempt.trace.calls[2].inputTokens = null
  const { status, arms } = solverModelComparison(pair, attempt)
  assert.equal(status, 'matched')
  assert.equal(arms.control.inputTokens, 0)
  assert.equal(arms.skill.outputTokens, null)
  assert.equal(arms.solver.inputTokens, null)
  assert.equal(arms.solver.outputTokens, 12)
})

test('solver joins both original arms by TDB and Studio criterion IDs, independently of R reward', () => {
  const { pair, attempt } = fixture()
  attempt.score!.criteria.reverse()
  pair.scores!.skill.criteria.reverse()
  assert.equal(matchesSolver(pair, attempt), true)
  assert.deepEqual(
    solverRows(pair, attempt).map((r) => [r.solver.criterionId, r.changed]),
    [
      ['criterion-0', false],
      ['criterion-1', true],
    ],
  )
  Object.assign(attempt.replay!, { status: 'failed', reward: 0, reason: 'No output' })
  assert.equal(solverRows(pair, attempt).length, 2)
})

test('v2 solver shares the frozen Harbor contract, complete weight table and polarity', () => {
  const { pair, attempt, data, fields } = fixture()
  mixedReplay(pair, attempt)
  const original = structuredClone(data)
  assert.equal(matchesSolver(pair, attempt), true)
  assert.equal(solverRows(pair, attempt)[1].solver.scoring, 'Deduct')
  assert.equal(saveSolverNote(data, 'project', pair, attempt, 'criterion-1', fields).reviews.length, 1)
  assert.deepEqual(data, original)
  const changes: ((a: SolverAttempt) => void)[] = [
    a => { delete a.scoringVersion },
    a => { a.contractHash = a.score!.contractHash = '6'.repeat(64) },
    a => { a.score!.version = '1' },
    a => { a.score!.weights!.Medium++ },
    a => { a.score!.penalty = 2 },
    a => { a.score!.criteria[1].scoring = 'Add' },
    a => { a.score!.criteria[1].criterionIndex = 0 },
  ]
  for (const change of changes) {
    const r = fixture()
    mixedReplay(r.pair, r.attempt)
    change(r.attempt)
    assert.deepEqual(solverRows(r.pair, r.attempt), [], String(change))
    assert.throws(() => saveSolverNote(r.data, 'project', r.pair, r.attempt, 'criterion-1', r.fields))
  }
})

test('solver suppresses invalid comparisons and stale feedback', () => {
  const checks: ((a: SolverAttempt) => void)[] = [
    (a) => (a.pairId = 'other'),
    (a) => (a.taskHash = 'other'),
    (a) => (a.protocolHash = 'other'),
    (a) => (a.trace.protocolHash = 'other'),
    (a) => (a.rubricHash = 'other'),
    (a) => (a.status = 'running'),
    (a) => (a.status = 'replayed'),
    (a) => (a.status = 'failed'),
    (a) => (a.replay!.skillHash = 'unwanted'),
    (a) => (a.replay!.status = 'error'),
    (a) => (a.replay!.reward = 0),
    (a) => (a.replay!.trialId = 'two'),
    (a) => (a.replay!.imageId = 'other'),
    (a) => (a.score!.version = '0'),
    (a) => (a.score!.possible = 20),
    (a) => (a.score!.requestHash = 'a'.repeat(64)),
    (a) => (a.score!.mean = NaN),
    (a) => a.score!.criteria.pop(),
    (a) => (a.score!.criteria[0].text = 'Another rule'),
    (a) => (a.score!.criteria[0].criterionId = 'criterion-1'),
    (a) => (a.score!.criteria[0].id = 'P-019/visit/2'),
  ]
  for (const change of checks) {
    const { data, pair, attempt, fields } = fixture()
    change(attempt)
    assert.deepEqual(solverRows(pair, attempt), [])
    assert.throws(() => saveSolverNote(data, 'project', pair, attempt, 'criterion-1', fields))
  }
})

test('solver feedback preserves the frozen revision, excludes old pair notes and stays scoped to one attempt', () => {
  const { pair, attempt, data, fields } = fixture()
  const before = structuredClone(data)
  const updated = saveSolverNote(data, 'project', pair, attempt, 'criterion-1', fields)
  const [a, b] = solverRows(pair, attempt)
  const notes = solverNotes(updated.reviews, pair, attempt, b.solver)
  assert.equal(notes[0].note, 'Check week 6.')
  assert.equal(notes[0].revision, 1)
  assert.equal(notes[0].solverAttemptId, attempt.id)
  assert.deepEqual(criterionNotes(updated.reviews, pair, b.control), [])
  assert.deepEqual(solverNotes(updated.reviews, pair, attempt, a.solver), [])
  assert.deepEqual(solverNotes(updated.reviews, pair, { ...attempt, id: 'another' }, b.solver), [])
  assert.deepEqual(solverNotes(updated.reviews, { ...pair, revision: 2 }, attempt, b.solver), [])
  assert.throws(() => saveSolverNote(updated, 'project', pair, attempt, 'criterion-1', fields))
  assert.throws(() => saveSolverNote(data, 'project', pair, { ...attempt }, 'criterion-1', fields))
  assert.deepEqual(before, data)
  assert.deepEqual(before.projects, updated.projects)
})

test('solver evidence maps selected physical pages to the correct saved revision', () => {
  const { pair, attempt, data } = fixture()
  const hash = pair.protocolHash
  const sections = ['Week 3 qualifies.', 'Week 6 is excluded.'].map((text, i) => ({
    id: 'protocol:' + hash + ':p' + (i + 1),
    page: String(i + 1),
    text,
    title: 'Visit',
    section: 'Schedule',
  }))
  data.trials = [
    {
      id: pair.trialId,
      name: 'Example',
      title: 'Visits',
      phase: '',
      indication: '',
      doi: '',
      sourceUrl: '',
      sourceName: 'Synthetic',
      sections,
      workflowProtocol: { hash, sections, url: '', name: 'Fictional protocol' },
    },
  ]
  const d = data.decisions[0]
  const evidence = sections.map((s) => ({ sectionId: s.id, quote: s.text }))
  d.evidence = evidence
  assert.deepEqual(solverSources(data, pair, attempt), [])
  d.history.push({ revision: 1, content: { ...d }, author: d.author, submitted: d.updated })
  d.evidence = []
  assert.deepEqual(
    solverSources(data, pair, attempt).map((s) => [s.page, s.selected]),
    [
      [1, true],
      [2, false],
    ],
  )
  evidence[0].quote = 'Changed source'
  assert.deepEqual(solverSources(data, pair, attempt), [])
})
