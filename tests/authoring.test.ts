import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  dapaPassages,
  findPassages,
  firstReadable,
  fromComposition,
  headings,
  mergeQuotes,
  resultSnippet,
  sectionName,
  sourceTopics,
  workedExample,
} from '../src/authoring'
import { validateDecision } from '../src/domain'
import type { DraftSource, Evidence, Section, Trial } from '../src/types'

const page = (number: number, text: string): Section => ({
  id: 'page-' + number,
  title: 'Page ' + number,
  section: '',
  page: String(number),
  text,
})

const receipt: DraftSource = { id: 'request-1', model: 'fixture', time: '2026-12-17T14:00:00Z' }
const inputs = [
  { sectionId: 'page-2', quote: 'Not needed for this question.' },
  { sectionId: 'page-7', quote: '4.1\nReview occurs on day\n12.' },
  { sectionId: 'page-8', quote: '4.2\nFollow-up is optional.' },
]

function composition(): Parameters<typeof fromComposition>[0] {
  return {
    title: 'Review timing',
    referenceAnswer: 'Day twelve, per the schedule.',
    category: 'Interim analyses',
    scope: 'First review',
    rule: 'Conduct the review on day twelve.',
    exceptions: 'Follow-up is optional.',
    quotes: [
      { sourceIndex: 2, quote: 'Follow-up is optional.' },
      { sourceIndex: 1, quote: 'Review occurs on day\n12.' },
    ],
    question: {
      label: 'Review schedule',
      element: 'Review timing',
      prompt: 'When is the first review? Is follow-up required?',
      kind: 'extraction_only',
      evidenceIndex: 1,
      criteria: [
        { text: 'Reports day 12.', importance: 'High', dimension: '' },
        { text: 'Identifies optional follow-up.', importance: 'Medium', dimension: '' },
      ],
    },
  }
}

test('composition uses quote order, links the primary quote and keeps only draft provenance', () => {
  const source = { ...receipt, requestHash: 'do not store', status: 'completed' }
  const item = composition()
  const original = structuredClone(item)
  const result = fromComposition(item, inputs, source)
  assert.deepEqual(validateDecision(result), [])
  assert.deepEqual(result.evidence, [
    { sectionId: 'page-8', quote: 'Follow-up is optional.', aiSource: receipt },
    { sectionId: 'page-7', quote: 'Review occurs on day\n12.', aiSource: receipt },
  ])
  const [question] = result.questions
  assert.equal(question.referenceAnswer, item.referenceAnswer)
  assert.deepEqual(question.aiSource, { ...receipt, evidenceIndex: 1 })
  assert.equal(question.prompt, item.question.prompt)
  assert.equal(question.element, item.question.element)
  assert.deepEqual(
    question.criteria.map(({ text, dimension, importance, scoring }) => ({
      text,
      dimension,
      importance,
      scoring,
    })),
    item.question.criteria.map((c) => ({ ...c, scoring: 'Add' })),
  )
  const ids = [question, fromComposition(item, inputs, source).questions[0]].flatMap((q) => [
    q.id,
    ...q.criteria.map((c) => c.id),
  ])
  assert.equal(new Set(ids).size, 6)
  assert.deepEqual(item, original)
})

test('composition rejects unverified text, mismatched pages and invalid quote indexes', () => {
  for (const change of [
    { sourceIndex: 1 },
    { sourceIndex: -1 },
    { sourceIndex: 0.5 },
    { sourceIndex: 3 },
    { quote: ' ' },
    { quote: 'An invented quote.' },
  ]) {
    const item = composition()
    Object.assign(item.quotes[0], change)
    assert.throws(() => fromComposition(item, inputs, receipt))
  }
  const altered = composition()
  altered.quotes[1].quote = 'Review occurs on day 12.'
  assert.throws(() => fromComposition(altered, inputs, receipt))
  for (const index of [-1, 0.5, 2]) {
    const item = composition()
    item.question.evidenceIndex = index
    assert.throws(() => fromComposition(item, inputs, receipt))
  }
})

test('quote merging preserves existing attribution and distinct pages without mutating inputs', () => {
  const original: Evidence[] = [{ ...inputs[1], aiSource: receipt }]
  const other = { ...inputs[1], sectionId: 'page-8' }
  const added = [inputs[1], other, other, inputs[2], { sectionId: 'page-9', quote: ' \n' }]
  assert.deepEqual(mergeQuotes(original, added), [original[0], other, inputs[2]])
  assert.equal(original.length, 1)
  assert.equal(added.length, 5)
})

// Short, intentionally line-wrapped anchors with synthetic headers and adjacent content.
const efficacy =
  '2.1.1  Full analysis set\nPatients will be analysed according to their randomized IP ' +
  'assignment, irrespective of the\ntreatment actually received.'
const safety =
  '2.1.2 Safety analysis set\nPatients who got both incorrect and correct treatment ' +
  'will be analyzed according to their'
const continuation =
  'randomized treatment. Patients who got only the incorrect treatment will be ' +
  'analyzed\naccording to that treatment.'
const trial: Trial = {
  id: 'fixture',
  name: 'DAPA-HF',
  title: '',
  phase: '',
  indication: '',
  doi: '',
  sourceName: 'Fixture',
  sourceUrl: '',
  sections: [
    page(1, '  \n'),
    page(17, 'Schedule\n' + efficacy + '\n\n' + safety),
    page(18, 'Header\n18\n' + continuation + '\n2.2 Another section'),
  ],
}

test('DAPA-HF anchors select exact excerpts across pages without unrelated headers or text', () => {
  const expected = [
    { sectionId: 'page-17', quote: efficacy },
    { sectionId: 'page-17', quote: safety },
    { sectionId: 'page-18', quote: continuation },
  ]
  assert.deepEqual(dapaPassages(trial), expected)
  assert.deepEqual(
    dapaPassages({ ...trial, name: 'Study', doi: '10.1056_nejmoa1911303' }),
    expected,
  )
  assert.deepEqual(dapaPassages({ ...trial, name: 'Another study' }), [])
})

test('DAPA-HF never offers a worked rule without both analysis definitions and the continuation', () => {
  const [, first, next] = trial.sections
  const wrong =
    '2.1.1 Full analysis set\nIrrespective of the treatment actually received, exclude everyone.'
  for (const sections of [
    [first],
    [first, page(18, 'Another section'), next],
    [first, page(18, 'randomized treatment.')],
    [page(17, efficacy), next],
    [page(17, wrong + '\n' + safety), next],
  ])
    assert.deepEqual(dapaPassages({ ...trial, sections }), [])
})

test('the worked draft has four distinct assignments and a separate rationale criterion', () => {
  const evidence = dapaPassages(trial)
  const draft = workedExample(evidence)
  assert.deepEqual(validateDecision(draft), [])
  assert.deepEqual(draft.evidence, evidence)
  assert.equal(draft.questions.length, 1)
  const [q] = draft.questions
  assert.equal(q.element, 'Analysis populations')
  assert.equal(q.kind, 'extraction_only')
  assert.equal(q.aiSource, undefined)
  assert.notEqual(q.id, workedExample(evidence).questions[0].id)
  assert.equal(new Set(q.criteria.map((c) => c.id)).size, 5)
  assert.deepEqual(
    q.criteria.map((c) => c.importance),
    ['High', 'High', 'High', 'High', 'Medium'],
  )
  assert.ok(
    q.criteria.every(
      (c) => c.scoring === 'Add' && c.dimension === '' && !q.prompt.includes(c.text),
    ),
  )
  const patterns = [
    /001.*dapagliflozin.*efficacy/i,
    /001.*placebo.*safety/i,
    /002.*dapagliflozin.*efficacy/i,
    /002.*dapagliflozin.*safety/i,
    /2\.1\.1.*2\.1\.2/,
  ]
  patterns.forEach((pattern, i) => assert.match(q.criteria[i].text, pattern))
})

test('the reader skips blank covers with safe fallbacks and keeps the original page identity', () => {
  assert.equal(firstReadable(trial.sections), trial.sections[1])
  assert.equal(firstReadable([trial.sections[0]]), trial.sections[0])
  assert.equal(firstReadable([]), undefined)
  assert.equal(sectionName(trial, 'page-17'), 'Page 17')
  assert.match(sectionName(trial, 'page-99'), /99/)
})

test('heading suggestions use only available passages and Chinese search can find safety text', () => {
  const sections = [
    page(1, ''),
    page(2, '3.2 Sample size\nPlanned power is specified.'),
    page(3, '4. Safety analysis set\nIncorrect product.'),
  ]
  const topics = sourceTopics({ ...trial, sourceUrl: '', sections })
  assert.equal(topics.length, 2)
  for (const t of topics)
    assert.ok(
      sections.some((s) => s.id === t.evidence.sectionId && s.text.includes(t.evidence.quote)),
    )
  assert.equal(findPassages(sections, '错药时如何分析安全性')[0].sectionId, sections[2].id)
})

test('headings exclude page numbers, tables of contents and body text but keep exact excerpts', () => {
  const section = page(
    17,
    [
      '17',
      '2.1.1 Full analysis set ........ 17',
      '2.1.2 Safety analysis set   17',
      ' 2. Analysis sets ',
      '2.1.1 Full analysis set',
      'Some text.',
      '2.1.2 Safety analysis set',
    ].join('\r\n'),
  )
  assert.deepEqual(
    headings([section]).map((h) => h.quote),
    ['2. Analysis sets', '2.1.1 Full analysis set', '2.1.2 Safety analysis set'],
  )
  assert.ok(
    headings([section]).every((h) => h.section === section && section.text.includes(h.quote)),
  )
})

test('local retrieval prioritizes section references, returns bounded exact excerpts and readable snippets', () => {
  const target = page(
    17,
    'Intro '.repeat(220) + '2.1.2 Safety\nanalysis set\n' + 'Notes '.repeat(300),
  )
  const sections = [page(1, 'Safety'), page(2, 'Safety'), page(3, 'Safety'), target]
  const candidates = findPassages(sections, '2.1.2 Safety analysis set')
  assert.equal(candidates.length, 3)
  assert.equal(candidates[0].sectionId, target.id)
  assert.ok(target.text.includes(candidates[0].quote))
  assert.ok(candidates[0].quote.length <= 1650)
  assert.match(candidates[0].quote, /2\.1\.2 Safety\nanalysis set/)
  const snippet = resultSnippet(target, 'SAFETY  ANALYSIS')
  assert.match(snippet, /^….*Safety analysis set.*…$/)
  assert.ok(snippet.length < 200)
  assert.deepEqual(findPassages(sections, ''), [])
  assert.deepEqual(findPassages(sections, 'unavailable'), [])
})

test('section numbers and endpoint abbreviations do not match unrelated substrings', () => {
  const sections = [page(1, '12.1.2 Interim'), page(2, '2.1.22 Another'), page(3, '2.1.2 Safety')]
  assert.deepEqual(
    findPassages(sections, '2.1.2').map((e) => e.sectionId),
    ['page-3'],
  )
  const endpoints = [page(4, 'Hospital admissions'), page(5, 'OS (overall survival)')]
  assert.deepEqual(
    findPassages(endpoints, 'OS').map((e) => e.sectionId),
    ['page-5'],
  )
})

test('literal input with numeric prefixes and punctuation remains searchable while typing', () => {
  const sections = [page(1, '2024(a) study'), page(2, '2024b study')]
  assert.deepEqual(
    findPassages(sections, '2024(').map((e) => e.sectionId),
    ['page-1'],
  )
  assert.deepEqual(findPassages(sections, '2024*'), [])
})
