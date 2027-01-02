import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { addCriteria, blindGrade, testScore } from '../src/critic'
import { CalibrationLink } from '../src/judgeCalibration/Launch'
import {
  criterionLabel, fromProbe, type Item, type Suggestion,
} from '../src/judgeCalibration/development'
import { scoringVersion, setScoringVersion } from '../src/scoringVersion'
import type { Decision, Question } from '../src/types'

const question: Question = {
  id: 'question/1', kind: 'extraction_only', label: 'Visit', element: 'Visits',
  prompt: 'Which visit?', referenceAnswer: 'Private answer',
  criteria: [
    { id: 'original/penalty', text: 'Invents a visit.', importance: 'Low', dimension: '', scoring: 'Deduct' },
    { id: 'credit', text: 'Identifies day 30.', importance: 'High', dimension: '', scoring: 'Add' },
  ],
}

test('approved and Guided links carry the exact revision and IDs only on v2', (t) => {
  const previous = scoringVersion()
  t.after(() => setScoringVersion(previous))
  const decision = {
    id: 'rule#1', projectId: 'project & sample', guidedId: 'workflow',
    status: 'approved', revision: 4, questions: [question],
  } as Decision
  const props = { decision, question: question.id }
  setScoringVersion('2')
  const link = CalibrationLink(props)
  assert.ok(link)
  const url = new URL(link.props.href, 'https://studio.invalid')
  assert.equal(url.pathname, '/judge-calibration')
  assert.equal(url.search, '')
  assert.ok(url.hash.startsWith('#develop?'))
  assert.deepEqual(Object.fromEntries(new URLSearchParams(url.hash.slice('#develop?'.length))), {
    project: decision.projectId, decision: decision.id, question: question.id, revision: '4',
  })
  assert.equal(CalibrationLink({ ...props, question: 'stale' }), null)
  assert.equal(CalibrationLink({ ...props, decision: { ...decision, status: 'review' } }), null)
  assert.equal(CalibrationLink({ ...props, decision: { ...decision, questions: [question, question] } }), null)
  setScoringVersion('1')
  assert.equal(CalibrationLink(props), null)
})

test('Guided and Critic targets keep full rubric positions, original IDs and private source', () => {
  const item = {
    kind: question.kind,
    origin: { criterionIds: question.criteria.map(c => c.id) },
    criteria: question.criteria.map((c, i) => ({ ...c, id: 'export-' + i })),
  } as Item
  const probe: Suggestion = { kind: 'manual', answer: 'Day 31', criterionIndex: 0, origin: 'round-4' }
  const guided = fromProbe(item, { ...probe, source: 'Guided' })
  assert.equal(guided.provenance, 'Guided · round-4')
  assert.equal(guided.target, 'export-0')
  assert.equal(guided.replacement, probe.answer)
  assert.equal(criterionLabel(item, 0), 'C1 · Deduct · original/penalty')
  const critic = fromProbe(item, { ...probe, criterionIndex: 1 })
  assert.equal(critic.provenance, 'Critic · round-4')
  assert.equal(critic.target, 'export-1')
  assert.equal(criterionLabel(item, 1), 'C2 · Add · credit')
  assert.equal(fromProbe(item, { ...probe, criterionIndex: null }).target, undefined)
})

test('switching calibration availability leaves historical Add-only Critic diagnostics intact', (t) => {
  const previous = scoringVersion()
  t.after(() => setScoringVersion(previous))
  const before = structuredClone(question)
  for (const version of ['1', '2', '1'] as const) {
    setScoringVersion(version)
    assert.deepEqual(addCriteria(question.criteria), [question.criteria[1]])
    assert.equal(testScore(question.criteria, ['pass'], 'accept')?.points, '3 / 3')
    assert.deepEqual(blindGrade(question, 'Candidate').questions[0].criteria,
      [{ id: 'P-001/C-001', text: question.criteria[1].text, dimension: '' }])
  }
  assert.deepEqual(question, before)
})
