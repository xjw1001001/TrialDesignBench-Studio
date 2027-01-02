import { strict as assert } from 'node:assert'
import { afterEach, beforeEach, test } from 'node:test'
import type { Receipt } from '../src/ai'
import type { Challenge } from '../src/critic'
import { setScoringVersion } from '../src/scoringVersion'
import type { Question } from '../src/types'
import { guidedJudge, markId, netPoints, type GuidedMark } from '../src/guided/diagnostics'
import { draftJudge, publicDraft, sameRubric, type DraftGrade, type DraftRun } from '../src/guided/draftRun'
import { planError, screenKey, screenResult } from '../src/guided/screening'
import type { Session } from '../src/guided/state'
import {
  conclusionFor, lockStress, recordStress, scoreMarks, stressRound, stressStatus, stressSummary,
} from '../src/guided/StressState'

beforeEach(() => setScoringVersion('2'))
afterEach(() => setScoringVersion('1'))

const q: Question = {
  id: 'visit', label: 'Private label', prompt: 'Which day?', kind: 'extraction_only',
  element: 'Visits', referenceAnswer: 'Private key',
  criteria: [
    { id: 'fault', text: 'Invents a visit.', dimension: '', importance: 'High', scoring: 'Deduct' },
    { id: 'minor', text: 'Cites a section.', dimension: '', importance: 'Low', scoring: 'Add' },
    { id: 'key', text: 'Reports day 4.', dimension: '', importance: 'High', scoring: 'Add' },
  ],
}
const marks: GuidedMark[] = q.criteria.map((_, i) => ({
  id: markId(i), verdict: i ? 'pass' : 'fail', rationale: 'Private mark',
}))
const keys = [markId(2)]
const credit = { total: 1, passed: 1, failed: [], unclear: [], status: 'pass' as const }
const policy = {
  version: '2', schemaVersion: '2' as const, packageVersion: '1.8.0' as const,
  revision: '1e44f0a024c29d842b143dec7ae5442df983d52f', weights: { High: 3, Medium: 2, Low: 1 },
  rubricPenalty: 0.75, dimensions: { extraction: 0.25 },
}
const row = {
  earned: 4, possible: 4, penalty: 3, score: 0.25,
  counts: { pass: 2, fail: 1, unclear: 0, error: 0 },
}
const score = { ...policy, ...row, conclusion: credit }
const cases: Challenge[] = ['Correct', 'Incorrect'].map((answer, index) => ({
  kind: 'manual', answer, expected: index ? 'reject' : 'accept', reason: '', criterionIndex: null,
}))

test('v2 keeps all signed rows in private judge order and maps only High Add keys locally', async (t) => {
  const run = { answer: 'Four', prompt: q.prompt, code: '', protocol: 'doc' } as DraftRun
  const blind = publicDraft({
    name: 'Source', hash: 'doc', url: '',
    sections: [{ id: '1', section: '1', page: '1', title: 'Public', text: 'Protocol' }],
  }, q.prompt)
  assert.doesNotMatch(JSON.stringify(blind), /Private|Invents|Deduct|scoring|key|fault|minor/)
  const judge = draftJudge(run, q, 'doc')
  assert.deepEqual(judge, guidedJudge(q, run.answer))
  assert.deepEqual(judge.questions[0].criteria.map(c => c.id), marks.map(m => m.id))
  assert.deepEqual(judge.questions[0].criteria.map(c => c.scoring), ['Deduct', 'Add', 'Add'])
  assert.doesNotMatch(JSON.stringify(judge), /Private|importance|referenceAnswer|key|fault|minor/)
  const packet = {
    ...policy, mean: row.score, questions: [{ id: 'P-001', ...row }], conclusion: credit,
  }
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(packet))
  await assert.rejects(scoreMarks(q, marks, [markId(0)]), /High Add/)
  await assert.rejects(scoreMarks(q, marks, [markId(1)]), /High Add/)
  await assert.rejects(scoreMarks(q, marks.slice(1)), /every Add and Deduct/)
  await assert.rejects(scoreMarks({ ...q, criteria: [q.criteria[0]] }, [marks[0]]), /Add row/)
  assert.equal(fetch.mock.calls.length, 0)
  assert.deepEqual(await scoreMarks(q, marks, keys), score)
  const [url, init] = fetch.mock.calls[0].arguments
  assert.equal(url, '/api/score-guided')
  assert.equal(init.headers['X-Studio-Scoring-Version'], '2')
  assert.deepEqual(JSON.parse(init.body), {
    question: q, verdicts: { fault: 'fail', minor: 'pass', key: 'pass' }, keyIds: ['key'],
  })
  for (const invalid of [
    { ...packet, version: '1' }, { ...packet, schemaVersion: '1' },
    { ...packet, weights: { ...policy.weights, High: 4 } },
    { ...packet, conclusion: { ...credit, failed: ['fault'] } },
  ]) {
    fetch.mock.mockImplementationOnce(async () => Response.json(invalid))
    await assert.rejects(scoreMarks(q, marks, keys))
  }
})

test('failed deductions floor at zero, unresolved ratings need review, versions stay separate', async (t) => {
  const floor = {
    ...row, id: 'P-001', earned: 1, score: 0, counts: { ...row.counts, fail: 2, pass: 1 },
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    ...policy, mean: 0, rubricPenalty: 0.25, dimensions: { extraction: 0 }, questions: [floor],
    conclusion: { ...credit, status: 'fail', passed: 0, failed: ['key'] },
  }))
  const failed = marks.map(m => m.id === keys[0] ? { ...m, verdict: 'fail' as const } : m)
  const saved = await scoreMarks(q, failed, keys)
  assert.deepEqual(saved.conclusion?.failed, keys)
  assert.equal(saved.penalty, 3)
  assert.equal(netPoints(saved), 0)
  assert.equal(saved.rubricPenalty, 0.25)
  const first = recordStress(lockStress(cases, 'Peer'), q, { index: 0, by: 'Peer', marks, score })
  const state = recordStress(first, q, { index: 1, by: 'Peer', marks: failed, score: saved })
  assert.match(stressSummary(state, q), /1\/4 \(expected full credit, mismatch/)
  assert.match(stressSummary(state, q), /0\/4 \(expected loss, match/)
  assert.equal(stressStatus(state, q).complete, true)
  for (const verdict of ['unclear', 'error'] as const) {
    const uncertain = marks.map((m, i) => i ? m : { ...m, verdict })
    const revised = recordStress(state, q, {
      index: 0, by: 'Peer', marks: uncertain, score: {
        ...score, score: 1, penalty: 0, rubricPenalty: 0, dimensions: { extraction: 1 },
        counts: { ...row.counts, fail: 0, [verdict]: 1 },
      },
    })
    assert.equal(stressStatus(revised, q).unclear, 1)
    assert.equal(stressStatus(revised, q).complete, false)
  }
  const incompatible = structuredClone(state)
  incompatible.rounds[0].results[0].score!.weights!.Medium = 12
  assert.equal(stressStatus(incompatible, q).scored, 0)
  assert.match(stressSummary(incompatible, q), /Incompatible/)
  const original = structuredClone(state)
  setScoringVersion('1')
  assert.equal(stressRound(state, q), undefined)
  const pending = recordStress(state, q, { index: 1, marks: marks.slice(0, 2), by: 'Peer' })
  assert.equal(pending.rounds.length, 2)
  setScoringVersion('2')
  assert.deepEqual(stressRound(pending, q), original.rounds[0])
  assert.deepEqual(state, original)
})

test('a preselected key can pass while net credit stays below the screen threshold', () => {
  const session = {
    revision: 1, draft: { rule: '', exceptions: '', evidence: [] },
  } as Session
  const models = ['A', 'B']
  const lock = {
    id: 's', scoringVersion: '2' as const, models, keys: ['key'], revision: 1, by: 'Peer',
    snapshot: screenKey(session, q, 'doc'), lockedAt: '2027-01-01',
  }
  assert.equal(planError(q, models, lock.keys), '')
  assert.match(planError(q, models, ['fault']), /High Add/)
  session.screens = [lock]
  session.draftRuns = models.map(model => {
    const receipt = (operation: string) => ({
      operation, status: 'completed', model, requestedModel: model, id: model + operation,
    }) as Receipt
    return {
      screenId: lock.id, revision: 1, prompt: q.prompt, protocol: 'doc', answer: 'Four', code: '',
      receipt: receipt('answer'), grades: [structuredClone({
        revision: 1, scoringVersion: '2', criteria: q.criteria, score, marks, receipt: receipt('judge'),
      }) as DraftGrade],
    }
  })
  const result = () => screenResult(session, q, 'doc')!
  assert.deepEqual(result().keys, keys)
  assert.equal(conclusionFor(q, marks, keys).status, 'pass')
  assert.equal(result().status, 'check_partial')
  const grade = session.draftRuns[0].grades[0]
  assert.equal(sameRubric(grade, q), true)
  const changed = structuredClone(q)
  changed.criteria[0].scoring = 'Add'
  assert.equal(sameRubric(grade, changed), false)
  assert.equal(screenResult(session, changed, 'doc'), undefined)
  const legacy = { ...grade, score: undefined, scoringVersion: undefined }
  assert.equal(sameRubric(legacy, q), false)
  grade.score!.weights!.Medium = 5
  assert.equal(result().status, 'incompatible')
  grade.score = { version: '1', score: 1, possible: 4, earned: 4 }
  assert.equal(result().status, 'incompatible')
  setScoringVersion('1')
  assert.equal(result().status, 'incompatible')
})
