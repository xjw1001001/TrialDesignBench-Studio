// Called by run.py with a synthetic Python import on stdin.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { indexProtocol } from '../../src/guided/protocol'
import { handoff } from '../../src/paper/handoff'
import type { Edition, PaperItem } from '../../src/paper/types'
import type { Attempt, Grade } from '../../src/aiRuns'
import type { Report, Mapping } from '../../src/calibration'
import type { Decision, Project, Studio, Trial } from '../../src/types'
import { compareRuns, evaluationSets } from '../../src/evaluationMetrics'
import { agreement, counterparts } from '../../src/agreement'
import { findings } from '../../src/feedback'

const scope = { projectId: 'p', trialId: 't', instructionHash: 'a'.repeat(64), rubricHash: 'b'.repeat(64) }
const question = 'P-001', id = question + '/c', prompt = 'Is synthetic day 30 included?'
const links: Mapping = [{
  question, questionId: 'q', decisionId: 'd', decision: 'Window', revision: 1, prompt, evidence: [],
  criteria: [{ id, question, dimension: 'extraction', importance: 'High', text: 'Includes day 30.', criterionId: 'c' }],
}]

function sample(index: 1 | 2, version: string, weight = 3) {
  const time = '2026-02-01T00:00:0' + index + 'Z'
  const receipt = {
    time, model: 'fixture', requestedModel: 'fixture', status: 'completed' as const,
    host: 'local', requestHash: String(index).repeat(64), elapsedMs: 1, inputTokens: 1, outputTokens: 1,
  }
  const attempt: Attempt = {
    ...scope, id: 'run' + index, taskId: 'task',
    items: [{ id: question, prompt, answer: index === 1 ? 'Yes' : 'No', code: '' }],
    receipt: { ...receipt, id: 'answer' + index, operation: 'answer' },
  }
  const score = index === 1 ? 1 : 0
  const row = { id: question, score, earned: score * weight, possible: weight }
  const dimensions = { extraction: score }
  const grade: Grade = {
    ...scope, id: 'grade' + index, attemptId: attempt.id, links,
    receipt: { ...receipt, id: 'judge' + index, operation: 'judge', requestHash: String(index + 2).repeat(64) },
    marks: [{ id, verdict: score ? 'pass' : 'fail', rationale: 'Synthetic judgment.' }],
  }
  const report: Report = {
    ...scope, id: 'card' + index, mode: 'ai', reviewer: 'fixture', gradeId: grade.id, links, time,
    taskId: attempt.taskId, answers: { [question]: attempt.items[0].answer },
    verdicts: { [id]: grade.marks[0].verdict },
    scores: version === '2' ? {
      version: '2', schemaVersion: '2', packageVersion: '1.8.0',
      revision: '1e44f0a024c29d842b143dec7ae5442df983d52f',
      weights: { High: weight, Medium: 2, Low: 1 }, rubricPenalty: 0, mean: score, dimensions,
      questions: [{ ...row, penalty: 0, counts: { pass: score, fail: 1 - score, unclear: 0, error: 0 } }],
    } : { version, mean: score, dimensions, questions: [row] },
  }
  return { attempt, grade, report }
}

function inspect(left: string, right: string, weight = 3) {
  const one = sample(1, left), two = sample(2, right, weight)
  const data: Studio = {
    projects: [], trials: [], decisions: [], reviews: [],
    aiAttempts: [one.attempt, two.attempt], aiGrades: [one.grade, two.grade],
    calibrations: [one.report, two.report],
  }
  const before = structuredClone(data)
  const { sets, excluded } = evaluationSets(data, 'p', 't')
  const groups = sets.map((s) => s.runs.length).sort()
  assert.equal(groups.reduce((sum, n) => sum + n, 0) + excluded, 2)
  // The UI uses evaluationSets. Also exercise the exported comparison function directly.
  const combined = { id: 'both', judge: 'fixture · local', runs: [one, two], regrades: 0 }
  let comparison: ReturnType<typeof compareRuns> | undefined
  try {
    comparison = compareRuns(combined)
  } catch (e) {
    assert.match(String(e), /version|scor|weight|incompatible/i)
  }
  if (comparison) {
    assert.deepEqual(comparison.runs.map((r) => r.score), [1, 0])
    assert.equal(comparison.scoringVersion, left)
  }
  assert.deepEqual(data, before)
  return { groups, excluded, directAccepted: !!comparison, directVersion: comparison?.scoringVersion }
}

function pair(humanVersion: string, aiVersion: string, differentRubric = false, weight = 3) {
  // Same saved response. The reviewers disagree on its only criterion.
  const { attempt, grade, report } = sample(2, aiVersion)
  const human: Report = {
    ...report, id: 'manual', mode: 'manual', reviewer: 'Reviewer', attemptId: attempt.id,
    verdicts: { [id]: 'pass' }, scores: sample(1, humanVersion, weight).report.scores,
  }
  delete human.gradeId
  if (differentRubric) human.rubricHash = 'c'.repeat(64)
  const data: Studio = {
    projects: [], trials: [], decisions: [], reviews: [],
    aiAttempts: [attempt], aiGrades: [grade], calibrations: [human, report],
  }
  const before = structuredClone(data)
  const matched = counterparts(report, data).length === 1
  assert.equal(counterparts(human, data).length, Number(matched))
  const disputed = findings(data, 'p', report.id).some((row) => row.disagreement)
  let result: ReturnType<typeof agreement> | undefined
  try {
    result = agreement(human, report)
  } catch (e) {
    assert.match(String(e), /version|scor|same task|rubric|incompatible/i)
  }
  if (result) assert.deepEqual([result.same, result.total, result.differences.length], [0, 1, 1])
  assert.deepEqual(data, before)
  return { matched, agreementAccepted: !!result, disputed }
}

async function checkHandoff() {
  const { project, trial, decision, item, origin } = JSON.parse(readFileSync(0, 'utf8')) as {
    project: Project
    trial: Trial
    decision: Decision
    item: PaperItem
    origin: Edition['origins'][string]
  }
  const protocol = await indexProtocol('Synthetic protocol', trial.sections.map(s => s.text))
  trial.workflowProtocol = protocol
  decision.evidence[0].sectionId = protocol.sections[0].id
  const edition: Edition = {
    id: 'v1', paper: 'test', parent: null, owner: 'Reviewer', created: '', number: 1,
    note: 'Mixed source', count: 1, project: project.id, trial: trial.id, items: [item],
    protocolHash: protocol.hash, sources: { Protocol: 'test' }, sapIds: [], defaultSap: false,
    baseline: '', retired: [], origins: { [item.id]: origin },
  }
  const original = structuredClone(decision)
  assert.deepEqual(item.criteria.map(c => c.id), ['C002', 'C003'])
  const ambiguous = { ...origin, criterionIds: [...origin.criterionIds].reverse() }
  assert.throws(() => handoff(project, trial, [decision], 'Reviewer',
    { ...edition, origins: { [item.id]: ambiguous } }, item), /criterion IDs/)
  const session = handoff(project, trial, [decision], 'Reviewer', edition, item)
  const revised = session.heldDraft!.questions[0].criteria
  const expected = decision.questions[0].criteria.filter(c => c.scoring === 'Add')
  const actual = revised.filter(c => c.scoring === 'Add')
  assert.deepEqual(actual.map(c => c.text), expected.map(c => c.text))
  assert.deepEqual(revised.filter(c => c.scoring === 'Deduct'), original.questions[0].criteria.slice(0, 1))
  assert.deepEqual(decision, original)
  const sourceIds = expected.map(c => c.id)
  const returnedIds = actual.map(c => sourceIds.includes(c.id) ? c.id : '<new ID>')
  assert.deepEqual(returnedIds, sourceIds)
  return { sourceIds, returnedIds, idsPreserved: true, ambiguousMappingRejected: true }
}

const guided = await checkHandoff()
const sameVersion = ['1', '2'].map((version) => {
  const runs = inspect(version, version)
  const ratings = pair(version, version)
  assert.deepEqual(runs, { groups: [2], excluded: 0, directAccepted: true, directVersion: version })
  assert.deepEqual(ratings, { matched: true, agreementAccepted: true, disputed: true })
  return { version, runs, ratings }
})
const otherRubric = pair('1', '1', true)
assert.deepEqual(otherRubric, { matched: false, agreementAccepted: false, disputed: false })
const mixed = { runs: inspect('1', '2'), ratings: pair('1', '2') }
assert.deepEqual(mixed.runs.groups, [1, 1])
assert.equal(mixed.runs.directAccepted, false)
assert.deepEqual(mixed.ratings, otherRubric)
const unversioned = { runs: inspect('', ''), ratings: pair('1', '') }
assert.deepEqual(unversioned.runs.groups, [])
assert.equal(unversioned.runs.excluded, 2)
assert.equal(unversioned.runs.directAccepted, false)
assert.deepEqual(unversioned.ratings, otherRubric)
const differentWeights = inspect('1', '1', 1)
const differentV2Weights = inspect('2', '2', 1)
for (const result of [differentWeights, differentV2Weights]) {
  assert.deepEqual(result.groups, [1, 1])
  assert.equal(result.directAccepted, false)
}
for (const version of ['1', '2']) assert.deepEqual(pair(version, version, false, 1), otherRubric)
const blockers: string[] = []
if (!guided.idsPreserved) blockers.push('Guided handoff remaps Add IDs after an omitted Deduct criterion.')
console.log(JSON.stringify({ blockers, guided, sameVersion, otherRubric, mixed, unversioned, differentWeights, differentV2Weights }))
