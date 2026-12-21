import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mapCells, mapStages, mapTopics, studyCoverage, topicCategory } from '../src/studyCoverage'
import type { Decision, Question, Studio } from '../src/types'

function question(id: string, element: string): Question {
  return {
    id,
    element,
    label: id,
    prompt: 'Synthetic question ' + id,
    kind: 'extraction_only',
    criteria: [],
  }
}

function fixture(): Studio {
  const rule: Decision = {
    id: 'a',
    projectId: 'project',
    trialId: 'one',
    revision: 1,
    author: 'Author',
    updated: '2026-12-01',
    title: 'A',
    category: 'Safety',
    rule: '',
    scope: '',
    exceptions: '',
    evidence: [],
    history: [],
    status: 'review',
    questions: [
      question('1', 'INTERIM analyses  '),
      question('2', 'Others'),
      { ...question('3', 'Multiplicity control'), prompt: '  ' },
      {
        ...question('4', 'Visit eligibility'),
        linkedDecisions: [
          { id: 'b', title: 'B', revision: 1, rule: '', scope: '', exceptions: '' },
        ],
      },
    ],
  }
  return {
    trials: ['one', 'two', 'empty', 'elsewhere'].map((id) => ({
      id,
      name: id,
      title: 'Trial ' + id,
      phase: '',
      indication: '',
      doi: '',
      sourceName: 'Note',
      sourceUrl: '',
      sections: [],
    })),
    projects: [
      { id: 'project', name: 'Project', description: '', trialIds: ['one', 'two', 'empty'] },
    ],
    decisions: [
      rule,
      { ...rule, id: 'b', title: 'B', questions: [] },
      {
        ...rule,
        id: 'c',
        trialId: 'two',
        category: 'Other',
        status: 'approved',
        questions: [question('5', 'Others'), question('6', 'Sample size and power')],
      },
      { ...rule, id: 'foreign', projectId: 'other' },
      { ...rule, id: 'outside', trialId: 'elsewhere' },
    ],
    reviews: [],
  }
}

test('map uses primary nonblank prompts and trial membership, including trials without questions', () => {
  const data = fixture()
  const before = structuredClone(data)
  const { trials, items, blank, represented } = studyCoverage(data, 'project')
  assert.deepEqual(
    trials.map((t) => t.id),
    ['one', 'two', 'empty'],
  )
  assert.equal(represented, 2)
  assert.equal(blank, 1)
  assert.deepEqual(
    items.map((i) => [i.topic, i.detail]),
    [
      ['interim', ''],
      ['others', 'Safety'],
      ['others', 'Visit eligibility'],
      ['others', ''],
      ['sample-size', ''],
    ],
  )
  assert.deepEqual(
    studyCoverage(data, 'project', 'two').items.map((i) => i.q.id),
    ['5', '6'],
  )
  assert.equal(studyCoverage(data, 'project', 'elsewhere').trials.length, 0)
  assert.equal(studyCoverage(data, 'missing').items.length, 0)
  assert.deepEqual(data, before)
})

test('stage filters keep gaps distinct from hidden questions, with row and column sums', () => {
  const { items } = studyCoverage(fixture(), 'project')
  assert.deepEqual(
    mapStages.map((stage) => mapCells(items, stage)('', 'all').shown.length),
    [5, 3, 2, 0],
  )
  const review = mapCells(items, mapStages[1])
  assert.equal(review('two', 'sample-size').items.length, 1)
  assert.equal(review('two', 'sample-size').shown.length, 0)
  assert.equal(review('two', 'interim').items.length, 0)
  assert.equal(review('one', 'all').shown.length, 3)
  assert.equal(review('', 'others').shown.length, 2)
  assert.deepEqual(mapTopics.map(topicCategory), [
    'Endpoints',
    'Multiplicity',
    'Sample size',
    'Interim analyses',
    'Other',
  ])
})

test('draft evidence checks respect the source selected for each agent draft', () => {
  const data = fixture()
  const d = data.decisions[0]
  d.status = 'draft'
  d.evidence = [{ sectionId: 'A', quote: 'Synthetic passage' }]
  const draft = { id: 'synthetic', model: 'fixture', time: d.updated }
  d.questions[1].aiSource = { ...draft, evidenceIndex: 2 }
  d.questions[3].aiSource = { ...draft, evidenceIndex: null }
  assert.deepEqual(
    studyCoverage(data, 'project', 'one').items.map((i) => i.needsEvidence),
    [false, true, true],
  )
  d.questions[1].aiSource.evidenceIndex = 0
  assert.equal(studyCoverage(data, 'project', 'one').items[1].needsEvidence, false)
})
