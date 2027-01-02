import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { HarborPair, HarborScore } from '../src/harbor'
import type { Studio, Question } from '../src/types'
import { mixedReplay } from './harborV2Fixture'
import { setScoringVersion } from '../src/scoringVersion'
import {
  criterionNotes,
  focusCriterion,
  harborPoints,
  harborPolicy,
  harborQuestion,
  pairedMarks,
  pairedResult,
  saveHarborNote,
} from '../src/harborFeedbackData'

function fixture() {
  const question: Question = {
    id: 'item',
    kind: 'extraction_only',
    element: 'Visits',
    label: 'Visit window',
    prompt: 'Which visit counts and why?',
    criteria: ['Accepts visit A.', 'Explains the visit window.'].map((text, i) => ({
      id: 'criterion-' + i,
      dimension: '',
      importance: 'High',
      text,
      scoring: 'Add',
    })),
  }
  const score = (skill: boolean): HarborScore => ({
    version: '1',
    mean: skill ? 1 : 0.5,
    earned: skill ? 6 : 3,
    possible: 6,
    dimensions: { extraction: skill ? 1 : 0.5 },
    requestHash: (skill ? 'a' : 'b').repeat(64),
    criteria: question.criteria.map((c, i) => ({
      id: 'P-009/extract/' + (i + 1),
      criterionId: c.id,
      question: 'P-009',
      text: c.text,
      importance: c.importance,
      dimension: c.dimension,
      rubricIndex: 0,
      criterionIndex: i,
      verdict: skill || i === 0 ? 'pass' : 'fail',
      rationale: 'Synthetic review.',
      evidence: 'Visit A',
    })),
  })
  const time = '2026-01-01T00:00:00.000Z'
  const replay = { status: 'passed', reward: 1, stdout: '', reason: '' } as const
  const pair: HarborPair = {
    id: 'sample',
    trialId: 'visit',
    decisionId: 'window',
    questionId: question.id,
    revision: 1,
    promptId: 'P-009',
    prompt: question.prompt,
    question,
    taskHash: '1'.repeat(64),
    rubricHash: '2'.repeat(64),
    skillHash: '3'.repeat(64),
    skillName: 'Synthetic windows',
    model: 'test',
    judge: 'test',
    created: time,
    updated: time,
    protocolHash: '4'.repeat(64),
    status: 'scored',
    replay: {
      harborVersion: 'test',
      image: 'test',
      imageId: 'test',
      control: { ...replay, trialId: 't1', skillHash: null },
      skill: { ...replay, trialId: 't2', skillHash: '3'.repeat(64) },
    },
    scores: { control: score(false), skill: score(true) },
  }
  const data: Studio = {
    projects: [
      {
        id: 'project',
        name: 'Workshop',
        description: '',
        trialIds: ['visit'],
        harborPairs: [pair],
      },
    ],
    decisions: [
      {
        id: 'window',
        status: 'approved',
        author: 'Writer',
        updated: time,
        revision: 1,
        projectId: 'project',
        trialId: 'visit',
        title: 'Windows',
        category: 'Other',
        scope: 'All',
        rule: 'Include A.',
        exceptions: '',
        questions: [question],
        evidence: [],
        history: [],
      },
    ],
    reviews: [],
    trials: [],
  }
  const input = {
    id: 'note',
    time,
    reviewer: 'Reviewer',
    note: ' Inspect the upper boundary. ',
    side: 'skill',
  } as const
  return { data, pair, input }
}

test('Harbor feedback joins reordered criterion IDs and opens a disagreement first', () => {
  const { pair } = fixture()
  pair.scores!.skill.criteria.reverse()
  assert.deepEqual(pairedResult(pair), { scores: pair.scores, delta: 50 })
  const rows = pairedMarks(pair)
  assert.deepEqual(
    rows.map((r) => [r.control.criterionId, r.skill.criterionId, r.changed]),
    [
      ['criterion-0', 'criterion-0', false],
      ['criterion-1', 'criterion-1', true],
    ],
  )
  assert.equal(focusCriterion(rows), rows[1])
  rows[1].skill.verdict = 'fail'
  assert.equal(focusCriterion(pairedMarks(pair)).control.criterionId, 'criterion-1')
})
test('only v2 can launch mixed Harbor questions and each dimension needs Add credit', () => {
  const { pair } = fixture()
  const q = pair.question
  assert.ok(harborQuestion(q))
  mixedReplay(pair)
  assert.equal(harborQuestion(q), false)
  try {
    setScoringVersion('2')
    assert.ok(harborQuestion(q))
    q.criteria[0].scoring = 'Deduct'
    assert.equal(harborQuestion(q), false)
    q.criteria[0].scoring = 'Add'
    q.kind = 'derivation_required'
    q.criteria[0].dimension = 'Inputs used'
    q.criteria[1].dimension = 'Method'
    q.criteria.push({ ...q.criteria[0], dimension: 'Calculated value', id: 'value' })
    assert.equal(harborQuestion(q), false)
    q.criteria.push({ ...q.criteria[0], dimension: 'Method', id: 'method' })
    assert.ok(harborQuestion(q))
  } finally {
    setScoringVersion('1')
  }
})
test('v2 mixed results remain readable under v1 without repricing or dropping the raw penalty', () => {
  const { data, pair, input } = fixture()
  mixedReplay(pair)
  const { control, skill } = pair.scores!
  skill.criteria.reverse()
  const before = structuredClone(data)
  assert.equal(pairedResult(pair)?.delta, 100)
  assert.equal(pairedMarks(pair)[1].control.scoring, 'Deduct')
  assert.match(harborPoints(control), /0 \/ 1 net points.*1 earned.*3 penalty/)
  assert.equal(saveHarborNote(data, 'project', pair, 'criterion-1', input).reviews.length, 1)
  assert.deepEqual(data, before)
})
test('Harbor requires matching v2 provenance, identities, positions and arithmetic', () => {
  const changes: ((p: HarborPair, s: HarborScore) => void)[] = [
    p => { delete p.scoringVersion },
    p => { delete p.contractHash },
    p => { p.contractHash = '7'.repeat(64) },
    p => { p.rubricHash = 'invalid' },
    p => { p.question.criteria[1].scoring = 'Add' },
    (_, s) => { s.contractHash = '8'.repeat(64) },
    (_, s) => { s.version = '1' },
    (_, s) => { s.requestHash = 'invalid' },
    (_, s) => { s.weights!.Medium++ },
    (_, s) => { s.revision = '1'.repeat(40) },
    (_, s) => { delete s.schemaVersion },
    (_, s) => { s.criteria[0].rubricIndex = 1 },
    (_, s) => { s.criteria[0].criterionIndex = 1 },
    (_, s) => { delete s.criteria[0].scoring },
    (_, s) => { s.criteria[1].scoring = 'Add' },
    (_, s) => { s.penalty = 4 },
    (_, s) => { s.rubricPenalty = 0 },
    (_, s) => { s.dimensions.extraction = 1 },
    (_, s) => { s.counts!.error++ },
  ]
  for (const change of changes) {
    const { pair, data, input } = fixture()
    mixedReplay(pair)
    change(pair, pair.scores!.control)
    assert.equal(pairedResult(pair), undefined, String(change))
    assert.throws(() => saveHarborNote(data, 'project', pair, 'criterion-1', input))
  }
  const { pair } = fixture()
  mixedReplay(pair)
  const score = pair.scores!.control
  assert.ok(harborPolicy(pair, score))
  delete pair.scoringVersion
  delete pair.contractHash
  score.version = '1'
  assert.equal(harborPolicy(pair, score), undefined)
})
test('Harbor suppresses differences and new comparison notes for mixed or unsupported archives', () => {
  for (const [control, skill] of [['1', '2'], ['2', '1'], ['2', '2'], ['', ''], ['other', 'other']]) {
    const { data, pair, input } = fixture()
    pair.scores!.control.version = control
    pair.scores!.skill.version = skill
    const before = structuredClone(data)
    assert.equal(pairedResult(pair), undefined)
    assert.deepEqual(pairedMarks(pair), [])
    assert.throws(() => saveHarborNote(data, 'project', pair, 'criterion-0', input))
    assert.deepEqual(data, before)
  }
})
test('Harbor feedback withholds deltas for failed, incomplete or incompatible pairs', () => {
  const changes: ((p: HarborPair) => void)[] = [
    (p) => {
      p.status = 'prepared'
    },
    (p) => {
      p.status = 'failed'
    },
    (p) => {
      p.status = 'replayed'
    },
    (p) => {
      p.replay!.control.status = 'failed'
    },
    (p) => {
      p.replay!.skill.status = 'error'
    },
    (p) => {
      p.replay!.control.reward = 0
    },
    (p) => {
      p.replay!.skill.trialId = p.replay!.control.trialId
    },
    (p) => {
      p.replay!.control.skillHash = p.skillHash
    },
    (p) => {
      p.replay!.skill.skillHash = null
    },
    (p) => {
      delete p.scores
    },
    (p) => {
      p.scores!.skill.possible += 1
    },
    (p) => {
      p.scores!.control.earned = NaN
    },
    (p) => {
      p.scores!.skill.criteria.reverse()[0].text = 'Another criterion'
    },
    (p) => {
      p.scores!.control.criteria.pop()
    },
    (p) => {
      p.scores!.skill.criteria[0].id = p.scores!.skill.criteria[1].id
    },
    (p) => {
      p.scores!.skill.requestHash = p.scores!.control.requestHash
    },
    (p) => {
      p.scores!.control.criteria[0].criterionId = 'missing'
    },
    (p) => {
      p.question.criteria[0].importance = 'Low'
    },
    (p) => {
      p.prompt = 'Different prompt'
    },
    (p) => {
      p.scores!.control.mean = NaN
    },
  ]
  for (const change of changes) {
    const { data, pair, input } = fixture()
    change(pair)
    assert.equal(pairedResult(pair), undefined)
    assert.deepEqual(pairedMarks(pair), [])
    assert.throws(() => saveHarborNote(data, 'project', pair, 'criterion-0', input))
  }
})
test('Harbor reviewer notes are immutable and scoped to the exact pair, revision, arm and criterion', () => {
  const { pair, data, input } = fixture()
  const before = structuredClone(data)
  data.decisions[0].revision = 2
  const updated = saveHarborNote(data, 'project', pair, 'criterion-1', input)
  const rows = pairedMarks(pair)
  const history = criterionNotes(updated.reviews, pair, rows[1].control)
  assert.equal(history.length, 1)
  assert.equal(history[0].revision, 1)
  assert.equal(history[0].harborArm, 'skill')
  assert.equal(history[0].note, input.note.trim())
  assert.equal(history[0].action, 'comment')
  assert.equal(history[0].guidedId, undefined)
  assert.equal(criterionNotes(updated.reviews, pair, rows[0].control).length, 0)
  for (const other of [
    { ...pair, id: 'other' },
    { ...pair, revision: 2 },
    { ...pair, rubricHash: 'other' },
  ])
    assert.equal(criterionNotes(updated.reviews, other, rows[1].control).length, 0)
  assert.deepEqual(data.reviews, [])
  assert.deepEqual(updated.projects, before.projects)
  assert.deepEqual(updated.decisions, data.decisions)
  assert.throws(() => saveHarborNote(updated, 'project', pair, 'criterion-1', input))
  assert.throws(() => saveHarborNote(data, 'project', pair, 'criterion-1', { ...input, note: ' ' }))
  assert.throws(() => saveHarborNote(data, 'project', { ...pair }, 'criterion-1', input))
  assert.throws(() => saveHarborNote(data, 'other', pair, 'criterion-1', input))
})
