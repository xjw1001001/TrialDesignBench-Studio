import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { suggestMatches } from '../src/decisionMatch'
import type { Content, Decision } from '../src/types'

const section = { sectionId: 'p18', quote: 'Source text containing several rules.' }
function draft(prompt: string, overrides: Partial<Content> = {}): Content {
  return {
    title: '',
    rule: '',
    scope: '',
    exceptions: '',
    evidence: [section],
    category: 'Analysis populations',
    questions: [
      { id: 'new', prompt, label: '', element: '', criteria: [], kind: 'extraction_only' },
    ],
    ...overrides,
  }
}
function candidate(id: string, prompt: string, details: Partial<Content>): Decision {
  return {
    id,
    revision: 1,
    status: 'draft',
    author: 'Fixture',
    projectId: 'fixture',
    trialId: 'DAPA-HF',
    updated: '',
    history: [],
    ...draft(prompt, details),
  }
}
const assignment = candidate(
  'assign',
  'Which treatment group applies to patients who received the wrong medication for safety analysis?',
  {
    title: 'Treatment group assignment following incorrect treatment administration',
    rule: 'For efficacy, use the randomized group. For safety, use the treatment received if the patient took only the incorrect treatment.',
    scope: 'Patients with a known randomized group and a documented treatment error.',
  },
)
const inclusion = candidate(
  'include',
  'Should the patient be excluded from the primary analysis after a protocol deviation?',
  {
    title: 'Impact of important protocol deviations on primary efficacy analysis',
    rule: 'The ITT principle applies. A protocol deviation does not imply exclusion from the primary analysis.',
    scope: 'Primary efficacy analysis',
  },
)
const library = [assignment, inclusion]

test('wrong study drug is a scenario, not a decision target', () => {
  for (const [prompt, expected] of [
    [
      'Patient A received the wrong drug. Which treatment group is used in the safety analysis?',
      'assign',
    ],
    [
      'After a dosing error, should the participant be excluded from primary efficacy analysis?',
      'include',
    ],
    ['患者用错药，安全性分析应该按哪组分析？', 'assign'],
    ['分析错服用药的病人应该纳入哪个安全性组？', 'assign'],
    [
      'How should a patient who only received the incorrect treatment be analyzed for safety?',
      'assign',
    ],
    ['患者违反入排标准，是否应排除出主要疗效分析？', 'include'],
  ]) {
    const r = suggestMatches(draft(prompt), library)
    assert.equal(r.kind, 'existing', prompt)
    assert.deepEqual(r.ids, [expected])
    assert.equal(r.confidence, 'possible')
    assert.equal(r.ranked.length, 2)
    assert.equal(r.ranked[0].id, expected)
  }
})

test('complementary targets suggest multiple links, similar alternatives do not', () => {
  for (const prompt of [
    'The patient received the wrong drug. Should the patient be excluded? Which group is used for safety?',
    '患者用错药，是否应被排除？如果保留，安全性如何分组？',
  ]) {
    const r = suggestMatches(draft(prompt), library)
    assert.equal(r.kind, 'multiple')
    assert.deepEqual(r.ids.sort(), ['assign', 'include'])
    assert.equal(r.confidence, 'possible')
  }
  const r = suggestMatches(inclusion, [inclusion, { ...inclusion, id: 'similar' }])
  assert.equal(r.kind, 'existing')
  assert.equal(r.confidence, 'possible')
  assert.equal(r.ids.length, 1)
})

test('same page and category are insufficient for a new target', () => {
  for (const prompt of [
    'How should missing efficacy data after discontinuation be imputed?',
    '患者提前退出研究，缺失的疗效数据如何处理？',
    '',
  ]) {
    const r = suggestMatches(draft(prompt), library)
    assert.equal(r.kind, 'new')
    assert.deepEqual(r.ids, [])
  }
  assert.equal(suggestMatches(draft('First question'), []).kind, 'new')
})

test('strong requires a unique matching rule, compatible scope and no new exceptions', () => {
  const other = draft('Does the deviation require exclusion from primary analysis?', {
    rule: inclusion.rule,
    scope: inclusion.scope,
  })
  const r = suggestMatches(other, library)
  assert.equal(r.confidence, 'strong')
  assert.deepEqual(r.ids, ['include'])
  assert.equal(r.duplicates.length, 0)
  const extend = suggestMatches(
    { ...other, exceptions: 'Consent withdrawal needs separate handling.' },
    library,
  )
  assert.equal(extend.kind, 'extend')
  assert.equal(extend.confidence, 'possible')
  assert.equal(
    suggestMatches(
      { ...other, scope: 'Primary efficacy analysis and sensitivity analyses' },
      library,
    ).kind,
    'extend',
  )
  const outside = suggestMatches({ ...other, scope: 'Per-protocol only' }, library)
  assert.notEqual(outside.confidence, 'strong')
  const different = suggestMatches(
    { ...other, rule: inclusion.rule.replace('does not imply', 'requires') },
    library,
  )
  assert.notEqual(different.confidence, 'strong')
})

test('duplicates compare prompts independently and preserve meaningful changes', () => {
  const original = assignment.questions[0].prompt
  const repeated = draft('  ' + original.toUpperCase().replaceAll(' ', '\n   '))
  const near = {
    ...assignment,
    id: 'near',
    questions: draft(original.replace('medication', 'drug')).questions,
  }
  const candidates = [near, assignment]
  const before = structuredClone(candidates)
  const r = suggestMatches(repeated, candidates)
  assert.deepEqual(
    r.duplicates.map((d) => [d.decisionId, d.exact]),
    [
      ['assign', true],
      ['near', false],
    ],
  )
  assert.deepEqual(candidates, before)
  const cutoff = candidate('cutoff', 'What happens when p < 0.05?', {
    rule: 'Check the threshold.',
  })
  assert.equal(
    suggestMatches(draft('What happens when p > 0.05?'), [cutoff]).duplicates.some((d) => d.exact),
    false,
  )
  assert.deepEqual(suggestMatches(draft(''), [candidate('empty', '', {})]).duplicates, [])
})

test('all candidates remain ranked for a caller to shortlist, including drafts without rules', () => {
  const others = Array.from({ length: 10 }, (_, n) => candidate('other-' + n, '', {}))
  const r = suggestMatches(assignment, [...others, ...library])
  assert.equal(r.ranked[0].id, 'assign')
  assert.equal(r.ranked.length, 12)
  assert.ok(r.ranked.every((row) => row.score >= 0 && row.score <= 1 && row.reason.length))
})
