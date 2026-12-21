import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { indexProtocol } from '../src/guided/protocol'
import {
  currentRReport,
  fields,
  inputNames,
  matchesChecks,
  methods,
  newRow,
  pageLocator,
  prepareRChecks,
  rContext,
  reportChecks,
  rSummary,
  type Method,
  type RContext,
  type RReport,
  type RRow,
  type RState,
} from '../src/guided/rChecks.ts'

async function fixture(): Promise<RContext> {
  const protocol = await indexProtocol('Synthetic protocol', [
    'Fictional study for testing.',
    'Allocation is equal. Check the final event boundary.',
  ])
  return {
    trial: {
      id: 'synthetic',
      name: 'Test',
      title: 'Fictional trial',
      phase: '',
      indication: '',
      doi: '',
      sourceUrl: '',
      sourceName: '',
      sections: [],
      workflowProtocol: protocol,
    },
    evidence: [{ sectionId: protocol.sections[1].id, quote: 'Allocation is equal.' }],
    promptId: 'P-008',
    revision: 2,
    question: {
      id: 'q',
      kind: 'derivation_required',
      prompt: 'Compute the required events.',
      label: '',
      element: 'Sample size and power',
      criteria: [
        {
          id: 'a',
          text: 'Give the allocation.',
          dimension: 'Inputs used',
          importance: 'Medium',
          scoring: 'Add',
        },
        {
          id: 'b',
          text: 'Give an event count.',
          dimension: 'Calculated value',
          importance: 'High',
          scoring: 'Add',
        },
      ],
    },
  }
}

const numeric = {
  alpha: '0.02',
  power: '.9',
  hr: '.67',
  ratio: '1',
  margin: '1',
  expected: '300',
  tolerance: '.25',
}
function row(ctx: RContext): RRow {
  return { ...newRow(ctx.question), source: 'Table 3', values: { ...numeric } }
}

test('checks bind to a numbered criterion and verified protocol pages, never to source notes', async () => {
  const ctx = await fixture()
  assert.equal(pageLocator(ctx), 'Protocol p. 2')
  const initial = newRow(ctx.question)
  assert.equal(initial.criterionId, 'b')
  assert.deepEqual(initial.values, {})
  const [first, second] = prepareRChecks([row(ctx), row(ctx)], ctx)
  assert.deepEqual(first, {
    id: 'P-008:c2-schoenfeld_events-1',
    method: 'schoenfeld_events',
    inputs: { alpha: 0.02, power: 0.9, hr: 0.67, ratio: 1, margin: 1 },
    unit: 'events',
    expected: 300,
    tolerance: 0.25,
    source: 'Protocol p. 2 · Table 3 · criterion 2',
  })
  assert.notEqual(first.id, second.id)
  assert.throws(() => prepareRChecks([{ ...row(ctx), criterionId: 'deleted' }], ctx), /criterion/)
  ctx.evidence[0].quote = 'Unsupported claim.'
  assert.throws(() => prepareRChecks([row(ctx)], ctx), /Link a passage/)
})

test('all supported methods build numeric checks, with only the selected fields and units', async () => {
  const ctx = await fixture()
  const values = {
    ...numeric,
    expected: '.01',
    alphas: '.01, .02',
    fraction: '.65',
    gamma: '-2',
    z: '2.3',
    events: '310',
    n_per_arm: '250',
    median_control_months: '16',
    dropout_per_year: '.04',
    accrual_months: '18',
    analysis_months: '30',
    prevalence: '.9',
    timing: '.5, .75, 1',
    spending_time: '.4, .8, 1',
    spending: 'ldof',
    look: '2',
    followup_months: '12',
    n_total: '520',
    unexpected: 'omit',
  }
  assert.equal(Object.keys(methods).length, 17)
  for (const method of Object.keys(methods) as Method[]) {
    const item = {
      ...row(ctx),
      method,
      values: method === 'schoenfeld_events_ceiling' ? numeric : values,
    }
    const [check] = prepareRChecks([item], ctx)
    assert.ok(inputNames(item).every((key) => fields[key]))
    assert.equal(check.unit, methods[method][1])
    assert.equal(check.method, method)
    assert.ok(!('unexpected' in check.inputs))
    if (method.startsWith('gs_') || method.startsWith('lf_')) {
      assert.ok(!('gamma' in check.inputs))
      assert.deepEqual(check.inputs.spending_time, [0.4, 0.8, 1])
      assert.equal(check.inputs.look, 2)
      const [hsd] = prepareRChecks([{ ...item, values: { ...values, spending: 'hsd' } }], ctx)
      assert.equal(hsd.inputs.gamma, -2)
    }
  }
})

test('whole-event verification keeps the raw method separate and accepts zero tolerance', async () => {
  const ctx = await fixture()
  const item: RRow = {
    ...row(ctx),
    method: 'schoenfeld_events_ceiling',
    values: { ...numeric, tolerance: '0' },
  }
  const [raw, whole] = prepareRChecks([row(ctx), item], ctx)
  assert.equal(raw.method, 'schoenfeld_events')
  assert.equal(whole.method, 'schoenfeld_events_ceiling')
  assert.equal(whole.tolerance, 0)
  assert.deepEqual(whole.inputs, raw.inputs)
  item.values.expected = '299.8'
  assert.throws(() => prepareRChecks([item], ctx), /whole event count/)
})

test('blank, percentage, nonnumeric or out-of-range values are never silently converted', async () => {
  const ctx = await fixture()
  for (const change of [
    { power: '90%' },
    { power: '90' },
    { ratio: '1:1' },
    { hr: '1' },
    { tolerance: ' ' },
    { expected: 'NaN' },
    { expected: '0x10' },
    { margin: '0' },
    { alpha: '1e420' },
    { tolerance: '-.1' },
    { alpha: '1 + .01' },
  ]) {
    const item = { ...row(ctx), values: { ...numeric, ...change } }
    assert.throws(() => prepareRChecks([item], ctx), /Check 1/)
  }
  for (const change of [
    { spending: 'unknown' },
    { timing: '.5,,1' },
    { timing: '.5, .5, 1' },
    { spending_time: '.5,.9' },
    { spending_time: '.3, .5, 1' },
    { look: '1.1' },
    { look: '3' },
    { gamma: '' },
  ]) {
    const values = {
      alpha: '.01',
      timing: '.5,1',
      spending_time: '.6,1',
      look: '1',
      spending: 'hsd',
      gamma: '0',
      expected: '.9',
      tolerance: '0',
      ...change,
    }
    assert.throws(
      () => prepareRChecks([{ ...row(ctx), method: 'gs_alpha', values }], ctx),
      /Check 1/,
    )
  }
})

test('report history survives reload, but changes to an input, question, criterion, revision or passage require a rerun', async () => {
  const ctx = await fixture()
  const rows = [row(ctx)]
  const checks = prepareRChecks(rows, ctx)
  const report: RReport = {
    passed: true,
    r_version: '4.4.1',
    gs_design_version: null,
    input_sha256: 'a'.repeat(64),
    script_sha256: 'b'.repeat(64),
    checks: [{ ...checks[0], actual: 299.75, difference: -0.25, passed: true }],
  }
  assert.ok(matchesChecks(report, checks))
  assert.equal(matchesChecks({ ...report, input_sha256: '' }, checks), false)
  assert.deepEqual(reportChecks(report), checks)
  assert.match(rSummary(report), /299.75 events/)
  const state: RState = JSON.parse(
    JSON.stringify({
      rows,
      current: true,
      runs: [{ context: rContext(ctx), at: '2026-01-01', report }],
    }),
  )
  const current = (change: Partial<RContext> = {}) => {
    const { question, promptId, evidence, trial, revision } = { ...ctx, ...change }
    return currentRReport(state, question, promptId, evidence, trial, revision)
  }
  assert.deepEqual(current(), report)
  assert.equal(current({ revision: 3 }), undefined)
  assert.equal(current({ promptId: 'P-007' }), undefined)
  assert.equal(current({ question: { ...ctx.question, prompt: 'New task.' } }), undefined)
  assert.equal(
    current({ question: { ...ctx.question, criteria: ctx.question.criteria.slice(1) } }),
    undefined,
  )
  assert.equal(current({ evidence: [{ ...ctx.evidence[0], quote: 'equal.' }] }), undefined)
  state.rows[0].values.ratio = '2'
  assert.equal(current(), undefined)
  assert.deepEqual(state.runs[0].report, report)
  state.rows[0].values.ratio = '1'
  state.runs[0].report.checks[0].actual = 299.1
  assert.equal(current(), undefined)
  state.runs[0].report.checks[0] = { ...checks[0], actual: 299, difference: -1, passed: false }
  state.runs[0].report.passed = false
  assert.equal(current()?.passed, false)
  assert.match(rSummary(current()!), /outside tolerance/)
})
