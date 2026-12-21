import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { investigate, interimStatus } from '../src/investigate'
import { mapTopics } from '../src/studyCoverage'
import type { Trial, Decision } from '../src/types'

const interim = mapTopics.find((t) => t.id === 'interim')!
function study(...pages: string[]): Trial {
  return {
    id: 'fiction',
    name: 'Fiction',
    title: 'Synthetic design',
    phase: '',
    indication: '',
    doi: '',
    sourceUrl: '',
    sourceName: 'fiction.txt',
    sections: pages.map((text, i) => ({
      id: 'p' + (i + 1),
      title: 'Page ' + (i + 1),
      section: '',
      page: String(i + 1),
      text,
    })),
  }
}
const inspect = (...pages: string[]) => investigate(study(...pages), interim, [])

test('negation outranks monitoring and retrieval preserves contiguous source text', () => {
  const source = study(
    '',
    '1. Interim analysis .............. 22\n2. Another chapter ................. 23',
    'The IDMC will monitor safety and efficacy throughout the study.',
    '6.2 Interim analyses\r\nN o i nteri m a nal yses are pla n ne d f or t his tr ial.\r\nIf an unplanned interim analysis is requested, amend the protocol.',
    '8 REFERENCES\nAuthor AB. An interim analysis is planned in a different study.',
  )
  const result = investigate(source, interim, [])
  assert.equal(result.status, 'absent')
  assert.equal(result.scanned, 4)
  assert.equal(result.evidence[0].sectionId, 'p4')
  assert.equal(result.evidence[1].sectionId, 'p3')
  assert.equal(interimStatus(result.evidence), 'absent')
  assert.equal(interimStatus(result.evidence.slice(1)), 'uncertain')
  assert.deepEqual(investigate(source, interim, []), result)
  for (const e of result.evidence) {
    assert.ok(source.sections.find((s) => s.id === e.sectionId)?.text.includes(e.quote))
    assert.ok(e.quote.length <= 1100)
  }
})

test('an explicit plan or lack of a plan requires direct evidence', () => {
  for (const text of [
    'An interim analysis will be performed after 70 events.',
    'Two interim analyses are planned for this trial.',
    'We will conduct an interim efficacy analysis after half the events.',
    'One interim analysis for efficacy is planned at 55 deaths.',
  ])
    assert.equal(inspect(text).status, 'present', text)
  for (const text of [
    'There is no planned interim analysis for this trial.',
    'No formal interim analysis is planned.',
    'Interim analyses will not be conducted.',
    'The protocol does not include an interim analysis.',
  ])
    assert.equal(inspect(text).status, 'absent', text)
})

test('topical mentions, unrelated trials and conditional plans are insufficient', () => {
  for (const text of [
    'IDMC safety reviews occur every month.',
    'An interim safety analysis is planned for this committee.',
    'An interim analysis is planned for another study.',
    'If an interim analysis is planned, an amendment is required.',
    'No additional interim analyses are planned.',
    'The trial is group sequential.',
    'Is an interim analysis planned?',
    'No interim analysis has been reported.',
    'Interim analyses ........... 35',
    'References\nAn interim analysis is planned at 120 events.',
    'At 200 events the final analysis will occur.',
    '',
  ])
    assert.equal(inspect(text).status, 'uncertain', text)
  assert.deepEqual(inspect('The patient had valid SMBG measurements.').evidence, [])
})

test('conflicts preserve both excerpts despite repeated monitoring mentions', () => {
  const f = inspect(
    'The IDMC may review safety at any time. '.repeat(10),
    'No planned interim analysis.',
    'A formal interim analysis is planned after 25 events.',
  )
  assert.equal(f.status, 'conflict')
  assert.deepEqual(
    f.evidence.map((e) => e.sectionId),
    ['p2', 'p3', 'p1'],
  )
  assert.equal(interimStatus(f.evidence), 'conflict')
  assert.equal(interimStatus(f.evidence.slice(1)), 'present')
})

test('existing questions and private criteria suggest related items, never evidence', () => {
  const d: Decision = {
    id: 'd',
    projectId: 'p',
    trialId: 'fiction',
    status: 'draft',
    category: 'Other',
    title: 'Timing',
    scope: '',
    exceptions: '',
    rule: '',
    revision: 1,
    author: 'Tester',
    updated: '',
    history: [],
    evidence: [],
    questions: ['Interim analyses', 'Multiplicity control', 'Sample size and power'].map(
      (element, i) => ({
        id: String(i),
        label: 'P-' + i,
        element,
        kind: 'extraction_only',
        prompt: 'A case ' + i + '?',
        criteria:
          i === 1
            ? [
                {
                  id: 'x',
                  text: 'No interim analyses are planned.',
                  dimension: '',
                  importance: 'High',
                  scoring: 'Add',
                },
              ]
            : [],
      }),
    ),
  }
  const f = investigate(study('The primary endpoint is assessed at week six.'), interim, [
    d,
    { ...d, trialId: 'other' },
  ])
  assert.equal(f.status, 'uncertain')
  assert.deepEqual(f.evidence, [])
  assert.deepEqual(
    f.related.map((r) => r.questionId),
    ['0', '1'],
  )
  assert.ok(!JSON.stringify(f).includes('No interim analyses are planned.'))
})

test('other topics return bounded candidate evidence for review', () => {
  const trial = study(
    'The primary endpoint is response. Use hierarchical testing. The sample size target is 110. The safety population includes all treated patients.',
  )
  for (const topic of mapTopics.filter((t) => t.id !== 'interim')) {
    const f = investigate(trial, topic, [])
    assert.equal(f.status, 'uncertain')
    assert.equal(f.evidence.length, 1, topic.id)
  }
})
