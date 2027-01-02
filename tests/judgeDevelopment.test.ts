import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import {
  type Approved,
  type Item,
  fromApproved,
  criticRequest,
  fromProbe,
  problem,
  suggest,
  validAddition,
} from '../src/judgeCalibration/development'

function example(n: number): Approved {
  const data: Item = JSON.parse(readFileSync('backend/judge_calibration/examples.json', 'utf8'))[n]
  const { baseline, variants, split, revision, criteria, ...rest } = data
  const origin = {
    project: 'demo',
    decision: 'rule',
    question: 'Q1',
    revision: 3,
    stamp: 'private-stamp',
    approval: 'private-approval',
    criterionIds: criteria.map((c) => c.id),
  }
  const reference =
    n === 0
      ? [
          'Inputs used: ' + baseline.inputs_used,
          'Method: ' + baseline.method,
          'Result: ' + baseline.calculated_value,
          '~~~r',
          baseline.code,
          '~~~',
        ]
          .join('\n')
          .replaceAll('~', String.fromCharCode(96))
      : baseline.extracted_value
  return {
    pinned: { ...rest, origin, criteria },
    reference,
    rule: 'Apply the rule in Table 3.',
    passages: [{ label: 'Table 3', quote: data.source }],
    probes: [],
  }
}

test('local derivation variants keep the reported number fixed for method and R changes', () => {
  const source = example(0)
  const item = fromApproved(source)
  assert.match(item.baseline.code, /weighted\.mean/)
  assert.equal(item.baseline.calculated_value, '20.2%')
  assert.equal(problem(item), '')
  const alt = item.variants.find((v) => v.description === 'Equivalent R calculation')!
  assert.equal(alt.field, 'code')
  assert.match(alt.replacement, /sum\(x\) \/ sum\(n\)/)
  const wrong = item.variants.find((v) => v.description === 'R and explanation disagree')!
  assert.match(wrong.replacement, /p <- mean\(x \/ n\)/)
  assert.equal(wrong.target, 'method')
  assert.equal(item.variants.find((v) => v.description === 'Adjacent value')!.replacement, '20.3%')
  assert(
    item.variants.some((v) => v.field === 'method' && v.description.startsWith('Wrong weighting')),
  )
  assert(item.variants.some((v) => v.target === 'penalty' && v.replacement.includes('imputed')))
  assert(item.variants.every((x) => !x.expected))
  assert.deepEqual(suggest(item), item.variants)
})

test('unstructured reference leaves missing R, inputs and result visibly incomplete', () => {
  const item = fromApproved({ ...example(0), reference: 'Use the joint normal distribution.' })
  assert.equal(item.baseline.method, 'Use the joint normal distribution.')
  assert.deepEqual(
    [item.baseline.inputs_used, item.baseline.calculated_value, item.baseline.code],
    ['', '', ''],
  )
  assert.match(problem(item), /reference/)
  item.baseline.code = 'rho <- sqrt(t)'
  assert(suggest(item).some((x) => x.replacement === 'rho <- t'))
})

test('critic receives only pinned excerpts and rubric, never reference or author edits', () => {
  const source = example(0)
  const request = criticRequest(source)
  assert.deepEqual(Object.keys(request).sort(), ['criteria', 'evidence', 'kind', 'prompt', 'rule'])
  assert.deepEqual(request.evidence, [source.passages[0].quote])
  assert.deepEqual(Object.keys(request.criteria[0]).sort(), [
    'dimension',
    'importance',
    'scoring',
    'text',
  ])
  assert.equal(request.criteria.at(-1)?.scoring, 'Deduct')
  assert(!JSON.stringify(request).includes('private-stamp'))
  assert(!JSON.stringify(request).includes('weighted.mean'))
})

test('alternate endpoint explanations require the same day in prompt, quotation and reference', () => {
  const source = example(1)
  source.reference = 'Yes. Day 31 is the last included day.'
  source.assignedSplit = 'holdout'
  const item = fromApproved(source, 'dev')
  assert.equal(item.split, 'holdout')
  const alt = item.variants.find((v) => v.description === 'Equivalent interval')
  assert.equal(alt?.replacement, 'Yes. The inclusive window runs from day 25 through day 31.')
  assert.equal(alt?.target, 'boundary')
  assert(item.variants.some((v) => v.replacement === 'Yes. Day 31 is the first included day.'))
  for (const changed of [
    { source: 'No verified range.' },
    { prompt: 'Did the day 28 visit qualify?' },
  ])
    assert(!suggest({ ...item, ...changed }).some((v) => v.description === 'Equivalent interval'))
})

test('one-field extraction drafts respect holdout, evidence, duplicates and explicit Critic selection', () => {
  const source = example(1)
  const item = fromApproved(source, 'holdout')
  assert.equal(item.split, 'holdout')
  assert.equal(item.revision, '3')
  assert(item.variants.every((v) => v.field === 'extracted_value'))
  assert(item.variants.some((v) => v.description === 'Rule reversal'))
  assert(item.variants.some((v) => v.description === 'Omit one claim'))
  assert(item.criteria.every((c) => c.evidence === '[1] Table 3'))
  const v = fromProbe(item, {
    answer: 'A remote visit never qualifies.',
    kind: 'mistake',
    criterionIndex: 0,
    origin: 'c1',
  })
  assert.equal(v.target, 'credit')
  assert(validAddition(item, v))
  assert(!validAddition(item, { ...v, replacement: ' ' + source.reference + ' ' }))
  item.variants.push(v, { ...v, replacement: v.replacement + ' ' })
  assert.match(problem(item), /duplicated/)
  assert.equal(fromApproved({ ...source, reference: '' }).baseline.extracted_value, source.rule)
})
