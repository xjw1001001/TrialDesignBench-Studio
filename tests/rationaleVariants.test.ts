import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { rationaleCases } from './fixtures/rationale302'
import {
  fromApproved,
  problem,
  suggest,
  type Approved,
  type Item,
} from '../src/judgeCalibration/development'
import { localTests, testChange, testText } from '../src/judgeCalibration/localTests'
import { fractionVariants, penaltyVariants } from '../src/judgeCalibration/contrasts'

const [ordinary, immune, timing, events, listings] = rationaleCases
function question(item: Item) {
  return {
    id: 'unrelated',
    label: '',
    kind: item.kind,
    criteria: item.criteria,
    element: item.element,
    prompt: item.prompt,
  }
}
for (const { id, item, expected } of rationaleCases) {
  test(
    id +
      ' · Calibration and Critic reproduce ' +
      expected.length +
      ' public dev edits without ballots',
    () => {
      const copy = structuredClone(item)
      const variants = suggest(item)
      const critic = localTests(question(item), '', [item.source], item.baseline)
      assert.deepEqual(critic.variants, variants)
      assert.equal(problem({ ...item, variants }), '')
      assert.deepEqual(item, copy)
      assert(
        variants.every(
          (v) =>
            !('expected' in v) &&
            v.rationale.trim() &&
            (!v.target || item.criteria.some((c) => c.id === v.target)),
        ),
      )
      for (const sample of expected) {
        const matches = variants.filter(
          (v) => v.field === sample.field && v.replacement === sample.replacement,
        )
        assert.equal(matches.length, 1, sample.id)
        const [variant] = matches
        const answer = testText(item.baseline, variant)
        assert(!answer.includes(variant.rationale))
        if (item.kind === 'derivation_required') {
          assert.deepEqual(testChange(item.baseline, answer), {
            field: sample.field,
            replacement: sample.replacement,
          })
          if (sample.field === 'code') assert(answer.includes(item.baseline.calculated_value))
        } else assert.equal(answer, sample.replacement)
      }
    },
  )
}
test('five drafts have 24 distinct changes including ten R-only contrasts, never holdout or signed labels', () => {
  const changes = rationaleCases.flatMap((g) => g.expected)
  assert.equal(new Set(changes.map((x) => x.id)).size, 24)
  assert.equal(changes.filter((x) => x.field === 'code').length, 10)
  assert.equal(ordinary.item.family, immune.item.family)
  assert.equal(ordinary.item.family, listings.item.family)
  assert(
    rationaleCases.every(
      (g) => g.item.split === 'dev' && g.item.criteria.every((c) => c.scoring === 'Add'),
    ),
  )
})

test('both Studio seed branches generate from the prompt and rule without a saved answer or a fabricated approval', () => {
  const { decisions } = JSON.parse(readFileSync('data/seed.json', 'utf8'))
  const rule = decisions.find((d: { id: string }) => d.id === 'teae').rule
  for (const { item } of [ordinary, immune]) {
    const input = { ...question(item), referenceAnswer: '' }
    const a = localTests(input, rule, [item.source], {})
    assert.equal(a.baseline.code, item.baseline.code)
    assert.equal(a.baseline.calculated_value, item.baseline.calculated_value)
    assert.equal(a.baseline.inputs_used, item.baseline.inputs_used)
    const { family, trial, sourceVersion, element, kind, criteria, prompt, source } = item
    const approved: Approved = {
      pinned: {
        family,
        trial,
        sourceVersion,
        element,
        kind,
        criteria,
        prompt,
        source,
        origin: {
          decision: 'test',
          project: 'test',
          question: 'test',
          revision: 1,
          approval: 'example',
          criterionIds: [],
          stamp: 'example',
        },
      },
      passages: [{ label: 'Source', quote: source }],
      rule,
      reference: '',
      probes: [],
    }
    const dev = fromApproved(approved)
    assert.deepEqual(dev.variants, a.variants)
    assert.equal(problem(dev), '')
    for (const weak of [
      source.replace('record study-drug-related', 'review'),
      source.replace('90 days', '85 days'),
      '',
    ]) {
      const b = localTests(input, rule, [weak], {})
      assert.equal(b.baseline.code, '')
      assert.equal(b.variants.length, 0)
    }
    const explicit = localTests(
      { ...input, referenceAnswer: 'An incomplete private solution.' },
      rule,
      [source],
      {},
    )
    assert.equal(explicit.baseline.code, '')
    assert.equal(explicit.baseline.method, 'An incomplete private solution.')
  }
})

test('counterexamples distinguish wrong, contradictory and equivalent rules independently of the report', () => {
  const n = suggest(ordinary.item),
    i = suggest(immune.item)
  assert.match(n.find((v) => v.replacement.includes('max(stop_day'))!.rationale, /day 116/)
  assert.match(i.find((v) => v.replacement.includes('next_tx + 90L'))!.rationale, /day 191/)
  assert.match(i.find((v) => v.replacement.includes('onset < cutoff'))!.rationale, /day 190/)
  assert.match(n.find((v) => v.description.includes('disagree'))!.rationale, /190 \(include\)/)
  assert.match(i.find((v) => v.description.includes('disagree'))!.rationale, /115 \(exclude\)/)
  // Independent arithmetic on the same synthetic dates. No generated R is run.
  const dates = [114, 116, 120, 160, 190, 191, 205, 206]
  const changed = (l: number, r: number) => dates.filter((d) => d <= l !== d <= r)
  assert.deepEqual(changed(Math.min(130, 115), Math.max(130, 115)), [116, 120])
  assert.deepEqual(changed(100 + 90, 115 + 90), [191, 205])
  for (const d of dates) {
    assert.equal(d <= Math.min(130, 115), d - 100 <= 30 && d <= 115)
    assert.equal(d <= 190, d - 100 <= 90)
  }
})

test('a structured test with two changed fields cannot be imported as a single change', () => {
  const item = ordinary.item
  const text = testText(item.baseline, suggest(item)[0])
  assert.equal(testChange(item.baseline, text.replace('60 days elapsed', '61 days elapsed')), null)
  assert.equal(testChange(item.baseline, text.replace('R code:', 'Script:')), null)
  assert.equal(testChange(item.baseline, 'Manual prose'), undefined)
})

test('only an explicit penalty can become a Deduct target, never an omission or a proposed rule', () => {
  for (const { item } of [timing, listings]) {
    assert(penaltyVariants(item).every((v) => !v.target && v.description.includes('Exploratory')))
    assert.deepEqual(penaltyVariants({ ...item, source: '' }), [])
  }
  const item = timing.item
  const c = {
    ...item.criteria[0],
    id: 'timing-error',
    scoring: 'Deduct' as const,
    text: 'Claims that treatment was chosen after allocation.',
  }
  const active = { ...item, criteria: [c, ...item.criteria] }
  const controls = penaltyVariants(active)
  assert.equal(controls.length, 3)
  assert(controls.every((v) => v.target === c.id && !v.expected))
  assert.match(controls[0].replacement, /Treatment was chosen after allocation\.$/)
  assert.match(controls[1].replacement, /incorrect to say/)
  assert.match(controls[2].replacement, /claim I reject/)
  assert(
    suggest(active)
      .filter((v) => v.description.includes('Omit'))
      .every((v) => v.target !== c.id),
  )
  assert.deepEqual(
    penaltyVariants({ ...item, criteria: [{ ...c, text: 'Omits the timing.' }] }),
    [],
  )
})

test('no spurious adjacent rounding error, unsupported attribution or code replacement in comments', () => {
  const item = events.item
  assert(!suggest(item).some((v) => v.replacement.includes('401 deaths')))
  const { code } = item.baseline
  for (const invalid of [
    '# ' + code,
    code.replace('500L', '0L'),
    code.replace('400L', '"400"'),
    code + '\nprint(0)',
  ]) {
    assert.deepEqual(
      fractionVariants({ ...item, baseline: { ...item.baseline, code: invalid } }),
      [],
    )
  }
  assert(!fractionVariants({ ...item, source: '' }).some((v) => v.field === 'method'))
  const variant = fractionVariants({ ...item, source: item.source.replace('400', '350') })
  assert(!variant.some((v) => v.field === 'method'))
})
