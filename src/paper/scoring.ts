import type { PaperItem, Verdict } from './types'

type Criterion = PaperItem['criteria'][number]
export const dimensions = ['Inputs used', 'Method', 'Calculated value'] as const
export const isAdd = (c: Criterion) => c.scoring === undefined || c.scoring === 'Add'
export const isKey = (c: Criterion) => isAdd(c) && c.importance === 'High'
export const explicit = (rows: Criterion[]) => rows.some(c => 'scoring' in c)

// Promote all of the old Add rows together when the first deduction is added.
// Removing the last deduction must retain the explicit contract on later edits.
export function editedCriteria(previous: Criterion[], rows: Criterion[]) {
  if (!explicit(previous) && !explicit(rows)) return rows
  return rows.map(c => 'scoring' in c ? c : { ...c, scoring: 'Add' as const })
}

export function rubricIssue(rows: Criterion[]) {
  if (explicit(rows) && rows.some(c => c.scoring !== 'Add' && c.scoring !== 'Deduct'))
    return 'Choose Add or Deduct for every criterion in a mixed rubric.'
  if (!rows.some(isAdd)) return 'Include at least one Add criterion to award credit.'
  if (rows.some(c => c.scoring === 'Deduct' && c.checks.length))
    return 'A Deduct criterion must have a single verdict. Remove its split first.'
  return ''
}

export function missingDimensions(q: PaperItem) {
  return q.kind === 'derivation_required' &&
    dimensions.some(d => !q.criteria.some(c => isAdd(c) && c.dimension === d))
}

export function verdictLabel(c: Criterion, verdict: Verdict) {
  const label = verdict.toUpperCase()
  if (c.scoring !== 'Deduct') return label
  return label + (verdict === 'fail' ? ' · Penalty applied' : ' · No penalty')
}

// Use the saved net score, including its floor. Never reconstruct it from rounded points.
export function scoreBreakdown({ earned, possible, penalty, score }: {
  earned?: number; possible?: number; penalty?: number; score?: number
}) {
  if (earned == null || possible == null || penalty == null || score == null) return
  return `Gross ${earned} / ${possible} · Raw penalty ${penalty} · Net ${Number((score * 100).toFixed(1))}%`
}
