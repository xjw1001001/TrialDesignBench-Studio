import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { placeDraft, matchingInput, resolveAdvice, type Choice } from '../src/placement'
import { makeIntake } from '../src/domain'
import type { Decision, Trial } from '../src/types'

function item(id: string): Decision {
  return {
    id,
    trialId: 'T1',
    projectId: 'project',
    title: 'Decision ' + id,
    category: 'Endpoints',
    author: 'Author',
    updated: 'time',
    scope: 'In the full analysis set',
    exceptions: '',
    rule: 'Rule ' + id,
    revision: 1,
    status: 'draft',
    history: [],
    evidence: [{ sectionId: 'p1', quote: 'Evidence ' + id }],
    questions: [
      {
        id: 'q-' + id,
        label: 'Label ' + id,
        prompt: 'Prompt ' + id,
        element: 'Others',
        kind: 'extraction_only',
        criteria: [
          {
            id: 'c-' + id,
            text: 'Expected response ' + id,
            dimension: '',
            importance: 'High',
            scoring: 'Add',
          },
        ],
      },
    ],
  }
}
const add = (d: Decision, candidates: Decision[], choice: Choice) =>
  placeDraft(d, candidates, choice, { kind: choice.kind, source: 'local', reason: 'check' })
const reuse: Choice = { kind: 'existing', ids: ['owner'] }
test('the primary keeps its rule and original sources, new evidence is remapped and deduplicated', () => {
  const fresh = item('new'),
    owner = item('owner')
  fresh.category = 'Analysis populations'
  fresh.evidence.push(owner.evidence[0])
  fresh.questions[0].aiSource = { id: 'run', model: 'fixture', time: 't', evidenceIndex: 0 }
  const result = add(fresh, [owner], reuse)
  assert.equal(result.rule, owner.rule)
  assert.equal(result.evidence.length, 2)
  assert.equal(result.questions[1].aiSource?.evidenceIndex, 1)
  assert.equal(result.questions[1].element, 'Analysis populations')
  assert.equal(fresh.questions[0].aiSource.evidenceIndex, 0)
  fresh.questions[0].aiSource.evidenceIndex = 1
  assert.equal(add(fresh, [owner], reuse).questions[1].aiSource?.evidenceIndex, 0)
  assert.equal(owner.questions.length, 1)
  assert.equal(result.revision, 1)
})
test('locked records start new revisions and never write into history or the original owner', () => {
  for (const status of ['approved', 'review', 'changes'] as const) {
    const owner = item('owner')
    owner.status = status
    owner.history.push({
      revision: 1,
      submitted: 't',
      content: structuredClone(owner),
      author: owner.author,
    })
    const before = structuredClone(owner)
    const result = add(item('new'), [owner], reuse)
    assert.equal(result.revision, 2)
    assert.equal(result.status, 'draft')
    assert.deepEqual(owner, before)
    assert.deepEqual(result.history, before.history)
    assert.equal(result.history[0].content.questions.length, 1)
  }
})
test('an explicit extension appends one condition only if supported by an excerpt', () => {
  const owner = item('owner'),
    draft = item('new')
  const edit: Choice = {
    kind: 'extend',
    ids: ['owner'],
    extension: { field: 'scope', text: 'Only with known exposure.' },
  }
  const changed = add(draft, [owner], edit)
  assert.equal(changed.scope, owner.scope + '\nOnly with known exposure.')
  assert.equal(changed.rule, owner.rule)
  assert.equal(changed.questions.length, 2)
  assert.throws(() => add(draft, [owner], { ...edit, extension: undefined }))
  assert.throws(() => add({ ...draft, evidence: [] }, [owner], edit))
})
test('a secondary decision is captured once and does not leak placement metadata or duplicate an intake prompt', () => {
  const other = item('other')
  const placed = add(item('new'), [item('owner'), other], {
    kind: 'multiple',
    ids: ['owner', 'other'],
  })
  other.rule = 'Later rule'
  assert.equal(placed.questions[1].linkedDecisions?.[0].rule, 'Rule other')
  placed.status = other.status = 'approved'
  const result = makeIntake({ id: 'T1', doi: '' } as Trial, [placed, other], 'test')
  assert.equal(result.comparison.prompts.length, 3)
  assert.equal(result.comparison.prompts.filter((q) => q.question === 'Prompt new').length, 1)
  assert.doesNotMatch(JSON.stringify(result), /linkedDecisions|placement|Rule other/)
})
test('matching rejects foreign owners, duplicate links, blank secondary rules and normalized prompt collisions', () => {
  const fresh = item('new'),
    owner = item('owner')
  assert.throws(() => add(fresh, [{ ...owner, trialId: 'T2' }], reuse))
  assert.throws(() => add(fresh, [{ ...owner, projectId: 'other' }], reuse))
  assert.throws(() => add(fresh, [owner], { kind: 'multiple', ids: ['owner', 'owner'] }))
  assert.throws(() =>
    add(fresh, [owner, { ...item('blank'), rule: '' }], {
      kind: 'multiple',
      ids: ['owner', 'blank'],
    }),
  )
  fresh.questions[0].prompt = '  PROMPT \n OWNER '
  assert.throws(() => add(fresh, [owner], { kind: 'new', ids: [] }), /already exists/)
  assert.equal(add(fresh, [{ ...owner, trialId: 'T2' }], { kind: 'new', ids: [] }).id, fresh.id)
})
test('AI matching allowlists inputs, omits copied answer rules and only resolves shortlisted IDs', () => {
  const owner = item('owner'),
    fresh = item('new')
  fresh.questions[0].referenceAnswer = fresh.rule = 'Private answer here.'
  const packet = matchingInput(fresh, [
    owner,
    ...Array.from({ length: 8 }, (_, i) => item('i' + i)),
  ])
  assert.equal(packet.data.candidates.length, 6)
  assert.doesNotMatch(
    JSON.stringify(packet.data),
    /Private answer here|Expected response|referenceAnswer|Author/,
  )
  const advice = {
    kind: 'existing' as const,
    confidence: 'strong' as const,
    reason: 'same scope',
    indices: [0],
    duplicates: [],
  }
  assert.deepEqual(resolveAdvice(advice, packet.shortlist).ids, ['owner'])
  assert.throws(() => resolveAdvice({ ...advice, indices: [6] }, packet.shortlist))
  assert.throws(() =>
    resolveAdvice({ ...advice, indices: [0, 0], kind: 'multiple' }, packet.shortlist),
  )
})
