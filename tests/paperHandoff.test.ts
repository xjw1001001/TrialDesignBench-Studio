import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { indexProtocol } from '../src/guided/protocol'
import { begin, changeDraft, current, put, question, submit } from '../src/guided/state'
import { handoff } from '../src/paper/handoff'
import type { Edition, PaperItem } from '../src/paper/types'
import type { Decision, Project, Question, Studio, Trial } from '../src/types'

async function fixture() {
  const pages = ['The first visit occurs on day 1.', 'The final visit occurs on day 4.']
  const protocol = await indexProtocol('Fictional protocol', pages)
  const trial: Trial = {
    id: 'trial', name: 'VISIT', title: 'Fictional trial', indication: '', doi: '',
    phase: '', sourceUrl: '', sourceName: 'Protocol', sections: [], workflowProtocol: protocol,
  }
  const project: Project = { id: 'practice', name: 'Practice', description: '', trialIds: [trial.id] }
  const original: Question = {
    id: 'question', kind: 'extraction_only', element: 'Visits', prompt: 'When is the first visit?',
    referenceAnswer: 'Day 1.', label: 'First visit',
    criteria: [
      { id: 'start', text: 'States day one.', dimension: '', importance: 'High', scoring: 'Add' },
      { id: 'penalty', text: 'Invents a visit.', dimension: '', importance: 'Low', scoring: 'Deduct' },
    ],
  }
  const decision: Decision = {
    id: 'decision', title: 'Visits', rule: pages[0], category: 'Other', scope: 'All', exceptions: '',
    evidence: [{ sectionId: protocol.sections[0].id, quote: pages[0] }], questions: [original],
    projectId: project.id, trialId: trial.id, author: 'Alex', status: 'approved', revision: 2,
    updated: '2026-01-01', history: [], intake: { hash: 'source', promptId: 'P-004' },
  }
  const item: PaperItem = {
    id: 'P-004', label: 'Both visits', prompt: 'When are the first and last visits?',
    kind: original.kind, element: original.element, rule: pages.join(' '), referenceAnswer: 'Days 1 and 4.',
    criteria: [
      { id: 'C001', text: 'States day one.', dimension: '', importance: 'High', checks: [] },
      { id: 'C002', text: 'Ends on day four.', dimension: '', importance: 'Medium',
        checks: ['Identifies the final visit.', 'Gives day four.'] },
    ],
    evidence: [{ doc: 'Protocol', page: 2, quote: pages[1] }],
  }
  const edition: Edition = {
    id: 'v2', paper: 'paper', parent: 'v1', owner: 'Morgan', created: '', number: 2,
    note: 'Use both visits', count: 1, project: project.id, trial: trial.id, items: [item],
    protocolHash: protocol.hash, sources: { Protocol: 'source-id' }, sapIds: [], defaultSap: false,
    baseline: 'source', retired: [],
    origins: { [item.id]: { decisionId: decision.id, questionId: original.id,
      revision: 2, criterionIds: ['start'] } },
  }
  const data: Studio = { projects: [project], trials: [trial], decisions: [decision], reviews: [] }
  return { trial, project, original, decision, item, edition, data }
}

test('an imported revision remains held until original review, preserving IDs and scores', async () => {
  const { trial, project, decision, original, edition, item, data } = await fixture()
  const before = structuredClone(data)
  const s = handoff(project, trial, [decision], 'Morgan', edition, item)
  assert.equal(s.mode, 'review')
  assert.equal(s.decisionId, decision.id)
  assert.equal(s.sourceLabel, 'P-004')
  assert.equal(s.step, 0)
  assert.equal(s.verified, false)
  assert.deepEqual(s.checkpoints, [])
  assert.deepEqual(question(s), original)
  assert.deepEqual(s.original, s.base)
  assert.ok(current(s, decision))
  assert.equal(s.draft.evidence.length, 2)
  assert.throws(() => submit(data, project.id, s, 'Morgan'), /Confirm/)
  const held = s.heldDraft!
  const revised = changeDraft({ ...s, draft: held }, { evidence: s.draft.evidence }).draft!.questions[0]
  assert.equal(revised.id, original.id)
  assert.equal(revised.prompt, item.prompt)
  assert.equal(revised.criteria[0].id, 'start')
  assert.equal(revised.criteria.length, 3)
  assert.equal(revised.criteria[1].scoring, 'Add')
  assert.equal('checks' in revised.criteria[1], false)
  assert.deepEqual(revised.criteria[2], original.criteria[1])
  assert.deepEqual(data, before)
})

test('historical sparse Add rows keep their source IDs across a leading deduction', async () => {
  const { trial, project, decision, original, edition, item } = await fixture()
  const [first, penalty] = original.criteria
  original.criteria = [penalty, first, { ...first, id: 'end', text: 'States day four.' }]
  const origin = edition.origins[item.id]
  origin.criterionIds = ['start', 'end']
  item.criteria[0].id = 'C002'
  item.criteria[1].id = 'C003'
  const source = structuredClone(original)
  const session = handoff(project, trial, [decision], 'Reviewer', edition, item)
  const revised = session.heldDraft!.questions[0]
  assert.deepEqual(revised.criteria.map(c => c.id), ['start', 'end', 'penalty'])
  assert.deepEqual(revised.criteria.at(-1), penalty)
  assert.deepEqual(original, source)
  const compact = { ...item, criteria: item.criteria.map((c, i) => ({ ...c, id: 'C00' + (i + 1) })) }
  assert.throws(() => handoff(project, trial, [decision], 'Reviewer',
    { ...edition, items: [compact] }, compact), /criterion IDs/)
  const mixed = { ...item, criteria: [...item.criteria, { ...penalty, checks: [] }] }
  assert.throws(() => handoff(project, trial, [decision], 'Reviewer',
    { ...edition, items: [mixed] }, mixed), /mixed rubric/)
  const duplicate = { ...item, criteria: [item.criteria[0], item.criteria[0]] }
  assert.throws(() => handoff(project, trial, [decision], 'Reviewer',
    { ...edition, items: [duplicate] }, duplicate), /criterion IDs/)
  origin.criterionIds = ['end', 'start']
  assert.throws(() => handoff(project, trial, [decision], 'Reviewer', edition, item), /criterion IDs/)
})

test('a v2 mixed paper preserves IDs, edits and removals without duplicating penalties', async () => {
  const { trial, project, decision, original, edition, item } = await fixture()
  edition.scoreChannel = '2'
  edition.scoreAdapter = 'paper.mixed.v2'
  const origin = edition.origins[item.id]
  const [start, penalty] = original.criteria
  original.criteria = [penalty, start]
  origin.criterionIds = ['penalty', 'start']
  const add = { ...item.criteria[0], id: 'C002', scoring: 'Add' as const }
  const deduct = { ...penalty, id: 'C001', text: 'Invents a different visit.', checks: [] }
  item.criteria = [add, deduct]
  const before = structuredClone(original)
  const send = () => handoff(project, trial, [decision], 'Reviewer', edition, item)
  const held = () => send().heldDraft!.questions[0].criteria
  assert.deepEqual(held().map(c => [c.id, c.scoring]), [['start', 'Add'], ['penalty', 'Deduct']])
  assert.equal(held()[1].text, deduct.text)
  item.criteria = [{ ...add, scoring: 'Deduct' }, { ...deduct, scoring: 'Add' }]
  assert.deepEqual(held().map(c => [c.id, c.scoring]), [['start', 'Deduct'], ['penalty', 'Add']])
  item.criteria = [add]
  assert.deepEqual(held().map(c => c.id), ['start'])
  item.criteria = [add, { ...deduct, checks: ['a', 'b'] }]
  assert.throws(send, /single verdict/)
  item.criteria = [add, { ...deduct, scoring: undefined }]
  assert.throws(send, /every criterion/)
  item.criteria = [deduct]
  assert.throws(send, /one Add/)
  item.criteria = [{ ...add, id: 'C001' }, { ...deduct, id: 'C002' }]
  assert.throws(send, /criterion IDs/)
  item.criteria = [add, deduct]
  origin.criterionIds = ['start', 'penalty']
  assert.throws(send, /criterion IDs/)
  origin.criterionIds = ['penalty', 'start']
  delete edition.scoreAdapter
  assert.throws(send, /verified scoring v2/)
  assert.deepEqual(original, before)
})

test('a new mixed question transfers exactly one weighted parent per criterion', async () => {
  const { trial, project, edition, item } = await fixture()
  edition.scoreChannel = '2'
  edition.scoreAdapter = 'paper.mixed.v2'
  edition.origins = {}
  item.criteria[0].scoring = 'Deduct'
  item.criteria[1].scoring = 'Add'
  const work = handoff(project, trial, [], 'Reviewer', edition, item)
  const criteria = question(work).criteria
  assert.deepEqual(criteria.map(c => c.scoring), ['Deduct', 'Add'])
  assert.equal(new Set(criteria.map(c => c.id)).size, 2)
  assert.equal(criteria.some(c => 'checks' in c), false)
})

test('a fresh item enters authoring without carrying scores, completed checks or approvals', async () => {
  const { trial, project, edition, item, data } = await fixture()
  const added = { ...item, id: 'N-01' }
  const next = { ...edition, items: [added] }
  const work = handoff(project, trial, [], 'Morgan', next, added)
  assert.equal(work.mode, 'propose')
  assert.equal(work.difficulty, 'hard')
  assert.equal(work.step, 0)
  assert.equal(work.verified || work.checked, false)
  assert.equal(work.draftRuns, undefined)
  assert.equal(work.screens, undefined)
  assert.equal(work.draft.evidence[0].sectionId, trial.workflowProtocol!.sections[1].id)
  assert.equal(question(work).prompt, added.prompt)
  const saved = put(data, project.id, { ...work, note: 'Unsaved review notes' }).projects[0]
  const restored = JSON.parse(JSON.stringify(saved))
  const again = handoff(restored, trial, [], 'Morgan', next, structuredClone(added))
  assert.equal(again, restored.guided[0])
  assert.equal(again.note, 'Unsaved review notes')
  assert.throws(() => handoff(saved, trial, [], 'Morgan', { ...next, id: 'v3' }, added), /in progress/)
})

test('a paper cannot borrow evidence or replace another review', async () => {
  const { trial, project, decision, original, edition, item } = await fixture()
  const existing = begin('review', trial, 'Riley', decision, original)
  const send = (e: Edition, q = item, d = decision, p = project) =>
    handoff(p, trial, [d], 'Morgan', e, q)
  assert.throws(() => send(edition, item, decision, { ...project, guided: [existing] }), /in progress/)
  assert.throws(() => send({ ...edition, baseline: 'different' }), /changed/)
  assert.throws(() => send(edition, item, { ...decision, revision: 3 }), /changed/)
  assert.throws(() => send({ ...edition, project: 'other-project' }), /project/)
  assert.throws(() => send({ ...edition, protocolHash: 'different' }), /exact protocol/)
  assert.throws(() => send(edition, { ...item, prompt: 'New' }), /unchanged/)
  assert.throws(() => send({ ...edition, sapIds: [item.id] }), /protocol-only/)
  const sap: PaperItem = { ...item, evidence: [{ ...item.evidence[0], doc: 'SAP' }] }
  assert.throws(() => send({ ...edition, items: [sap] }, sap), /protocol-only/)
  const bad = { ...item, evidence: [{ ...item.evidence[0], page: 1 }] }
  assert.throws(() => send({ ...edition, items: [bad] }, bad), /quotation/)
})
