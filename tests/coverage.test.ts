import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { coverageMetrics } from '../src/coverageMetrics'
import { setScoringVersion } from '../src/scoringVersion'
import type { Decision, DecisionLink, Question } from '../src/types'
import type { Report } from '../src/calibration'

function makeQ(id: string): Question {
  return {
    id,
    prompt: 'Prompt ' + id,
    label: 'Case ' + id,
    kind: 'extraction_only',
    element: 'Safety',
    criteria: [
      { id: 'c-' + id, text: 'Correct', dimension: '', importance: 'High', scoring: 'Add' },
    ],
  }
}
function makeD(id: string, questions: Question[] = []): Decision {
  return {
    id,
    projectId: 'project',
    trialId: 'trial',
    title: id,
    category: 'Safety',
    rule: 'Rule ' + id,
    revision: 1,
    status: 'approved',
    author: 'Test',
    updated: 't',
    history: [],
    scope: 'Synthetic',
    exceptions: '',
    evidence: [{ sectionId: 's', quote: 'Test excerpt' }],
    questions,
  }
}
function link({ id, revision, title, rule, scope, exceptions }: Decision): DecisionLink {
  return { id, revision, title, rule, scope, exceptions }
}
function card(d: Decision, q: Question): Report {
  return {
    id: 'score-1',
    projectId: d.projectId,
    trialId: d.trialId,
    reviewer: 'Judge',
    time: 't',
    mode: 'manual',
    taskId: 'task',
    instructionHash: 'ih',
    rubricHash: 'rh',
    answers: { 'P-001': 'Test answer' },
    verdicts: { 'P-001/a': 'fail' },
    scores: {
      version: 'v1',
      mean: 0,
      questions: [{ id: 'P-001', earned: 0, possible: 3, score: 0 }],
      dimensions: {},
    },
    links: [
      {
        question: 'P-001',
        prompt: q.prompt,
        decisionId: d.id,
        decision: d.title,
        revision: d.revision,
        evidence: d.evidence,
        questionId: q.id,
        criteria: [
          {
            id: 'P-001/a',
            question: 'P-001',
            dimension: '',
            importance: 'High',
            text: 'Correct',
            criterionId: q.criteria[0].id,
          },
        ],
      },
    ],
  }
}
test('each prompt counts once, secondary rules can be covered across categories', () => {
  const q = makeQ('q')
  const owner = makeD('d', [q]),
    second = makeD('second')
  second.category = 'Endpoints'
  q.linkedDecisions = [link(second), link(second)]
  const metrics = coverageMetrics(
    { decisions: [owner, second], calibrations: [card(owner, q)] },
    'project',
  )
  assert.equal(metrics.questions, 1)
  assert.equal(metrics.linked, 1)
  assert.equal(metrics.represented, 2)
  assert.equal(metrics.scored, 1)
  assert.equal(metrics.rows[1].secondary, 1)
  assert.deepEqual(
    metrics.categories.map((c) => c.withScores),
    [1, 1],
  )
  assert.ok(!metrics.unlisted.includes('Endpoints'))
})
test('trial and project filters exclude unrelated questions, stale links and foreign scorecards', () => {
  const q = makeQ('q')
  const owner = makeD('owner', [q]),
    linkTarget = makeD('secondary'),
    foreign = makeD('foreign', [makeQ('z')]),
    another = makeD('another', [makeQ('a')])
  foreign.projectId = 'other'
  another.trialId = 'trial2'
  q.linkedDecisions = [link(linkTarget), link(another), link(foreign)]
  linkTarget.rule = 'Revised in draft'
  const data = {
    decisions: [owner, linkTarget, foreign, another],
    calibrations: [
      { ...card(owner, q), trialId: 'trial2' },
      { ...card(owner, q), projectId: 'other' },
    ],
  }
  const metrics = coverageMetrics(data, 'project', 'trial')
  assert.equal(metrics.rows.length, 2)
  assert.equal(metrics.questions, 1)
  assert.equal(metrics.stale, 1)
  assert.equal(metrics.linked, 0)
  assert.equal(metrics.represented, 1)
  assert.equal(metrics.scored, 0)
  assert.equal(coverageMetrics(data, 'project').questions, 2)
  assert.equal(coverageMetrics(data, 'other').questions, 1)
  assert.equal(coverageMetrics(data, 'missing').rows.length, 0)
})
test('repeated judges count once. Old revisions, old rubrics, blank answers and simulations are not current tests', () => {
  const q = makeQ('q'),
    owner = makeD('owner', [q]),
    current = card(owner, q)
  const old = card(owner, q)
  old.links[0].revision = 0
  const outdated = card(owner, q)
  outdated.links[0].criteria[0].text = 'Changed'
  const ignored: Report[] = [
    old,
    outdated,
    { ...current, mode: 'simulation' },
    { ...current, answers: { 'P-001': '  ' } },
  ]
  assert.equal(
    coverageMetrics({ decisions: [owner], calibrations: ignored }, 'project').untested,
    1,
  )
  const metrics = coverageMetrics(
    { decisions: [owner], calibrations: [...ignored, current, { ...current, mode: 'ai' }] },
    'project',
  )
  assert.equal(metrics.scored, 1)
  assert.equal(metrics.untested, 0)
  owner.status = 'review'
  const pending = coverageMetrics({ decisions: [owner], calibrations: [current] }, 'project')
  assert.equal(pending.scored, 0)
  assert.equal(pending.approved, 0)
  assert.equal(pending.questions, 1)
})
test('only v2 allows mixed criteria, with Add credit required in every dimension', (t) => {
  const q = makeQ('q')
  const owner = makeD('d', [q])
  const gaps = () => coverageMetrics({ decisions: [owner] }, 'project').rubricGaps
  q.criteria.push({ ...q.criteria[0], id: 'extra', text: 'Avoids error', scoring: 'Deduct' })
  assert.equal(gaps(), 1)
  setScoringVersion('2')
  t.after(() => setScoringVersion('1'))
  assert.equal(gaps(), 0)
  q.kind = 'derivation_required'
  q.criteria[0].dimension = 'Inputs used'
  q.criteria[1].dimension = 'Method'
  q.criteria.push({ ...q.criteria[0], id: 'value', text: 'Value', dimension: 'Calculated value' })
  assert.equal(gaps(), 1)
  q.criteria.push({ ...q.criteria[0], id: 'method', text: 'Formula', dimension: 'Method' })
  assert.equal(gaps(), 0)
})

test('an untagged scorecard cannot follow an Add criterion changed to Deduct', () => {
  const q = makeQ('q')
  const owner = makeD('d', [q])
  const saved = card(owner, q)
  const scored = () => coverageMetrics({ decisions: [owner], calibrations: [saved] }, 'project').scored
  assert.equal(scored(), 1)
  q.criteria[0].scoring = 'Deduct'
  assert.equal(scored(), 0)
  saved.links[0].criteria[0].scoring = 'Deduct'
  assert.equal(scored(), 0)
})

test('rubric checks include incomplete derivations and duplicated criteria. Blank prompts do not cover a rule', () => {
  const missing = makeQ('empty'),
    duplicate = makeQ('dup'),
    derivation = makeQ('derivation'),
    blank = makeQ('blank')
  missing.criteria = []
  duplicate.criteria.push({ ...duplicate.criteria[0], id: 'duplicate', text: 'CORRECT ' })
  derivation.kind = 'derivation_required'
  blank.prompt = ' '
  const d = makeD('d', [missing, duplicate, derivation]),
    empty = makeD('empty', [blank])
  empty.evidence = []
  const m = coverageMetrics({ decisions: [d, empty] }, 'project')
  assert.equal(m.blank, 1)
  assert.equal(m.questions, 3)
  assert.equal(m.represented, 1)
  assert.equal(m.rubricGaps, 3)
  assert.ok(m.rows[1].needsEvidence)
})
