import { addCriteria } from '../critic'
import { matchesDraft, sameRubric } from './draftRun'
import { guidedScore } from './StressState'
import type { Question } from '../types'
import type { Session } from './state'

export type Screen = {
  id: string
  revision: number
  snapshot: string
  models: string[]
  keys: string[]
  lockedAt: string
  by: string
  resolution?: { by: string; at: string; reason: string; status: string; receipts: string[] }
}

export function screenKey(s: Session, q: Question, protocol: string) {
  return JSON.stringify([
    protocol,
    q.id,
    q.prompt,
    q.kind,
    q.element,
    q.referenceAnswer,
    s.draft.rule,
    s.draft.exceptions,
    s.draft.evidence.map((e) => [e.sectionId, e.quote]),
    q.criteria.map((c) => [c.id, c.text, c.scoring, c.importance, c.dimension]),
    s.step === 2 && s.base ? s.revision + 1 : s.revision,
  ])
}

export function planError(q: Question, models: string[], keys: string[]) {
  if (!q.prompt.trim() || !q.referenceAnswer?.trim())
    return 'Complete the question and private answer first.'
  if (
    models.length !== 2 ||
    models.some((m) => !m.trim() || m.trim() !== m) ||
    new Set(models.map((m) => m.toLowerCase())).size !== 2
  )
    return 'Choose two distinct model IDs.'
  const add = addCriteria(q.criteria)
  if (
    keys.length < 1 ||
    keys.length > 2 ||
    new Set(keys).size !== keys.length ||
    keys.some((id) => !add.some((c) => c.id === id && c.importance === 'High' && c.text.trim()))
  )
    return 'Select one or two High Add criteria that decide the final outcome.'
  if (add.some((c) => !c.text.trim())) return 'Complete each Add criterion first.'
  return ''
}

// Results stay bound to a private lock, even if an older draft has identical public text.
export function screenResult(s: Session, q: Question, protocol: string) {
  const lock = s.screens?.[0]
  if (!lock || lock.snapshot !== screenKey(s, q, protocol) || planError(q, lock.models, lock.keys))
    return
  const keys = addCriteria(q.criteria).flatMap((c, i) =>
    lock.keys.includes(c.id) ? ['P-001/C-' + String(i + 1).padStart(3, '0')] : [],
  )
  const runs = [...(s.draftRuns || [])].reverse()
  const entries = lock.models.map((model) => {
    const run = runs.find(
      (r) =>
        r.screenId === lock.id &&
        matchesDraft(r, q, protocol) &&
        r.receipt.model === model &&
        r.receipt.requestedModel === model &&
        r.receipt.status === 'completed' &&
        r.receipt.operation === 'answer',
    )
    const grade =
      run &&
      [...run.grades]
        .reverse()
        .find(
          (g) =>
            sameRubric(g, q) && g.receipt.status === 'completed' && g.receipt.operation === 'judge',
        )
    const score = grade?.score
    const complete = !!(
      score &&
      guidedScore(score) &&
      score.score !== null &&
      score.conclusion &&
      score.conclusion.total === keys.length &&
      keys.every((id) => grade.marks.some((m) => m.id === id))
    )
    return { model, run, grade, score, complete }
  })
  const receipts = entries.flatMap((e) =>
    [e.run?.receipt.id, e.grade?.receipt.id].filter((v): v is string => !!v),
  )
  const totals = new Set(entries.flatMap(({ score }) => score ? [score.possible] : []))
  if (totals.size > 1 || entries.some(({ score }) => score &&
    (!guidedScore(score) || !Number.isFinite(score.possible) || score.possible <= 0)))
    return { lock, entries, keys, next: undefined, status: 'incompatible' as const, receipts, resolved: false }
  const next = entries.find((e) => !e.complete)
  const solved = entries.filter((e) => e.score?.conclusion?.status === 'pass').length
  const status: keyof typeof advice = next
    ? 'pending'
    : entries.some((e) => e.grade?.marks.some((m) => m.verdict === 'unclear'))
      ? 'check_judging'
      : solved === 2
        ? entries.every((e) => (e.score?.score ?? 0) >= 0.9)
          ? 'revise'
          : 'check_partial'
        : solved === 0
          ? 'verify_misses'
          : 'compare'
  const r = lock.resolution
  const resolved =
    !!r?.reason.trim() &&
    r.status === status &&
    JSON.stringify(r.receipts) === JSON.stringify(receipts)
  return { lock, entries, keys, next, status, receipts, resolved }
}

export const advice = {
  incompatible: 'These saved grades cannot be compared. Start a new screen with scoring v1.',
  pending: 'Awaiting both graded answers',
  check_judging: 'Resolve unclear marks before interpreting difficulty.',
  revise:
    'Both models solved the key decisions and scored at least 90%. Revise the question or explain why it should stay.',
  check_partial:
    'Both solved the key decisions. Check whether lost points only reflect presentation.',
  verify_misses:
    'Both missed a key decision. Check source coverage, ambiguity and judging before calling it difficult.',
  compare: 'The models split on key decisions. Verify that the difference reflects reasoning.',
}
