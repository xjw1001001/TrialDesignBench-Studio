import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { answerPayload, type Attempt, type Grade } from '../src/aiRuns'
import type { Mapping, Report } from '../src/calibration'
import {
  canRevise,
  findings,
  recordFeedback,
  retests,
  revisionRequest,
  type FeedbackEvent,
} from '../src/feedback'
import type { Content, Decision, Studio } from '../src/types'

const time = (minute: number) => new Date(Date.UTC(2026, 0, 2, 10, minute)).toISOString()
const original = 'States the planned measurement day.'
const refined = 'States that the measurement is planned for day 14.'
const event = (
  kind: FeedbackEvent['kind'],
  minute: number,
  changes: Partial<FeedbackEvent> = {},
): FeedbackEvent => ({
  id: 'event-' + minute,
  kind,
  time: time(minute),
  reportId: 'agent',
  questionId: 'question-1',
  criterionId: 'rule-1',
  author: 'Local expert',
  cause: 'rubric',
  note: 'Review this criterion.',
  ...(kind === 'revision' ? { before: original, after: refined } : {}),
  ...changes,
})
const first = (s: Studio) =>
  findings(s, 'project', 'agent').find((f) => f.c.criterionId === 'rule-1')!

function sample() {
  const source: Content = {
    title: 'Measurement schedule',
    category: 'Endpoints',
    rule: 'Private decision text',
    scope: 'Study 1',
    exceptions: '',
    evidence: [{ sectionId: 's1', quote: 'Record the outcome on day 14.' }],
    questions: [
      {
        id: 'question-1',
        kind: 'extraction_only',
        label: 'Day',
        prompt: 'When is this outcome recorded?',
        referenceAnswer: 'Private answer key',
        element: 'Hypotheses/Endpoints',
        criteria: [original, 'Gives the source.'].map((text, i) => ({
          id: 'rule-' + (i + 1),
          text,
          importance: 'High',
          dimension: '',
          scoring: 'Add',
        })),
      },
    ],
  }
  const context = { projectId: 'project', trialId: 'trial' }
  const d: Decision = {
    ...context,
    ...source,
    id: 'decision',
    status: 'approved',
    author: 'Author',
    updated: time(0),
    revision: 1,
    history: [
      { revision: 1, submitted: time(0), author: 'Author', content: structuredClone(source) },
    ],
  }
  const q = source.questions[0]
  const links: Mapping = [
    {
      decisionId: d.id,
      decision: d.title,
      revision: 1,
      question: 'P-001',
      questionId: q.id,
      prompt: q.prompt,
      evidence: structuredClone(source.evidence),
      criteria: q.criteria.map((c, i) => ({
        id: 'P-001/c' + i,
        criterionId: c.id,
        text: c.text,
        importance: c.importance,
        dimension: c.dimension,
        question: 'P-001',
      })),
    },
  ]
  const common = { ...context, instructionHash: 'a'.repeat(64), rubricHash: 'b'.repeat(64) }
  const run: Attempt = {
    ...common,
    id: 'response',
    taskId: 'task',
    items: [{ id: 'P-001', prompt: q.prompt, answer: 'Agent answer', code: '' }],
    receipt: {
      id: 'call',
      model: 'Synthetic model',
      requestedModel: 'Synthetic model',
      operation: 'answer',
      time: time(1),
      host: 'localhost',
      inputTokens: null,
      outputTokens: null,
      elapsedMs: 1,
      status: 'completed',
      requestHash: 'c'.repeat(64),
    },
  }
  const grade: Grade = {
    ...common,
    links: structuredClone(links),
    id: 'grading',
    attemptId: run.id,
    receipt: { ...run.receipt, id: 'grade-call', operation: 'judge' },
    marks: links[0].criteria.map((c) => ({
      id: c.id,
      verdict: 'pass',
      rationale: 'Private grading rationale',
    })),
  }
  const ai: Report = {
    ...common,
    links,
    taskId: run.taskId,
    id: 'agent',
    mode: 'ai',
    gradeId: grade.id,
    time: time(2),
    reviewer: 'Model judge',
    answers: { 'P-001': 'Agent answer' },
    verdicts: { 'P-001/c0': 'pass', 'P-001/c1': 'pass' },
    scores: {
      version: '1',
      mean: 1,
      dimensions: {},
      questions: [{ id: 'P-001', score: 1, earned: 6, possible: 6 }],
    },
  }
  const manual: Report = {
    ...structuredClone(ai),
    id: 'human',
    reviewer: 'Human rater',
    attemptId: run.id,
    mode: 'manual',
    time: time(3),
    verdicts: { ...ai.verdicts, 'P-001/c0': 'fail' },
    scores: {
      version: '1',
      mean: 0.5,
      dimensions: {},
      questions: [{ id: 'P-001', score: 0.5, earned: 3, possible: 6 }],
    },
  }
  delete manual.gradeId
  const data: Studio = {
    projects: [],
    trials: [],
    decisions: [d],
    reviews: [],
    aiAttempts: [run],
    aiGrades: [grade],
    calibrations: [manual, ai],
  }
  return { data, d, ai, manual, run }
}

test('paired disputes surface once with a direct link to either report and no cross-project or simulated peers', () => {
  const { data, manual, ai } = sample()
  const others: Report[] = [
    { ...manual, id: 'simulation', mode: 'simulation' },
    { ...manual, id: 'foreign', projectId: 'elsewhere' },
  ]
  data.calibrations!.push(...others)
  const rows = findings(data, 'project')
  assert.equal(rows.length, 2)
  assert.deepEqual(
    rows.map((r) => [r.report.id, r.c.criterionId, r.disagreement, r.flagged]),
    [
      ['agent', 'rule-1', true, true],
      ['agent', 'rule-2', false, false],
    ],
  )
  assert.deepEqual(rows[0].peers, [manual])
  assert.deepEqual(findings(data, 'project', 'human')[0].peers, [ai])
  for (const report of others) assert.deepEqual(findings(data, 'project', report.id), [])
  const noted = recordFeedback(
    data,
    findings(data, 'project', 'human')[0],
    event('note', 4, { reportId: 'human' }),
  )
  assert.equal(findings(noted, 'project').filter((f) => f.report.id === 'human').length, 1)
  manual.rubricHash = 'x'.repeat(64)
  assert.equal(first(data).peers.length, 0)
  assert.equal(first(data).flagged, false)
  assert.equal(findings(data, 'project', 'human')[0].flagged, true)
})

test('only the explicit authoring request receives the target criterion, evidence and current note', () => {
  const { data, ai, run } = sample()
  const annotated = recordFeedback(
    data,
    first(data),
    event('note', 4, { note: 'Confidential prior comment' }),
  )
  const packet = revisionRequest(first(annotated), '   Require a specific day.   ')
  assert.deepEqual(Object.keys(packet).sort(), ['evidence', 'mode', 'text'])
  assert.equal(packet.mode, 'idea')
  assert.deepEqual(packet.evidence, ['Record the outcome on day 14.'])
  assert.deepEqual(JSON.parse(packet.text.slice(packet.text.indexOf('{'))), {
    question: ai.links[0].prompt,
    criterion: original,
    dimension: '',
    importance: 'High',
    reviewerFeedback: 'Require a specific day.',
  })
  assert.doesNotMatch(
    JSON.stringify(packet),
    /Confidential|Private|Local expert|Agent answer|Gives the source/,
  )
  const publicInput = answerPayload(
    { ...run, criteria: ai.links[0].criteria, instruction: 'Read the study.' },
    ai.links,
  )
  assert.deepEqual(publicInput, {
    instruction: 'Read the study.',
    questions: [{ id: 'P-001', prompt: ai.links[0].prompt }],
  })
})

test('a revision on a Deduct criterion keeps the original polarity', () => {
  const { data, d, ai } = sample()
  ai.links[0].criteria[0].scoring = 'Deduct'
  ai.links[0].criteria[1].scoring = 'Add'
  data.aiGrades![0].links = structuredClone(ai.links)
  ai.scores = {
    version: '2', schemaVersion: '2', packageVersion: '1.8.0',
    revision: '1e44f0a024c29d842b143dec7ae5442df983d52f',
    weights: { High: 3, Medium: 2, Low: 1 }, mean: 1, rubricPenalty: 0, dimensions: { extraction: 1 },
    questions: [{ id: 'P-001', score: 1, earned: 3, possible: 3, penalty: 0,
      counts: { pass: 2, fail: 0, unclear: 0, error: 0 } }],
  }
  const f = first(data)
  assert.equal(canRevise(d, f), false)
  d.questions[0].criteria[0].scoring = 'Deduct'
  assert.equal(canRevise(d, f), true)
  assert.match(revisionRequest(f, 'Clarify this deduction.').text, /"scoring":"Deduct"/)
  const updated = recordFeedback(data, f, event('revision', 5))
  assert.equal(updated.decisions[0].questions[0].criteria[0].scoring, 'Deduct')
  const later = structuredClone(ai)
  later.mode = 'manual'
  delete later.gradeId
  later.id = 'revised'
  later.rubricHash = 'e'.repeat(64)
  later.time = time(6)
  later.links[0].revision++
  later.links[0].criteria[0].text = refined
  updated.calibrations = [...updated.calibrations!, later]
  assert.equal(retests(updated, first(updated)).length, 1)
  later.links[0].criteria[0].scoring = 'Add'
  later.links[0].criteria[1].scoring = 'Deduct'
  assert.deepEqual(retests(updated, first(updated)), [])
})

test('only an unchanged current approved item is eligible for an atomic criterion revision', () => {
  const { data, d } = sample()
  const before = structuredClone(data)
  const f = first(data)
  const revision = event('revision', 5, { agent: 'Suggestion model' })
  assert.ok(canRevise(d, f))
  const updated = recordFeedback(data, f, revision)
  const next = updated.decisions[0]
  assert.deepEqual(data, before)
  assert.deepEqual(updated.feedback, [revision])
  assert.equal(next.revision, 2)
  assert.equal(next.author, revision.author)
  assert.equal(next.status, 'draft')
  assert.deepEqual(next.history, d.history)
  assert.deepEqual(
    next.questions[0].criteria.map((c) => c.text),
    [refined, 'Gives the source.'],
  )
  assert.equal(first(updated).c.text, original)
  assert.equal(canRevise(next, first(updated)), false)
  assert.equal(canRevise(undefined, f), false)
  const changes: ((copy: Decision) => void)[] = [
    (copy) => (copy.status = 'draft'),
    (copy) => (copy.status = 'review'),
    (copy) => (copy.status = 'changes'),
    (copy) => copy.revision++,
    (copy) => (copy.history = []),
    (copy) => (copy.id = 'elsewhere'),
    (copy) => (copy.trialId = 'elsewhere'),
    (copy) => (copy.projectId = 'elsewhere'),
    (copy) => (copy.questions[0].prompt += '?'),
    (copy) => (copy.questions[0].id = 'other'),
    (copy) => (copy.questions[0].criteria[0].id = 'other'),
    (copy) => (copy.questions[0].criteria[0].dimension = 'Method'),
    (copy) => (copy.questions[0].criteria[0].text = 'Changed'),
    (copy) => (copy.questions[0].criteria[0].importance = 'Low'),
  ]
  for (const change of changes) {
    const copy = structuredClone(d)
    change(copy)
    assert.equal(canRevise(copy, f), false, String(change))
    assert.throws(() => recordFeedback({ ...data, decisions: [copy] }, f, revision))
  }
  for (const patch of [{ before: 'Wrong' }, { after: '   ' }, { after: ' ' + original + ' ' }])
    assert.throws(() => recordFeedback(data, f, { ...revision, ...patch }))
})

test('notes and closure require the right open target and a human decision, then permit an explicit reopen', () => {
  const { data } = sample()
  const f = first(data)
  for (const patch of [
    { note: ' ' },
    { author: ' ' },
    { reportId: 'other' },
    { questionId: 'other' },
    { criterionId: 'other' },
  ])
    assert.throws(() => recordFeedback(data, f, event('note', 4, patch)))
  assert.throws(() => recordFeedback(data, f, event('reopen', 4)))
  assert.throws(() => recordFeedback({ ...data, calibrations: [] }, f, event('note', 4)))
  assert.throws(() =>
    recordFeedback(data, { ...f, report: { ...f.report, mode: 'simulation' } }, event('note', 4)),
  )
  const noted = recordFeedback(data, f, event('note', 4))
  assert.throws(() => recordFeedback(noted, f, event('resolve', 5)))
  assert.throws(() => recordFeedback(noted, first(noted), event('note', 4)))
  const closed = recordFeedback(noted, first(noted), event('resolve', 5))
  assert.equal(first(closed).closed, true)
  assert.equal(canRevise(closed.decisions[0], first(closed)), false)
  assert.throws(() => recordFeedback(closed, first(closed), event('note', 6)))
  const reopened = recordFeedback(closed, first(closed), event('reopen', 6))
  assert.equal(first(reopened).closed, false)
  assert.deepEqual(
    first(reopened).events.map((e) => e.kind),
    ['note', 'resolve', 'reopen'],
  )
})

test('retests start after feedback and exclude preloaded scores and paired ratings', () => {
  const { data, manual } = sample()
  const other = { ...manual, id: 'second-answer', time: time(4) }
  delete other.attemptId
  data.calibrations!.push(other)
  assert.deepEqual(retests(data, first(data)), [])
  const reviewed = recordFeedback(data, first(data), event('note', 5))
  assert.deepEqual(retests(reviewed, first(reviewed)), [])
  const later = { ...other, id: 'retest', time: time(6) }
  const paired = { ...manual, id: 'other-reviewer', time: time(7) }
  const rescored = { ...reviewed, calibrations: [...reviewed.calibrations!, later, paired] }
  assert.deepEqual(
    retests(rescored, first(rescored)).map((x) => x.report.id),
    ['retest'],
  )
  const closed = recordFeedback(
    rescored,
    first(rescored),
    event('resolve', 8, { retestId: later.id }),
  )
  const reopened = recordFeedback(closed, first(closed), event('reopen', 9))
  assert.deepEqual(retests(reopened, first(reopened)), [])
})

test('retest needs a later revision and respects stable IDs, public input and saved response identity', () => {
  const { data, manual } = sample()
  const revised = recordFeedback(data, first(data), event('revision', 4))
  const f = first(revised)
  const retest: Report = {
    ...structuredClone(manual),
    id: 'regrade',
    time: time(5),
    rubricHash: 'e'.repeat(64),
  }
  retest.links[0].revision = 2
  retest.links[0].criteria[0].text = refined
  retest.verdicts['P-001/c0'] = 'pass'
  const reject: ((r: Report) => void)[] = [
    (r) => (r.mode = 'simulation'),
    (r) => (r.trialId = 'other'),
    (r) => (r.projectId = 'other'),
    (r) => (r.time = time(4)),
    (r) => (r.links[0].revision = 1),
    (r) => (r.links[0].criteria[0].text = '  ' + original + '  '),
    (r) => (r.links[0].decisionId = 'other'),
    (r) => (r.links[0].questionId = 'other'),
    (r) => (r.links[0].criteria[0].criterionId = 'other'),
    (r) => (r.links[0].prompt += '?'),
    (r) => (r.answers['P-001'] = 'different answer'),
    (r) => (r.instructionHash = 'd'.repeat(64)),
    (r) => (r.taskId = 'other'),
    (r) => (r.scores.version = ''),
    (r) => (r.scores.version = '2'),
    (r) => (r.scores.questions[0].possible = 9),
    (r) => (r.links[0].criteria[0].importance = 'Low'),
  ]
  for (const change of reject) {
    const invalid = structuredClone(retest)
    change(invalid)
    const scenario = { ...revised, calibrations: [...revised.calibrations!, invalid] }
    assert.deepEqual(retests(scenario, f), [], String(change))
    assert.throws(() => recordFeedback(scenario, f, event('resolve', 8, { retestId: invalid.id })))
  }
  const reordered = structuredClone(retest)
  reordered.id = 'another-run'
  reordered.time = time(6)
  delete reordered.attemptId
  reordered.instructionHash = 'f'.repeat(64)
  reordered.links[0].question = 'P-007'
  reordered.links[0].criteria.reverse().forEach((c, i) => {
    c.id = 'P-007/c' + i
    c.question = 'P-007'
  })
  reordered.answers = { 'P-007': 'New response' }
  reordered.verdicts = { 'P-007/c0': 'fail', 'P-007/c1': 'unclear' }
  reordered.scores.questions[0].id = 'P-007'
  const rescored = { ...revised, calibrations: [...revised.calibrations!, retest, reordered] }
  const matches = retests(rescored, f)
  assert.deepEqual(
    matches.map((x) => [x.report.id, x.sameAttempt, x.publicChanged, x.changed, x.verdict]),
    [
      ['another-run', false, true, true, 'unclear'],
      ['regrade', true, false, true, 'pass'],
    ],
  )
  assert.equal(first(rescored).closed, false)
  assert.throws(() => recordFeedback(rescored, f, event('resolve', 7)))
  assert.throws(() => recordFeedback(rescored, f, event('note', 7, { retestId: retest.id })))
  const closed = recordFeedback(rescored, f, event('resolve', 7, { retestId: retest.id }))
  assert.equal(first(closed).closed, true)
  assert.equal(first(closed).events.at(-1)?.retestId, retest.id)
  const reopened = recordFeedback(closed, first(closed), event('reopen', 8))
  assert.equal(first(reopened).closed, false)
})
