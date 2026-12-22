import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { indexProtocol } from '../src/guided/protocol'
import {
  saveStudySet,
  setAside,
  coverage,
  sourcePages,
  nextQuotas,
  topics,
  type SetReply,
  type StudySet,
} from '../src/guided/studySet'
import { checkpoint, question, submit } from '../src/guided/state'
import type { Studio } from '../src/types'

const line = 'The fictional visit is scheduled for day five.'
const scope = { counts: [2, 0, 0, 0, 1], first: 2, last: 4 }
const gap = { element: topics[0], reason: 'Only one prespecified endpoint.' }
function item(element: string, prompt: string): SetReply['drafts'][number] {
  return {
    title: 'Time point',
    category: 'Endpoints',
    rule: line,
    scope: 'All groups',
    exceptions: '',
    referenceAnswer: 'Day five.',
    quotes: [{ sourceIndex: 1, quote: line }],
    question: {
      label: 'Visit',
      kind: 'extraction_only',
      element,
      prompt,
      evidenceIndex: 1,
      criteria: [{ text: 'Identifies day five.', importance: 'High', dimension: '' }],
    },
  }
}
const one = item(topics[0], 'When is the visit?'),
  other = item('Analysis populations', 'Which population is assessed?')
const response = { drafts: [one, other], missing: [gap] }
async function fixture() {
  const doc = await indexProtocol('Fictional protocol', ['Ignored', 'Source', '', '' + line])
  const data: Studio = {
    projects: [{ id: 'p', name: 'Test', description: '', trialIds: ['t'] }],
    decisions: [],
    reviews: [],
    trials: [
      {
        id: 't',
        name: 'Test',
        title: 'Test',
        sourceName: 'Protocol',
        sourceUrl: '',
        phase: '',
        indication: '',
        doi: '',
        sections: [],
        workflowProtocol: doc,
      },
    ],
  }
  const save = (
    d: Studio,
    reply: SetReply,
    counts = scope.counts,
    id = 'call1',
    previous?: StudySet,
    difficulty?: StudySet['difficulty'],
  ) =>
    saveStudySet(
      d,
      'p',
      't',
      doc.hash,
      { ...scope, counts, difficulty },
      'Writer',
      reply,
      { id, model: 'fictional', time: '2026-01-01' },
      previous,
    )
  return { data, save, doc }
}
test('category quotas accept zero and single requests, with exact page binding after blank pages', async () => {
  const { data, save, doc } = await fixture()
  assert.deepEqual(nextQuotas(scope), [
    { element: topics[0], count: 2 },
    { element: 'Others', count: 1 },
  ])
  for (const n of [-1, 0, 0.3, 11, NaN])
    assert.throws(() => sourcePages(data.trials[0], { ...scope, counts: [n, 0, 0, 0, 0] }))
  const d = save(data, response)
  const p = d.projects[0],
    g = p.questionSets![0],
    a = p.guided![0]
  assert.equal(g.sessions.length, 2)
  assert.equal(g.difficulty, 'standard')
  assert.equal(a.difficulty, 'standard')
  assert.equal(coverage(g, g.batches)[0].reason, gap.reason)
  assert.equal(a.draft.evidence[0].sectionId, doc.sections[3].id)
  assert.equal(question(a).aiSource?.evidenceIndex, 0)
  assert.equal(a.step, 1)
  assert.equal(a.verified, false)
  assert.equal(d.decisions.length, 0)
  assert.equal(question(p.guided![1]).element, 'Analysis populations')
  assert.throws(() => save(d, response))
  assert.throws(() => submit(d, 'p', { ...a, step: 2, checked: true }, 'Writer'), /Verify/)
  const aside = setAside(d, 'p', g.id, a.id, true)
  assert.equal(aside.projects[0].guided![0].setAside, true)
  const restored = setAside(aside, 'p', g.id, a.id, false)
  const handoff = submit(
    restored,
    'p',
    {
      ...checkpoint(a, 'Writer', 'Checked'),
      checked: true,
      verified: true,
      evidenceHash: doc.hash,
    },
    'Writer',
  )
  assert.equal(handoff.decisions[0].status, 'review')
  assert.equal(handoff.projects[0].guided![0].questionSetId, g.id)
  assert.throws(() => setAside(handoff, 'p', g.id, a.id, true))
  assert.equal(
    save(data, { drafts: [other], missing: [] }, [0, 0, 0, 0, 1]).projects[0].guided!.length,
    1,
  )
})
test('unsupported categories may return no drafts without filling other slots', async () => {
  const { data, save } = await fixture()
  const d = save(data, {
    drafts: [],
    missing: [gap, { element: 'Others', reason: 'No other rule.' }],
  })
  const g = d.projects[0].questionSets![0]
  assert.equal(g.sessions.length, 0)
  assert.deepEqual(nextQuotas(g, g.batches), [])
  assert.throws(() => save(data, { drafts: [], missing: [gap] }))
  assert.throws(() =>
    save(data, {
      drafts: [one, one, one],
      missing: [{ element: 'Others', reason: 'No evidence' }],
    }),
  )
  assert.throws(() =>
    save(data, {
      drafts: [one, { ...other, quotes: [{ sourceIndex: 0, quote: line }] }],
      missing: [gap],
    }),
  )
  assert.equal(data.projects[0].guided, undefined)
})
test('resume from a batch after reload, keep earlier edits, and never move unsupported places', async () => {
  const { data, save } = await fixture()
  const counts = [10, 0, 0, 0, 2]
  const first = save(data, { drafts: [one], missing: [gap] }, counts, 'call1', undefined, 'hard')
  const old = first.projects[0].questionSets![0]
  assert.equal(old.difficulty, 'hard')
  assert.throws(() => save(first, response, counts, 'wrong', old, 'standard'), /saved set changed/)
  assert.deepEqual(nextQuotas(old, old.batches), [{ element: 'Others', count: 2 }])
  const d = save(
    JSON.parse(JSON.stringify(first)),
    { drafts: [other], missing: [{ element: 'Others', reason: 'Only one rule.' }] },
    counts,
    'call2',
    old,
    old.difficulty,
  )
  const group = d.projects[0].questionSets![0]
  assert.equal(group.difficulty, 'hard')
  for (const session of d.projects[0].guided!) {
    assert.equal(session.difficulty, 'hard')
    assert.equal(session.checkpoints[0].difficulty, 'hard')
  }
  assert.deepEqual(
    coverage(group, group.batches).map((r) => r.saved),
    [1, 0, 0, 0, 1],
  )
  assert.equal(group.batches.length, 2)
  assert.equal(d.projects[0].questionSets!.length, 1)
  assert.equal(group.sessions[0], old.sessions[0])
  assert.throws(() => save(d, response, counts, 'call3', old, 'hard'))
  const copy = save(d, response, scope.counts, 'call4')
  assert.equal(copy.projects[0].guided!.length, 2)
  assert.match(copy.projects[0].questionSets![0].batches[0].report[1].reason, /duplicate/)
})
test('a large supported category spans distinct requests of at most six drafts', async () => {
  const { data, save } = await fixture()
  const counts = [9, 0, 0, 0, 2]
  const first = save(
    data,
    {
      drafts: Array.from({ length: 6 }, (_, i) => item(topics[0], 'Synthetic prompt ' + i)),
      missing: [],
    },
    counts,
  )
  const group = first.projects[0].questionSets![0]
  assert.deepEqual(nextQuotas(group, group.batches), [
    { element: topics[0], count: 3 },
    { element: 'Others', count: 2 },
  ])
})
