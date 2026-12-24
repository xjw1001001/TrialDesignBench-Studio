import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { assemble } from '../src/contribute/release'
import { begin } from '../src/guided/state'
import { indexProtocol } from '../src/guided/protocol'
import type { Decision, Project, Review, Trial } from '../src/types'

async function fixture() {
  const workflowProtocol = await indexProtocol('Synthetic', ['Days 1, 2 and 3.'])
  const t: Trial = {
    id: 't', name: 'Study', title: 'Study', doi: '10.0000/example', phase: '', indication: '',
    sourceUrl: '', sourceName: '', sections: [], workflowProtocol,
  }
  const guided = [1, 2, 3, 4].map((n) => ({
    ...begin('propose', t, 'writer'),
    ...(n !== 4 && { paperHandoff: { paper: 'p', edition: n === 3 ? 'other' : 'v1', itemId: 'N' + n } }),
  }))
  const project: Project = { id: 'p', name: 'Paper', description: '', trialIds: ['t'], guided }
  const ds: Decision[] = guided.map((s, i) => ({
    id: s.decisionId, projectId: 'p', trialId: 't', title: 'Window', guidedId: s.id,
    author: 'writer', revision: 1, status: 'approved', history: [], updated: '', scope: 'Visits',
    rule: 'Private', category: 'Other', exceptions: '',
    questions: [{
      id: s.questionId, prompt: 'Which day for visit ' + i + '?', element: 'Interim analyses',
      kind: 'extraction_only', label: '', referenceAnswer: 'Private answer',
      criteria: [{ id: 'c', dimension: '', text: 'Day 1', importance: 'High', scoring: 'Add' }],
    }],
    evidence: [{ sectionId: workflowProtocol.sections[0].id, quote: 'Days' }],
  }))
  const reviews: Review[] = ds.map(d => ({
    id: 'r' + d.id, decisionId: d.id, revision: 1, action: 'approved', reviewer: 'Second',
    time: '', target: 'question', note: '', guidedId: d.guidedId,
  }))
  return { guided, ds, make: (i: number) => assemble(t, project, ds[i], ds, reviews, 'writer') }
}

test('preview isolates editions and prevents unrelated Guided releases from including paper rows', async () => {
  const { make } = await fixture()
  const release = make(0)
  assert.equal(release.paper, true)
  assert.equal(release.comparison.prompts.length, 2)
  assert.equal(make(2).comparison.prompts.length, 1)
  assert.equal(make(3).comparison.prompts.length, 1)
  assert.equal(make(3).paper, undefined)
})

test('duplicate item links and extra sibling prompts fail closed', async () => {
  const { make, guided, ds } = await fixture()
  guided[1].paperHandoff!.itemId = 'N1'
  assert.throws(() => make(0), /matching Guided approval/)
  guided[1].paperHandoff!.itemId = 'N2'
  ds[0].questions.push(ds[1].questions[0])
  assert.throws(() => make(0), /matching Guided approval/)
})
