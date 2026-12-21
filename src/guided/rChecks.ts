import type { Evidence, Question, Trial } from '../types'
import { verifiedProtocol } from './protocol'

// The local runner has a fixed, numeric-only interface. Keep display names and
// field ordering here. The backend revalidates every input before calling R.
const gs = 'alpha timing spending_time spending look'
const lf =
  gs +
  ' power hr ratio median_control_months dropout_per_year accrual_months followup_months n_total'
export const methods = {
  schoenfeld_events: ['Schoenfeld · required events', 'events', 'alpha power hr margin ratio'],
  schoenfeld_events_ceiling: [
    'Schoenfeld · whole events (ceiling)',
    'events',
    'alpha power hr margin ratio',
  ],
  schoenfeld_power: ['Schoenfeld · power', 'probability', 'alpha events hr margin ratio'],
  expected_events: [
    'Projected events at analysis',
    'events',
    'n_per_arm median_control_months hr dropout_per_year accrual_months analysis_months prevalence',
  ],
  alpha_sum: ['Total alpha for one scenario', 'probability', 'alphas'],
  hsd_alpha: ['Hwang–Shih–DeCani · cumulative alpha', 'probability', 'alpha fraction gamma'],
  nominal_p: ['Upper-tail p from Z', 'probability', 'z'],
  hr_bound: ['HR boundary from Z', 'HR', 'z events margin ratio'],
  gs_z: ['Sequential · Z boundary', 'Z', gs],
  gs_p: ['Sequential · nominal p', 'probability', gs],
  gs_alpha: ['Sequential · cumulative alpha', 'probability', gs],
  gs_hr_bound: ['Sequential · HR boundary', 'HR', gs + ' events margin ratio'],
  gs_power: ['Sequential · cumulative power', 'probability', gs + ' events hr margin ratio'],
  gs_events: ['Sequential · required events', 'events', gs + ' power hr margin ratio'],
  lf_events: ['Lachin–Foulkes · events', 'events', lf],
  lf_subjects: ['Lachin–Foulkes · enrollment', 'subjects', lf],
  lf_months: ['Lachin–Foulkes · analysis month', 'months', lf],
} as const

export const fields: Record<string, string> = {
  alpha: 'One-sided alpha',
  power: 'Power',
  hr: 'Alternative HR',
  margin: 'Null HR (1 for superiority)',
  ratio: 'Allocation (experimental ÷ control)',
  events: 'Final events in both arms',
  n_per_arm: 'Subjects per arm',
  median_control_months: 'Control median (months)',
  dropout_per_year: 'Annual dropout fraction',
  accrual_months: 'Accrual (months)',
  analysis_months: 'Analysis month from accrual start',
  followup_months: 'Follow-up (months)',
  prevalence: 'Prevalence fraction',
  n_total: 'Total enrollment for accrual rate',
  alphas: 'Alpha allocations',
  fraction: 'Spending fraction',
  gamma: 'HSD gamma',
  z: 'Z statistic',
  timing: 'Information fractions',
  spending_time: 'Spending fractions',
  spending: 'Spending function',
  look: 'Analysis number (starts at 1)',
  expected: 'Expected value',
  tolerance: 'Absolute tolerance',
}

export type Method = keyof typeof methods
type Input = number | number[] | string
export type RCheck = {
  id: string
  method: Method
  inputs: Record<string, Input>
  source: string
  expected: number
  tolerance: number
  unit: string
}
export type RResult = RCheck & { actual: number; difference: number; passed: boolean }
export type RReport = {
  checks: RResult[]
  passed: boolean
  r_version: string
  gs_design_version: string | null
  input_sha256: string
  script_sha256: string
}
export type RRow = {
  criterionId: string
  method: Method
  source: string
  values: Record<string, string>
}
export type RRun = {
  at: string
  by?: string
  revision?: number
  context: string
  report: RReport
}
export type RState = { rows: RRow[]; runs: RRun[]; current?: boolean }
export type RContext = {
  question: Question
  promptId: string
  evidence: Evidence[]
  trial: Trial
  revision?: number
}

export function newRow(question: Question): RRow {
  const target =
    question.criteria.find((c) => c.dimension === 'Calculated value') || question.criteria[0]
  return { criterionId: target?.id || '', method: 'schoenfeld_events', source: '', values: {} }
}

export function inputNames(row: RRow) {
  const keys = methods[row.method][2].split(' ')
  if (keys.includes('spending') && row.values.spending === 'hsd') {
    keys.splice(keys.indexOf('look'), 0, 'gamma')
  }
  return keys
}

export function pageLocator({ trial, evidence }: RContext) {
  if (!verifiedProtocol(trial, evidence)) return ''
  const pages = new Set(evidence.map((e) => e.sectionId.split(':p').at(-1)))
  return 'Protocol ' + (pages.size === 1 ? 'p. ' : 'pp. ') + [...pages].join(', ')
}

// Compare exact text, including quote order. Persistence can change object key order.
export function rContext({ question: q, promptId, evidence, trial, revision }: RContext) {
  return JSON.stringify([
    trial.id,
    trial.workflowProtocol?.hash,
    trial.workflowProtocol?.pdfSha256,
    promptId,
    revision,
    q.id,
    q.kind,
    q.element,
    q.prompt,
    q.referenceAnswer,
    q.criteria.map((c) => [c.id, c.dimension, c.text, c.importance, c.scoring]),
    evidence.map((e) => [e.sectionId, e.quote]),
  ])
}

function decimal(key: string, text: string) {
  if (
    !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text.trim()) ||
    Math.abs(Number(text)) > 1e15
  ) {
    throw Error('Enter a number for ' + fields[key] + '. Use decimals instead of percentages.')
  }
  return Number(text)
}

function parseInput(key: string, raw: string): Input {
  if (key === 'spending') {
    if (!['hsd', 'ldof', 'ldpocock'].includes(raw)) throw Error('Choose the spending function.')
    return raw
  }
  if (['timing', 'spending_time', 'alphas'].includes(key)) {
    const xs = raw.split(',').map((x) => decimal(key, x))
    if (key === 'alphas') {
      if (xs.length > 64 || xs.some((v) => v < 0 || v > 1))
        throw Error('Enter 1–64 alpha allocations from 0 to 1.')
    } else if (
      xs.length < 2 ||
      xs.length > 10 ||
      xs.at(-1) !== 1 ||
      xs.some((v, i) => v <= (xs[i - 1] ?? 0))
    ) {
      throw Error(fields[key] + ' must have 2–10 increasing positive fractions ending at 1.')
    }
    return xs
  }
  const n = decimal(key, raw)
  if (key === 'alpha' && !(n > 0 && n < 0.5))
    throw Error('Use a one-sided alpha between 0 and 0.5.')
  if (key === 'power' && !(n > 0.5 && n < 1)) throw Error('Use power between 0.5 and 1.')
  if (['prevalence', 'fraction', 'dropout_per_year'].includes(key)) {
    if (n < 0 || n > 1 || (key === 'dropout_per_year' && n === 1))
      throw Error(fields[key] + ' must be between 0 and 1. Annual dropout must be below 1.')
  } else if (key === 'z' || key === 'gamma') {
    if (Math.abs(n) > 50) throw Error(fields[key] + ' must be between −50 and 50.')
  } else if (n <= 0) throw Error(fields[key] + ' must be positive.')
  return n
}

export function prepareRChecks(rows: RRow[], ctx: RContext): RCheck[] {
  const page = pageLocator(ctx)
  if (!page) throw Error('Link a passage from this protocol before running R.')
  if (!rows.length || rows.length > 64) throw Error('Include between 1 and 64 checks.')
  return rows.map((row, i) => {
    const method = row.method
    const criterion = ctx.question.criteria.findIndex((c) => c.id === row.criterionId) + 1
    try {
      if (!criterion) throw Error('Select a criterion in the current rubric.')
      const inputs: RCheck['inputs'] = {}
      for (const k of inputNames(row)) inputs[k] = parseInput(k, row.values[k] || '')
      if (Array.isArray(inputs.timing)) {
        const k = inputs.timing.length
        if (
          (inputs.spending_time as number[]).length !== k ||
          !Number.isInteger(inputs.look) ||
          Number(inputs.look) > k
        )
          throw Error(
            'Both clocks must have the same length. Select an analysis number from 1 to ' + k + '.',
          )
      }
      if (
        method !== 'expected_events' &&
        inputs.hr &&
        Number(inputs.hr) >= Number(inputs.margin ?? 1)
      )
        throw Error('Use an alternative HR below the null HR.')
      const expected = decimal('expected', row.values.expected || '')
      const tolerance = decimal('tolerance', row.values.tolerance || '')
      const unit = methods[method][1]
      if (tolerance < 0) throw Error('Enter a nonnegative absolute tolerance.')
      if (unit !== 'Z' && expected < 0) throw Error('Expected ' + unit + ' cannot be negative.')
      if (method === 'schoenfeld_events_ceiling' && !Number.isInteger(expected))
        throw Error('Enter a whole event count for the ceiling check.')
      if (unit === 'probability' && (expected > 1 || tolerance > 1))
        throw Error('Use probability units from 0 to 1.')
      const source = [page, row.source.trim(), 'criterion ' + criterion].filter(Boolean).join(' · ')
      if (source.length > 1024) throw Error('Shorten the source locator to 1,024 characters.')
      const id = ctx.promptId + ':c' + criterion + '-' + method + '-' + (i + 1)
      return { id, method, inputs, source, expected, tolerance, unit }
    } catch (err) {
      throw Error('Check ' + (i + 1) + ' · ' + (err as Error).message)
    }
  })
}

// Send only the original inputs for a fresh backend calculation at panel preview.
export function reportChecks(report: RReport): RCheck[] {
  return report.checks.map(({ id, method, inputs, source, expected, tolerance, unit }) => ({
    id,
    method,
    inputs,
    source,
    expected,
    tolerance,
    unit,
  }))
}

export function matchesChecks(report: RReport, checks: RCheck[]) {
  if (!checks.length || !Array.isArray(report?.checks) || report.checks.length !== checks.length)
    return false
  const hash = /^[a-f0-9]{64}$/
  if (!report.r_version || !hash.test(report.input_sha256) || !hash.test(report.script_sha256))
    return false
  return (
    report.passed === report.checks.every((r) => r.passed) &&
    checks.every((c, i) => {
      const r = report.checks[i]
      const withinTolerance = Math.abs(r.difference) <= c.tolerance
      return (
        c.id === r.id &&
        c.method === r.method &&
        c.source === r.source &&
        c.expected === r.expected &&
        c.unit === r.unit &&
        c.tolerance === r.tolerance &&
        Number.isFinite(r.actual) &&
        r.actual - c.expected === r.difference &&
        r.passed === withinTolerance &&
        Object.keys(c.inputs).length === Object.keys(r.inputs).length &&
        Object.entries(c.inputs).every(
          ([key, v]) => JSON.stringify(v) === JSON.stringify(r.inputs[key]),
        )
      )
    })
  )
}

export function currentRReport(
  state: RState | undefined,
  question: Question,
  promptId: string,
  evidence: Evidence[],
  trial: Trial,
  revision?: number,
): RReport | undefined {
  if (!state?.current || !state.runs.length) return
  const run = state.runs[0]
  const ctx = { question, promptId, evidence, trial, revision }
  if (run.context !== rContext(ctx)) return
  try {
    if (matchesChecks(run.report, prepareRChecks(state.rows, ctx))) return run.report
  } catch {
    // Incomplete or stale controls are a draft, never a verified result.
  }
}

export function feedbackFor(r: RResult) {
  return [
    r.id,
    r.source,
    'R result ' + r.actual + ' ' + r.unit,
    'expected ' + r.expected + ' ± ' + r.tolerance,
    r.passed ? 'within tolerance' : 'outside tolerance',
  ].join(' · ')
}

export function rSummary(report: RReport) {
  const version =
    'R ' +
    report.r_version +
    (report.gs_design_version ? ' · gsDesign ' + report.gs_design_version : '')
  return [version, ...report.checks.map(feedbackFor)].join('\n')
}
