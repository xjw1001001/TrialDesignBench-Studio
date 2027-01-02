import { addCriteria } from '../critic'
import { matchesDraft, sameRubric } from './draftRun'
import { scoringVersion } from '../scoringVersion'
import { guidedCriteria, guidedPolicy, markId, matchesScore, uncertain, validCriteria } from './diagnostics'
import { conclusionFor } from './StressState'
import type { Question } from '../types'
import type { Session } from './state'

export type Screen = {
  scoringVersion?: '2'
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
  if (!validCriteria(q)) return 'Complete each rubric row before screening.'
  return ''
}

// Results stay bound to a private lock, even if an older draft has identical public text.
export function screenResult(s: Session, q: Question, protocol: string) {
  const lock = s.screens?.[0]
  if (!lock || lock.snapshot !== screenKey(s, q, protocol) || planError(q, lock.models, lock.keys))
    return
  const keys = guidedCriteria(q).flatMap((c, i) =>
    lock.keys.includes(c.id) ? [markId(i)] : [],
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
            g.receipt.status === 'completed' && g.receipt.operation === 'judge',
        )
    const score = grade?.score
    const incompatible = !!grade && (!sameRubric(grade, q) ||
      (!!score && (score.version !== scoringVersion() || !matchesScore(score, q, grade.marks))))
    const complete = !!(
      score &&
      !incompatible &&
      score.score !== null &&
      score.conclusion &&
      score.conclusion.total === keys.length &&
      keys.every((id) => grade.marks.some((m) => m.id === id))
    )
    if (complete && score.version === '2') {
      const expected = conclusionFor(q, grade.marks, keys)
      const actual = score.conclusion!
      if (actual.status !== expected.status || actual.passed !== expected.passed ||
          JSON.stringify(actual.failed) !== JSON.stringify(expected.failed) ||
          JSON.stringify(actual.unclear) !== JSON.stringify(expected.unclear))
        return { model, run, grade, score, complete: false, incompatible: true }
    }
    return { model, run, grade, score, complete, incompatible: incompatible || (!!score && !complete) }
  })
  const receipts = entries.flatMap((e) =>
    [e.run?.receipt.id, e.grade?.receipt.id].filter((v): v is string => !!v),
  )
  const totals = new Set(entries.flatMap(({ score }) => score ? [score.possible] : []))
  const policies = new Set(entries.flatMap(({ score }) => score ? [guidedPolicy(score)] : []))
  if ((lock.scoringVersion === undefined ? '1' : lock.scoringVersion) !== scoringVersion() ||
    policies.size > 1 || totals.size > 1 || entries.some(({ incompatible, score }) =>
      incompatible || (score && (!Number.isFinite(score.possible) || score.possible <= 0))))
    return { lock, entries, keys, next: undefined, status: 'incompatible' as const, receipts, resolved: false }
  const next = entries.find((e) => !e.complete)
  const solved = entries.filter((e) => e.score?.conclusion?.status === 'pass').length
  const status: keyof typeof advice = next
    ? 'pending'
    : entries.some((e) => e.grade?.marks.some(uncertain))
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
  incompatible: 'The saved grades or screening plan do not match this scoring policy. Start a new screen to retest.',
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
