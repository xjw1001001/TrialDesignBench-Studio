import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Content, Decision, Question, Studio, Trial } from '../src/types'
import { indexProtocol } from '../src/guided/protocol'
import { advanceQA, closeIssue, reopenQA, startQA, qaIssue } from '../src/guided/qa'
import { lockStress, recordStress, conclusionFor } from '../src/guided/StressState'
import { draftAnswer, draftJudge, publicDraft, sameRubric } from '../src/guided/draftRun'
import { planError, screenKey, screenResult } from '../src/guided/screening'
import type { Receipt } from '../src/ai'
import {
  panelInput,
  snapshot,
  reviewIssue,
  currentPanel,
  type PanelRun,
  type Finding,
} from '../src/guided/panel'
import {
  active,
  applySuggestion,
  begin,
  changeDifficulty,
  changeDraft,
  checkpoint,
  copyContent,
  current,
  draftError,
  pathFor,
  put,
  question,
  resolve,
  rewind,
  saveReview,
  sessionDifficulty,
  submit,
  validateContext,
  type Session,
} from '../src/guided/state'

const pid = 'fictional-project'
const owner = 'Morgan'
const reviewer = 'Riley'
const first = 'Visits count from day 1 through day 30, inclusive.'
const second = 'Visits on day 31 are excluded.'
const reload = <T>(data: T): T => JSON.parse(JSON.stringify(data))
const flow = (data: Studio) => data.projects[0].guided![0]

async function fixture() {
  const protocol = await indexProtocol('Synthetic protocol', [first, second])
  const trial: Trial = {
    id: 'trial',
    name: 'Fictional',
    title: 'Study visits',
    phase: '',
    indication: '',
    doi: '',
    sourceUrl: '',
    sourceName: 'Protocol',
    sections: [],
    workflowProtocol: protocol,
  }
  const evidence = protocol.sections.map((s) => ({ sectionId: s.id, quote: s.text }))
  const q: Question = {
    id: 'q',
    kind: 'extraction_only',
    element: 'Study visits',
    label: 'Final visit',
    prompt: 'Does day 30 count?',
    referenceAnswer: 'Yes, day 30 is included.',
    criteria: [
      { id: 'final', text: 'Includes day 30.', importance: 'High', dimension: '', scoring: 'Add' },
    ],
  }
  const content: Content = {
    title: 'Visit window',
    category: 'Other',
    scope: 'All visits',
    rule: first,
    exceptions: '',
    evidence: [evidence[0]],
    questions: [q],
  }
  const decision: Decision = {
    ...content,
    projectId: pid,
    trialId: trial.id,
    id: 'decision',
    status: 'approved',
    author: 'Taylor',
    revision: 1,
    updated: '2026-01-01',
    history: [
      { author: 'Taylor', revision: 1, content: structuredClone(content), submitted: '2026-01-01' },
    ],
    intake: { promptId: 'P-001', hash: 'synthetic-submission' },
  }
  const data: Studio = {
    trials: [trial],
    decisions: [decision],
    reviews: [],
    projects: [{ id: pid, name: 'Practice', trialIds: [trial.id], description: '' }],
  }
  const review = begin('review', trial, owner, decision, q)
  const proposal: Content = {
    ...content,
    evidence: [evidence[1]],
    questions: [
      {
        ...q,
        id: 'candidate',
        prompt: 'Does day 30 count? What about day 31?',
        referenceAnswer: 'Include day 30 and exclude day 31.',
        aiSource: { id: 'call', model: 'synthetic', time: '2026-02-01', evidenceIndex: 0 },
        criteria: [
          { ...q.criteria[0], id: 'new-id' },
          { ...q.criteria[0], id: 'late', text: 'Excludes day 31.' },
        ],
      },
    ],
  }
  const ready = (s: Session): Session => {
    const goal = checkpoint(s, owner, 'Set scope')
    const linked = checkpoint(
      { ...goal, verified: true, evidenceHash: protocol.hash },
      owner,
      'Read protocol',
    )
    return { ...linked, checked: true }
  }
  return { trial, decision, q, data, evidence, proposal, ready, review }
}

function reviewed(s: Session): Session {
  return { ...s, checked: true, checks: ['source', 'coverage', 'fair'], checksBy: reviewer }
}

test('difficulty is private authoring state and changing it invalidates only suggestions and checks', async () => {
  const { trial, proposal, review } = await fixture()
  const created = begin('propose', trial, owner)
  assert.equal(sessionDifficulty(created), 'hard')
  assert.equal(sessionDifficulty({ ...created, difficulty: undefined }), 'standard')
  assert.equal(sessionDifficulty(review), undefined)
  const initial = checkpoint(created, owner, 'Choose focus')
  const saved = reload({
    ...initial,
    draft: proposal,
    candidate: proposal,
    focusAdvice: { role: 'agent', text: 'Old suggestion' },
    critique: { findings: [], challenges: [] },
    checked: true,
  })
  const edited = { ...saved, ...changeDifficulty('standard') }
  assert.equal(edited.difficulty, 'standard')
  assert.equal(edited.candidate, undefined)
  assert.equal(edited.critique, undefined)
  assert.equal(edited.focusAdvice, undefined)
  assert.equal(edited.checked, false)
  assert.deepEqual(edited.draft, proposal)
  assert.equal(saved.checkpoints[0].difficulty, 'hard')
  assert.equal(sessionDifficulty(rewind(initial, 0)), 'hard')
})

test('panel preserves the original ID and private panel order without private answers or comments', async () => {
  const { trial, review, q } = await fixture()
  const s = {
    ...review,
    sourceLabel: 'P-007',
    draft: { ...review.draft, questions: [{ ...q, kind: 'derivation_required' as const }] },
    note: 'confidential note',
  }
  const first = panelInput(s, trial)
  assert.equal(first.prompts[0].id, 'P-007')
  assert.equal(first.rereview, false)
  assert.deepEqual(
    first.prompts[0].rubrics.map((r) => r.dimension),
    ['Inputs used', 'Calculated value', 'Method'],
  )
  assert.deepEqual(first.evidence, [s.draft.evidence[0].quote])
  assert.ok(!JSON.stringify(first).includes(q.referenceAnswer!))
  assert.ok(!JSON.stringify(first).includes(s.note))
  assert.throws(
    () =>
      panelInput(
        { ...s, draft: { ...s.draft, evidence: [{ sectionId: 'unknown', quote: 'invented' }] } },
        trial,
      ),
    /protocol/,
  )
})

test('a panel cannot approve an outstanding edit, a stale check or a different revision', async () => {
  const { review, trial, ready, data } = await fixture()
  const submitted = submit(data, pid, ready(review), owner)
  const s = reviewed(flow(submitted))
  const f: Finding = {
    id: 'one',
    prompt: 'P-001',
    where: 'question',
    summary: 'Clarify the window.',
    severity: 'unasked',
    reviewers: ['B'],
    reports: [],
    verification: 'pending',
    reopened: false,
    needs_r: false,
  }
  const run: PanelRun = {
    id: 'run',
    at: 'now',
    by: reviewer,
    external: true,
    requestHash: 'hash',
    revision: s.revision,
    snapshot: snapshot(s, trial),
    decisions: {},
    receipts: [],
    value: {
      reviewers: ['AF', 'B', 'C', 'D', 'E'],
      findings: [f],
      failed_checks: [],
      missing_checks: [],
      suppressed: [],
    },
  }
  const entry = { ...s, panels: [run] }
  assert.throws(() => resolve(submitted, pid, entry, reviewer, true), /each panel finding/)
  assert.ok(currentPanel(reload(entry), trial))
  assert.equal(currentPanel({ ...entry, revision: 99 }, trial), undefined)
  assert.equal(currentPanel({ ...entry, step: 1 }, trial), undefined)
  run.decisions.one = {
    by: reviewer,
    at: 'now',
    action: 'revise',
    finding: { ...f, verification: 'confirmed' },
  }
  assert.equal(panelInput(entry, trial).prior.length, 0)
  assert.throws(() => resolve(submitted, pid, entry, reviewer, true), /requires revision/)
  run.decisions.one = {
    by: reviewer,
    at: 'now',
    action: 'dismiss',
    finding: { ...f, verification: 'not confirmed', decision: 'not confirmed' },
  }
  assert.equal(panelInput(entry, trial).rereview, true)
  assert.equal(panelInput(entry, trial).prior.length, 1)
  const stale = { ...entry, revision: 99 }
  assert.match(reviewIssue(stale, trial, true), /fresh panel/)
  assert.match(
    reviewIssue(
      {
        ...entry,
        rChecks: {
          rows: [{ criterionId: 'final', method: 'nominal_p', source: 'p1', values: {} }],
          runs: [],
        },
      },
      trial,
      true,
    ),
    /current R checks/,
  )
  const approval = resolve(submitted, pid, entry, reviewer, true)
  assert.equal(approval.decisions[0].status, 'approved')
  assert.match(flow(approval).checkpoints.at(-1)!.summary, /5 reviewers/)
})

test('propose from an existing prompt without editing it, then submit a distinct item', async () => {
  const { trial, data, decision, q, evidence, ready } = await fixture()
  const original = structuredClone(data)
  const start = begin('propose', trial, owner, decision, q)
  assert.notEqual(start.questionId, q.id)
  assert.notEqual(start.decisionId, decision.id)
  assert.equal(start.sourceLabel, 'P-001')
  assert.deepEqual(start.anchor, q)
  assert.equal(question(start).prompt, '')
  assert.equal(pathFor(start), '#workflow/' + start.id)
  assert.ok(current(start))
  assert.throws(() => begin('review', trial, owner), /choose a question/i)
  assert.throws(() => begin('review', { ...trial, id: 'other' }, owner, decision, q), /this trial/)
  const next = {
    ...question(start),
    prompt: 'Does day 31 count?',
    referenceAnswer: 'No.',
    criteria: [{ ...question(start).criteria[0], text: 'Excludes day 31.' }],
  }
  const draft = {
    ...start.draft,
    title: 'Late visit',
    rule: second,
    evidence: [evidence[1]],
    questions: [next],
  }
  const pending = ready({ ...start, draft })
  // Optional diagnostics never block a valid Hard draft, even when partially run.
  assert.equal(flow(submit(data, pid, pending, owner)).step, 3)
  pending.screens = [
    {
      id: 'screen',
      by: owner,
      lockedAt: '2026-01-01',
      revision: pending.revision,
      models: ['fixture-a', 'fixture-b'],
      keys: [next.criteria[0].id],
      snapshot: screenKey(pending, next, trial.workflowProtocol!.hash),
    },
  ]
  assert.throws(() => submit(data, pid, start, owner), /confirm/i)
  assert.throws(() => submit(data, pid, { ...pending, checked: false }, owner), /confirm/i)
  assert.throws(() => submit(data, pid, pending, reviewer), /draft author/)
  const submitted = submit(data, pid, pending, owner)
  assert.match(flow(submitted).checkpoints.at(-1)!.summary, /Strong-model screen · pending/)
  assert.deepEqual(data, original)
  assert.equal(submitted.decisions.length, 2)
  assert.deepEqual(submitted.decisions[1], decision)
  const actual = submitted.decisions[0]
  assert.equal(actual.status, 'review')
  assert.equal(actual.guidedId, start.id)
  assert.equal(actual.revision, 1)
  assert.deepEqual(actual.history[0].content, draft)
  assert.equal(flow(submitted).step, 3)
  assert.equal(flow(submitted).checked, false)
  assert.throws(() => submit(submitted, pid, pending, owner), /changed elsewhere/i)
})

test('pause and restore a pending AI suggestion, then rewind only unsubmitted checkpoints', async () => {
  const { data, review, proposal, ready } = await fixture()
  const entry = { ...ready(review), paused: true, candidate: proposal }
  const resumed = flow(reload(put(data, pid, entry)))
  assert.equal(resumed.paused, true)
  assert.equal(resumed.step, 2)
  assert.deepEqual(
    resumed.checkpoints.map((c) => [c.by, c.step]),
    [
      [owner, 0],
      [owner, 1],
    ],
  )
  assert.deepEqual(resumed.candidate, proposal)
  assert.deepEqual(resumed.draft, review.original)
  assert.throws(() => submit(data, pid, { ...resumed, paused: false }, owner), /apply or discard/i)
  const prior = rewind(resumed, 1)
  assert.equal(prior.step, 1)
  assert.deepEqual(prior.checkpoints, resumed.checkpoints.slice(0, 1))
  assert.deepEqual(prior.past, resumed.checkpoints.slice(1))
  assert.equal(prior.checked, false)
  assert.equal(prior.verified, false)
  assert.equal(prior.candidate, undefined)
  assert.deepEqual(prior.draft, resumed.draft)
  assert.deepEqual(prior.original, review.original)
  assert.throws(() => rewind(prior, 2))
  assert.throws(() => rewind(prior, -1))
  const repeated = checkpoint(prior, owner, 'Checked the passage again')
  assert.equal(repeated.paused, false)
  assert.equal(repeated.checkpoints[1].summary, 'Checked the passage again')
  assert.deepEqual(repeated.past, prior.past)
})

test('reload tolerates key reordering and rejects stale content, versions, status and project ownership', async () => {
  const { data, decision, ready, review } = await fixture()
  const saved = reload(put(data, pid, ready(review)))
  const s = flow(saved)
  const reordered = JSON.parse(
    JSON.stringify(decision, (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).reverse())
        : v,
    ),
  )
  assert.ok(current(s, reordered))
  assert.equal(validateContext({ ...saved, decisions: [reordered] }, pid, s).d, reordered)
  for (const changed of [
    [],
    [{ ...decision, revision: 2 }],
    [{ ...decision, projectId: 'different' }],
    [{ ...decision, status: 'changes' as const }],
    [{ ...decision, rule: 'Altered after reload' }],
    [
      {
        ...decision,
        questions: [{ ...decision.questions[0], referenceAnswer: 'Changed reference' }],
      },
    ],
  ]) {
    const stale = { ...saved, decisions: changed }
    assert.throws(() => validateContext(stale, pid, s), /changed elsewhere/)
    assert.throws(() => submit(stale, pid, s, owner), /changed elsewhere/)
  }
  const detached = { ...saved, projects: [{ ...saved.projects[0], trialIds: [] }] }
  assert.throws(() => put(detached, pid, s), /no longer/)
  assert.throws(() => validateContext(detached, pid, s), /changed elsewhere/)
})

test('adopting a candidate retains the original, siblings and criterion identities, then remaps evidence', async () => {
  const { decision, q, trial, review, evidence, ready, proposal } = await fixture()
  const sibling = { ...q, id: 'sibling', prompt: 'When does the window begin?' }
  const shared = { ...decision, questions: [q, sibling] }
  const s = { ...ready(begin('review', trial, owner, shared, q)), candidate: proposal }
  const accepted = { ...s, ...applySuggestion(s, proposal) }
  assert.deepEqual(s.candidate, proposal)
  assert.equal(accepted.candidate, undefined)
  assert.equal(accepted.checked, false)
  assert.deepEqual(accepted.original, copyContent(shared))
  assert.deepEqual(accepted.base, copyContent(shared))
  assert.deepEqual(accepted.draft.questions[1], sibling)
  assert.deepEqual(accepted.draft.evidence, evidence)
  assert.deepEqual(
    question(accepted).criteria.map((c) => c.id),
    ['final', 'late'],
  )
  assert.equal(question(accepted).id, q.id)
  assert.equal(question(accepted).aiSource?.evidenceIndex, 1)
  assert.equal(question(review).prompt, q.prompt)
  const moved = { ...accepted, ...changeDraft(accepted, { evidence: [...evidence].reverse() }) }
  assert.equal(question(moved).aiSource?.evidenceIndex, 0)
  assert.equal(moved.verified, false)
  const removed = { ...moved, ...changeDraft(moved, { evidence: [evidence[0]] }) }
  assert.equal(question(removed).aiSource?.evidenceIndex, null)
  assert.match(draftError({ ...removed, verified: true }, trial, []), /relinked/)
  const edited = changeDraft(s, { rule: 'Edited manually' })
  assert.equal(edited.candidate, undefined)
  assert.equal(edited.checked, false)
})

test('submission requires verified protocol, answer, original task and derivation record where applicable', async () => {
  const { q, review, trial, decision, ready, data } = await fixture()
  const s = ready(review)
  const withQuestion = (change: Partial<Question>) => ({
    ...s,
    draft: { ...s.draft, questions: [{ ...q, ...change }] },
  })
  assert.equal(draftError(s, trial, [decision]), '')
  assert.match(draftError({ ...s, evidenceHash: 'other' }, trial, []), /protocol/)
  assert.match(draftError({ ...s, verified: false }, trial, []), /protocol/)
  const forged = {
    ...s,
    draft: { ...s.draft, evidence: [{ ...s.draft.evidence[0], quote: 'Fabricated' }] },
  }
  assert.throws(() => submit(data, pid, forged, owner), /protocol/)
  assert.match(draftError(withQuestion({ referenceAnswer: ' ' }), trial, []), /reference answer/)
  assert.match(
    draftError(withQuestion({ kind: 'derivation_required' }), trial, []),
    /R verification/,
  )
  assert.match(
    draftError(withQuestion({ criteria: [...q.criteria, ...q.criteria] }), trial, []),
    /duplicate/,
  )
  const duplicate = {
    ...decision,
    id: 'existing',
    questions: [{ ...q, prompt: '  DOES   day 30 count? ' }],
  }
  assert.match(draftError(s, trial, [duplicate]), /already exists/)
  const wrongSource = { ...decision, evidence: [{ sectionId: 'sap:p1', quote: first }] }
  const opened = begin('review', trial, owner, wrongSource, q)
  assert.deepEqual(opened.draft.evidence, [])
  assert.deepEqual(opened.original?.evidence, wrongSource.evidence)
})

test('feedback preserves the exact version, question, criterion, human author and intake hash', async () => {
  const { review, q, data, decision } = await fixture()
  const s = { ...review, target: q.criteria[0].id }
  const note = 'Confirm day 30 is included.'
  const saved = saveReview(data, s, decision, reviewer, 'comment', '  ' + note + ' ')
  const [r] = saved.reviews
  assert.equal(r.note, note)
  assert.equal(r.guidedId, s.id)
  assert.equal(r.reviewer, reviewer)
  assert.equal(r.decisionId, decision.id)
  assert.equal(r.questionId, q.id)
  assert.equal(r.criterionId, 'final')
  assert.equal(r.target, 'Scoring criterion')
  assert.equal(r.submissionHash, decision.intake?.hash)
  assert.equal(r.revision, 1)
  assert.equal(data.reviews.length, 0)
  assert.equal(saveReview(saved, s, decision, reviewer, 'comment', note), saved)
  assert.throws(() => saveReview(saved, s, decision, reviewer, 'comment', ' '), /review note/)
  const extra = saveReview(saved, { ...s, target: 'evidence' }, decision, reviewer, 'comment', note)
  assert.equal(extra.reviews.length, 2)
  assert.equal(extra.reviews[0].target, 'Protocol evidence')
  assert.equal(extra.reviews[0].criterionId, undefined)
  assert.deepEqual(extra.reviews[1], r)
})

test('approval requires three checks by the independent reviewer and unlocks contribution', async () => {
  const { data, review, ready, decision } = await fixture()
  const pending = reload(submit(data, pid, ready(review), owner))
  const s = reviewed(flow(pending))
  assert.equal(s.step, 3)
  assert.equal(s.revision, 2)
  assert.deepEqual(s.original, copyContent(decision))
  assert.throws(() => rewind(s, 2), /submitted/i)
  assert.throws(() => resolve(pending, pid, s, ' MORGAN ', true), /another reviewer/)
  assert.throws(() => resolve(pending, pid, s, 'Other', true), /checks/)
  const edited = { ...s, draft: { ...s.draft, title: 'Edited after submission' } }
  assert.throws(() => resolve(pending, pid, edited, reviewer, true), /current submitted version/)
  assert.throws(
    () => resolve(pending, pid, { ...edited, note: 'Revisit.' }, reviewer, false),
    /current submitted version/,
  )
  for (const incomplete of [
    { checked: false },
    { checksBy: undefined },
    { checks: ['source', 'coverage'] },
  ]) {
    assert.throws(() => resolve(pending, pid, { ...s, ...incomplete }, reviewer, true), /checks/)
  }
  const approved = resolve(pending, pid, s, reviewer, true)
  const complete = flow(approved)
  assert.equal(complete.step, 4)
  assert.deepEqual(
    complete.checkpoints.map((c) => c.step),
    [0, 1, 2, 3],
  )
  assert.equal(complete.checkpoints[3].by, reviewer)
  assert.equal(approved.decisions[0].status, 'approved')
  assert.equal(approved.reviews[0].action, 'approved')
  assert.equal(approved.reviews[0].revision, 2)
  assert.equal(approved.reviews[0].reviewer, reviewer)
  assert.equal(active(approved.projects[0], approved.decisions[0], question(s)), complete)
  assert.throws(() => resolve(approved, pid, s, reviewer, true), /changed elsewhere/)
  assert.equal(pending.decisions[0].status, 'review')
})

test('a first guided revision preserves an imported source without local revision history', async () => {
  const { data, decision, review, proposal, ready } = await fixture()
  const imported = { ...data, decisions: [{ ...decision, history: [] }] }
  const edited = ready({ ...review, ...applySuggestion(review, proposal) })
  const pending = reload(submit(imported, pid, edited, owner))
  const result = resolve(
    pending,
    pid,
    { ...flow(pending), note: 'Clarify the cases.' },
    reviewer,
    false,
  )
  const [original, candidate] = result.decisions[0].history
  assert.equal(original.author, decision.author)
  assert.equal(original.revision, decision.revision)
  assert.deepEqual(original.content, copyContent(decision))
  assert.deepEqual(candidate.content, edited.draft)
  assert.deepEqual(flow(result).anchor, decision.questions[0])
  assert.deepEqual(flow(result).draft, edited.draft)
  assert.deepEqual(imported.decisions[0].history, [])
})

test('downloaded JSON remains discoverable for handoff until external contribution is recorded', async () => {
  const { data, ready, review } = await fixture()
  const pending = submit(data, pid, ready(review), owner)
  const approved = resolve(pending, pid, reviewed(flow(pending)), reviewer, true)
  const handoff = checkpoint(flow(approved), owner, 'Prepared release')
  assert.equal(handoff.step, 5)
  for (const mode of ['downloaded', 'manual', 'uploaded'] as const) {
    const receipt = {
      mode,
      trialId: handoff.trialId,
      username: owner,
      at: '2026-01-03',
      count: 1,
      hash: 'synthetic',
    }
    const stored = reload(put(approved, pid, { ...handoff, receipt }))
    const open = active(stored.projects[0], stored.decisions[0], question(handoff))
    assert.equal(open?.id, mode === 'downloaded' ? handoff.id : undefined)
    assert.deepEqual(flow(stored).receipt, receipt)
  }
})

test('requested changes reopen drafting and retain both submissions and all prior feedback', async () => {
  const { data, review, ready, decision, q, proposal } = await fixture()
  const initial = saveReview(
    data,
    review,
    decision,
    owner,
    'comment',
    'Test the first excluded day.',
  )
  const s = { ...ready(review), ...applySuggestion(review, proposal), checked: true }
  const pending = submit(initial, pid, s, owner)
  const submitted = reviewed(flow(pending))
  assert.throws(() => resolve(pending, pid, submitted, reviewer, false), /review note/)
  const request = { ...submitted, target: 'late', note: 'Please label hypothetical days.' }
  const returned = reload(resolve(pending, pid, request, reviewer, false))
  const reopened = flow(returned)
  assert.equal(reopened.step, 2)
  assert.deepEqual(
    reopened.checkpoints.map((c) => c.step),
    [0, 1],
  )
  assert.deepEqual(
    reopened.past.map((c) => c.step),
    [2],
  )
  assert.equal(reopened.checked, false)
  assert.deepEqual(reopened.checks, [])
  assert.equal(returned.reviews[0].action, 'changes')
  assert.equal(returned.reviews[0].criterionId, 'late')
  assert.equal(returned.reviews[0].revision, 2)
  assert.equal(returned.decisions[0].status, 'changes')
  const amended = {
    ...question(reopened),
    prompt: 'Hypothetical visits occur on days 30 and 31. Which count?',
  }
  const edit = { ...reopened, ...changeDraft(reopened, { questions: [amended] }), checked: true }
  const again = submit(returned, pid, edit, owner)
  const approved = resolve(again, pid, reviewed(flow(again)), reviewer, true)
  const [record] = approved.decisions
  assert.deepEqual(
    record.history.map((r) => r.revision),
    [1, 2, 3],
  )
  assert.deepEqual(
    record.history.map((r) => r.content.questions[0].prompt),
    [q.prompt, proposal.questions[0].prompt, amended.prompt],
  )
  assert.deepEqual(
    approved.reviews.map((r) => [r.revision, r.action]),
    [
      [3, 'approved'],
      [2, 'changes'],
      [1, 'comment'],
    ],
  )
  assert.deepEqual(approved.reviews[2], initial.reviews[0])
  assert.deepEqual(data.decisions[0], decision)
})

test('draft trials separate public tasks from grading and invalidate only affected results', async () => {
  const { trial, q } = await fixture()
  const doc = trial.workflowProtocol!
  const payload = publicDraft(doc, q.prompt)
  assert.deepEqual(payload, {
    instruction: doc.sections.map((p) => p.title + '\n' + p.text).join('\n\n'),
    questions: [{ id: 'P-001', prompt: q.prompt }],
  })
  const receipt = { operation: 'answer', status: 'completed' } as Receipt
  const row = { id: 'P-001', answer: 'Yes.', code: 'plain text only' }
  const run = draftAnswer({ value: { answers: [row] }, receipt }, doc.hash, q.prompt, 1)
  assert.throws(() =>
    draftAnswer({ value: { answers: [row, row] }, receipt }, doc.hash, q.prompt, 1),
  )
  assert.throws(() => draftJudge(run, { ...q, prompt: 'Modified' }, doc.hash), /new answer/)
  assert.throws(() => draftJudge(run, q, 'another protocol'), /new answer/)
  const edited = { ...q, criteria: [{ ...q.criteria[0], text: 'Check the date.' }] }
  const judge = draftJudge(run, edited, doc.hash)
  assert.equal(judge.questions[0].code, row.code)
  assert.equal(judge.questions[0].criteria[0].text, edited.criteria[0].text)
  assert(!JSON.stringify(judge).includes(q.referenceAnswer!))
  const grade = { criteria: q.criteria, receipt, marks: [], revision: 1 }
  assert(sameRubric(grade, reload(q)))
  assert(!sameRubric(grade, edited))
})

test('QA holds the original, requires fresh retesting and records explicit independent closure', async () => {
  const { trial, review, data, q, decision } = await fixture()
  const hash = trial.workflowProtocol!.hash
  let s: Session = checkpoint({ ...review, qa: startQA() }, owner, 'Gap')
  assert.throws(() => advanceQA(s, trial, owner), /Verify/)
  s = { ...s, verified: true, evidenceHash: hash }
  s.qa = advanceQA(s, trial, owner)
  s.qa = advanceQA(s, trial, owner)
  s = reload(s)
  assert.equal(s.qa?.stage, 2)
  assert.equal(reopenQA(s, 0).qa?.past.length, 2)
  const locked = lockStress(
    [
      {
        kind: 'omission',
        expected: 'reject',
        answer: 'An incomplete answer.',
        reason: 'No date',
        criterionIndex: null,
      },
    ],
    owner,
  )
  const mark = { id: 'P-001/C-001', verdict: 'pass' as const, rationale: 'Synthetic' }
  const score = { earned: 3, possible: 3, score: 1, version: '1' }
  s.stress = recordStress(locked, q, { index: 0, by: owner, marks: [mark], score }, hash, 1)
  s.qa = advanceQA(s, trial, owner)
  s.note = 'Missing assessment of the last date.'
  assert.match(qaIssue(s, trial, true), /expectation/)
  const noted = saveReview(data, s, decision, owner, 'comment', s.note)
  s = checkpoint({ ...s, qa: advanceQA(s, trial, owner), note: '' }, owner, 'Open revision')
  const revised = { ...q, prompt: 'Is the final visit included?' }
  s = { ...s, ...changeDraft(s, { questions: [revised] }), checked: true }
  const reopened = rewind(s, 1)
  assert.equal(question(reopened).prompt, q.prompt)
  assert.equal(reopened.heldDraft?.questions[0].prompt, revised.prompt)
  assert.throws(() => submit(noted, pid, s, owner), /locked answers/)
  s.stress = recordStress(
    s.stress!,
    revised,
    {
      index: 0,
      by: owner,
      marks: [{ ...mark, verdict: 'fail' }],
      score: { ...score, earned: 0, score: 0 },
    },
    hash,
    2,
  )
  const submitted = reload(submit(noted, pid, s, owner))
  const checked = reviewed(flow(submitted))
  assert.match(closeIssue(checked, trial), /Explain/)
  assert.throws(() => resolve(submitted, pid, checked, reviewer, true), /Explain/)
  checked.note = 'Confirmed retest and inspected original rule.'
  assert.throws(() => resolve(submitted, pid, checked, owner, true), /another reviewer/)
  const closed = resolve(submitted, pid, checked, reviewer, true)
  assert.equal(flow(closed).qa?.resolution?.by, reviewer)
  assert.equal(flow(closed).qa?.resolution?.revision, 2)
  assert.equal(flow(closed).qa?.points.length, 4)
  assert.equal(flow(closed).stress?.rounds.length, 2)
  assert.equal(closed.reviews[1].note, noted.reviews[0].note)
  assert.equal(closed.decisions[0].history[0].content.questions[0].prompt, q.prompt)
  assert.throws(() => reopenQA(flow(closed), 0))
})

test('keeping an original requires evidence and a rationale, and preserves skipped tests as skipped', async () => {
  const { review, trial } = await fixture()
  let s = checkpoint(
    { ...review, verified: true, evidenceHash: trial.workflowProtocol!.hash },
    owner,
    'Complete',
  )
  for (let i = 0; i < 3; i++) s = { ...s, qa: advanceQA(s, trial, owner) }
  assert.throws(() => advanceQA(s, trial, owner, true), /Describe/)
  const qa = advanceQA({ ...s, note: 'Confirmed the original requirements.' }, trial, owner, true)
  assert.equal(qa.resolution?.action, 'kept')
  assert.match(qa.points[2].summary, /Skipped/)
})

test('strong screens use frozen outcomes, independent identities and first attempts', async () => {
  const { trial, q, decision } = await fixture()
  const doc = trial.workflowProtocol!
  const s: Session = {
    ...begin('propose', trial, owner),
    questionId: q.id,
    draft: copyContent(decision),
    step: 2,
  }
  const models = ['model-a', 'model-b'],
    keys = [q.criteria[0].id]
  assert.ok(planError(q, models, []))
  assert.ok(planError(q, ['same', 'SAME'], keys))
  assert.ok(planError(q, models, ['missing']))
  assert.equal(planError(q, models, keys), '')
  const one = [{ id: 'P-001/C-001', verdict: 'fail' as const, rationale: 'Reversed the decision' }]
  assert.equal(conclusionFor(q, one, [one[0].id]).status, 'fail')
  assert.equal(conclusionFor(q, [{ ...one[0], verdict: 'unclear' }], [one[0].id]).status, 'unclear')
  assert.throws(() => conclusionFor(q, one, ['stale']))
  assert.throws(() => conclusionFor(q, one, [one[0].id, one[0].id]))
  const lock = {
    id: 'frozen',
    by: owner,
    lockedAt: '2026-02-01',
    revision: 1,
    models,
    keys,
    snapshot: screenKey(s, q, doc.hash),
  }
  s.screens = [lock]
  const make = (model: string, verdict: 'pass' | 'fail' | 'unclear', score: number) => ({
    screenId: lock.id,
    protocol: doc.hash,
    revision: 1,
    prompt: q.prompt,
    answer: 'Synthetic answer',
    code: '',
    receipt: {
      id: model,
      operation: 'answer',
      status: 'completed',
      model,
      requestedModel: model,
    } as Receipt,
    grades: [
      {
        revision: 1,
        criteria: q.criteria,
        receipt: { id: model + '-grade', operation: 'judge', status: 'completed' } as Receipt,
        marks: [{ id: 'P-001/C-001', verdict, rationale: 'synthetic' }],
        score: {
          score,
          earned: score * 10,
          possible: 10,
          version: '1',
          conclusion: {
            status: verdict,
            passed: verdict === 'pass' ? 1 : 0,
            total: 1,
            failed: [],
            unclear: [],
          },
        },
      },
    ],
  })
  const a = make(models[0], 'pass', 1),
    b = make(models[1], 'pass', 1)
  const result = () => screenResult(reload(s), q, doc.hash)!
  s.draftRuns = [a, a]
  assert.equal(result().status, 'pending')
  s.draftRuns = [{ ...b, receipt: { ...b.receipt, requestedModel: 'fallback' } }, a]
  assert.equal(result().status, 'pending')
  s.draftRuns = [b, a]
  assert.equal(result().status, 'revise')
  const { receipts, status } = result()
  assert.equal(result().resolved, false)
  s.screens = [
    {
      ...lock,
      resolution: { by: owner, at: '2026-02-02', reason: 'Peer to verify', receipts, status },
    },
  ]
  assert.equal(result().resolved, true)
  const preserved = structuredClone(s.draftRuns)
  for (const version of ['2', '', 'unknown']) {
    b.grades[0].score.version = version
    assert.equal(result().status, 'incompatible')
    assert.equal(result().next, undefined)
    assert.equal(result().resolved, false)
    a.grades[0].score.version = version
    assert.equal(result().status, 'incompatible')
    a.grades[0].score.version = '1'
  }
  b.grades[0].score.version = '1'
  Object.assign(b.grades[0].score, { possible: 8, earned: 8 })
  assert.equal(result().status, 'incompatible')
  assert.equal(result().resolved, false)
  Object.assign(b.grades[0].score, { possible: 10, earned: 10 })
  assert.deepEqual(s.draftRuns, preserved)
  assert.equal(result().resolved, true)
  s.draftRuns = [make(models[0], 'fail', 0.91), b, a]
  assert.equal(result().status, 'revise')
  s.draftRuns = [make(models[0], 'fail', 0.91), b]
  assert.equal(result().status, 'compare')
  assert.equal(result().resolved, false)
  s.draftRuns = [make(models[0], 'unclear', 0.91), b]
  assert.equal(result().status, 'check_judging')
  assert.equal(screenResult(s, q, 'other'), undefined)
  assert.equal(screenResult(s, { ...q, referenceAnswer: 'New answer' }, doc.hash), undefined)
  assert.equal(
    screenResult(s, { ...q, criteria: [{ ...q.criteria[0], text: 'New rule' }] }, doc.hash),
    undefined,
  )
})
