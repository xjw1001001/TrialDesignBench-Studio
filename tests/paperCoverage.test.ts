import assert from 'node:assert/strict'
import { test } from 'node:test'
import { designGroup, interimExcerpts, questionCoverage } from '../src/paper/coverage'
import { protocolCoverage } from '../src/paper/protocolCoverage'
import type { Page, Topic } from '../src/paper/types'

test('the design map and question list share the same design groups', () => {
  assert.equal(designGroup({ element: 'Interim analyses' }), 'Interim analyses')
  assert.equal(designGroup({ element: 'Visit windows' }), 'Others')
})

test('coverage preserves empty rows, question order and custom topics without counting a question twice', () => {
  const extract = { id: 'A', element: 'Sample size and power', kind: 'extraction_only' } as const
  const derive = { ...extract, id: 'B', kind: 'derivation_required' } as const
  const other = { ...extract, id: 'C', element: 'Visit timing' }
  const { rows, total, extractions, derivations } = questionCoverage([other, derive, extract])
  assert.deepEqual([total, extractions, derivations], [3, 2, 1])
  assert.deepEqual(
    rows.map((r) => r.questions),
    [[], [], [], [derive, extract], [other]],
  )
  assert.deepEqual(rows[3].extractions, [extract])
  assert.deepEqual(rows[3].derivations, [derive])
  assert.deepEqual(rows[4].extractions, [other])
  assert.equal(questionCoverage([derive]).extractions, 0)
  assert.equal(questionCoverage([]).rows.length, 5)
})

test('interim excerpts retain the first exact passage per document, including line wraps', () => {
  const protocol = 'No interim analysis is planned\nfor this study.'
  const sap = 'There is no planned interim analysis for this study.'
  assert.deepEqual(
    interimExcerpts([
      { doc: 'Protocol', page: 3, text: 'Interim analysis\n   ' + protocol },
      { doc: 'Protocol', page: 8, text: protocol },
      { doc: 'SAP', page: 1, text: 'Study design. ' + sap + ' Other text.' },
    ]),
    [
      { doc: 'Protocol', page: 3, quote: protocol },
      { doc: 'SAP', page: 1, quote: sap },
    ],
  )
})

test('an empty source, a different study or a partial statement gives no absence evidence', () => {
  assert.deepEqual(interimExcerpts([]), [])
  assert.deepEqual(
    interimExcerpts([
      { doc: 'Protocol', page: 1, text: 'No interim analysis is planned for this study unless requested.' },
      { doc: 'Protocol', page: 2, text: 'No interim analysis is planned for that study.' },
      { doc: 'SAP', page: 3, text: 'Interim assessment at day 30.' },
    ]),
    [],
  )
})

const page = (text: string): Page => ({ doc: 'Protocol', page: 6, text })
const task = (id: string, prompt: string, text: string, checks: string[] = []) => ({
  id,
  prompt,
  criteria: [{ text, checks }],
})
const duration = 'DOR for patients who have not progressed at cut-off will be\n  censored at the last scan.'
const eligibility =
  'For patients who demonstrated confirmed responses, DOR is defined as the time from first response until death.'

test('a shared protocol page does not turn a related topic into a covered one', () => {
  const source = page(eligibility + ' ' + duration)
  const question = task('X', 'Who enters DOR analysis?', 'Includes responders in DOR analysis.')
  const points = protocolCoverage([source], [question], [])
  const asked = points.find((p) => p.title === 'Eligibility for DOR analysis')!
  const gap = points.find((p) => p.title.startsWith('DOR censoring'))!
  assert.equal(asked.status, 'asked')
  assert.deepEqual(asked.matches, [{ id: 'X', requirement: question.criteria[0].text }])
  assert.equal(gap.status, 'unasked')
  assert.deepEqual(gap.evidence, [{ doc: 'Protocol', page: 6, quote: duration }])
  assert.deepEqual(
    protocolCoverage([source], [], []).map((p) => p.title),
    points.map((p) => p.title),
  )
  assert.deepEqual(protocolCoverage([{ ...source, doc: 'SAP' }], [question], []), [])
})

test('matching follows current scored checks, never stale parent text or a prompt alone', () => {
  const source = page(duration)
  const ask = 'How is DOR censored if no event occurs?'
  const requirement = 'Censors at the last scan.'
  const old = task('Z', ask, requirement, ['Reports the analysis population.'])
  const current = task('Z', ask, 'Uses the specified rule.', [requirement])
  assert.equal(protocolCoverage([source], [old], [])[0].status, 'check')
  assert.equal(protocolCoverage([source], [current], [])[0].status, 'asked')
  assert.equal(protocolCoverage([source], [], [])[0].status, 'unasked')
  assert.equal(
    protocolCoverage([source], [{ ...current, prompt: 'Describe screening.' }], [])[0].status,
    'unasked',
  )
})

test('study-specific decisions require exact protocol citations and a rubric match', () => {
  const source = page('The blue window closes before the last visit.')
  const point: Topic = {
    id: 'A',
    title: 'Blue window',
    element: 'Visits',
    rule: source.text,
    depends: [],
    evidence: [{ doc: 'Protocol', quote: source.text, page: 6 }],
  }
  const question = task('V', 'When does the blue window close?', source.text)
  assert.equal(protocolCoverage([source], [question], [point])[0].status, 'asked')
  assert.equal(protocolCoverage([source], [{ ...question, criteria: [] }], [point])[0].status, 'check')
  const [gap] = protocolCoverage([source], [], [point])
  assert.equal(gap.element, 'Others')
  assert.equal(gap.status, 'unasked')
  assert.deepEqual(protocolCoverage([page('Changed source.')], [question], [point]), [])
  assert.deepEqual(
    protocolCoverage([source], [], [{ ...point, evidence: [{ ...point.evidence[0], doc: 'SAP' }] }]),
    [],
  )
})

test('an explicit absence of planned analysis is not a missing question', () => {
  const source = page('No interim analysis is planned for this study.')
  assert.deepEqual(
    protocolCoverage(
      [source],
      [],
      [
        {
          id: 'NoIA',
          element: 'Interim analyses',
          title: 'No interim look',
          rule: source.text,
          depends: [],
          evidence: [{ doc: 'Protocol', page: 6, quote: source.text }],
        },
      ],
    ),
    [],
  )
})
