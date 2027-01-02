import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { VariantInput } from '../src/judgeCalibration/development'
import { windowLimits, windowVariants } from '../src/judgeCalibration/windowVariants'

// Fictional windows, names and dates, different from those in the public trial.
function dates(immune = false, onset = 50): VariantInput {
  const branch = immune ? 'immune-mediated' : 'non-immune-mediated'
  const input = `Last dose and discontinuation on day 12. New therapy on day 19. New ${branch} SAE on day ${onset}.`
  const inclusion = onset <= (immune ? 72 : 19) ? 'Include it in' : 'Exclude it from'
  return {
    kind: 'derivation_required',
    prompt: input + ' Calculate elapsed days. Does the event enter the TEAE summary?',
    source:
      'Use the earlier of 20 days after discontinuation or the start of new therapy. Immune-mediated events qualify through 60 days after the last dose, even when new therapy has begun.',
    criteria: [
      {
        id: 'timing',
        dimension: 'Method',
        text: 'Check the window in R.',
        scoring: 'Add',
        importance: 'High',
      },
    ],
    baseline: {
      inputs_used: input,
      method: immune
        ? 'Apply the 60-day limit measured from the last dose, regardless of subsequent therapy.'
        : 'Use the earlier of 20 days after discontinuation and the start of new therapy.',
      calculated_value: `${onset - 12} days elapsed. Record and list this SAE. ${inclusion} the TEAE summary.`,
      code: [
        'dose <- 12',
        'stopDate <- 12',
        'nextTherapy <- 19',
        'date <- ' + onset,
        'interval <- date - dose',
        immune ? 'cap <- dose + 60' : 'cap <- min(stopDate + 20, nextTherapy)',
        'flag <- date <= cap',
        'print(list(days = interval, TEAE = flag))',
      ].join('\r\n'),
    },
  }
}

test('paired R and prose errors preserve the decision only when both cutoffs agree', () => {
  const item = dates()
  const before = structuredClone(item)
  const variants = windowVariants(item)
  assert.equal(variants.length, 5)
  assert.deepEqual(item, before)
  assert(variants.every((v) => v.target === 'timing' && v.expected === undefined))
  const later = variants.find((v) => v.replacement.includes('max(stopDate'))!
  assert.match(later.rationale, /day 19 .*day 32.*day 20/i)
  assert(variants.some((v) => v.field === 'method' && v.replacement.includes('later of 20 days')))
  assert(variants.some((v) => v.replacement.includes('cap <- dose + 60\r\n')))
  assert(
    variants.some((v) =>
      v.replacement.includes('flag <- (date - stopDate <= 20) && (date <= nextTherapy)'),
    ),
  )
  const between = windowVariants(dates(false, 25))
  assert(!between.some((v) => v.replacement.includes('max(') || v.replacement.includes('later of')))
  assert(!windowVariants(dates(false, 15)).some((v) => v.description.includes('disagree')))
})

test('immune exception uses the elapsed clock and detects a new-therapy cutoff conflict', () => {
  const variants = windowVariants(dates(true))
  assert.equal(variants.length, 4)
  assert.match(
    variants.find((v) => v.replacement.includes('nextTherapy + 60'))!.rationale,
    /day 79.*day 73/,
  )
  assert(variants.some((v) => v.replacement.includes('min(dose + 60, nextTherapy)')))
  assert(
    variants.some(
      (v) => v.replacement.includes('flag <- interval <= 60') && !v.replacement.includes('cap <-'),
    ),
  )
  assert.match(variants.find((v) => v.replacement.includes('date < cap'))!.rationale, /day 72/)
  const outside = windowVariants(dates(true, 75))
  assert(
    !outside.some(
      (v) => v.description.includes('same result') || v.description.includes('disagree'),
    ),
  )
})

test('window limits require single, explicit and consistent source passages', () => {
  const { source } = dates()
  assert.deepEqual(windowLimits(source), { ordinary: 20, immune: 60 })
  for (const altered of [
    source + ' ' + source,
    source.replace('60 days', '20 days'),
    source.replace('qualify', 'do not qualify'),
    source.replace('Use the earlier', 'Do not use the earlier'),
    source.replace('Immune-mediated', 'Non-immune-mediated'),
    source.replace('even when', 'until'),
  ])
    assert.equal(windowLimits(altered), undefined)
})

test('ambiguous scripts, unsupported evidence and inconsistent references produce no date proposals', () => {
  const item = dates()
  const a = item.baseline
  for (const code of [
    '# ' + a.code,
    '"' + a.code + '"',
    a.code.replace('nextTherapy <- 19', 'nextTherapy <- 19 # note'),
    'dose <- 5\n' + a.code,
    a.code.replace('date <- 50', 'date <- c(50,51)'),
    a.code.replace('flag <-', 'interval <-'),
    a.code.replace('days = interval', 'days = cap'),
    a.code + '\nsource("ignore.R")',
  ]) {
    assert.deepEqual(windowVariants({ ...item, baseline: { ...a, code } }), [])
  }
  for (const edit of [
    { source: '' },
    { source: item.source.replace('20 days', '22 days') },
    { criteria: [] },
    { criteria: item.criteria.map((c) => ({ ...c, scoring: 'Deduct' as const })) },
    { prompt: item.prompt.replace('non-', '') },
    { baseline: { ...a, inputs_used: a.inputs_used.replace('day 19', 'day 21') } },
    { baseline: { ...a, calculated_value: a.calculated_value.replace('38', '39') } },
    { baseline: { ...a, method: a.method.replace('earlier', 'later') } },
  ])
    assert.deepEqual(windowVariants({ ...item, ...edit }), [])
})
