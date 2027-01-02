import type { Receipt } from '../ai'
import type { ScoresV2 } from '../calibration'
import type { Challenge } from '../critic'
import { scoringVersion } from '../scoringVersion'
import type { Question } from '../types'
import {
  guidedCriteria, guidedPolicy, guidedScore, markId, matchesScore, netPoints, scoreGuided,
  uncertain, validCriteria, type GuidedMark as Mark,
} from './diagnostics'

export type StressScore = Partial<Omit<ScoresV2, 'version' | 'questions' | 'mean'> &
  Pick<ScoresV2['questions'][number], 'penalty' | 'counts'>> & {
  conclusion?: {
    status: 'pass' | 'fail' | 'unclear'
    passed: number
    total: number
    failed: string[]
    unclear: string[]
  }
  version: string
  earned: number
  possible: number
  score: number | null
}
type StressResult = {
  index: number
  marks: Mark[]
  receipt?: Receipt
  score?: StressScore
  by: string
  at: string
}
type Item = Pick<Question, 'id' | 'prompt' | 'kind' | 'criteria' | 'element'>
type StressRound = {
  scoringVersion?: '2'
  protocol: string
  revision: number
  item: Item
  results: StressResult[]
}
export type StressState = {
  cases: Challenge[]
  locked?: { at: string; by: string }
  rounds: StressRound[]
  retired?: Record<number, { at: string; by: string; reason: string }>
}

export const letter = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1))
const now = () => new Date().toISOString()
export function caseIssue(cases: Challenge[]) {
  if (!cases.length) return 'Add a synthetic answer to get started.'
  if (cases.some((c) => !c.answer.trim() || c.answer.length > 16000))
    return 'Enter each answer in 1–16,000 characters.'
  if (cases.some((c) => !['accept', 'reject'].includes(c.expected)))
    return 'Set an expectation for each answer.'
  if (
    new Set(cases.map((c) => c.answer.normalize('NFKC').trim().replace(/\s+/g, ' '))).size !==
    cases.length
  )
    return 'Change or remove the duplicate answer.'
  return ''
}

export function lockStress(cases: Challenge[], user: string): StressState {
  const problem = caseIssue(cases)
  if (problem) throw Error(problem)
  return { cases: structuredClone(cases), locked: { at: now(), by: user }, rounds: [] }
}

// A bad test is retired in place. Its original hypothesis and every rating remain inspectable.
export function retireStress(
  state: StressState,
  index: number,
  user: string,
  reason: string,
): StressState {
  if (!state.locked || !state.rounds.length || !state.cases[index] || state.retired?.[index])
    throw Error('Select an active case in a rated test set.')
  if (!reason.trim() || !user.trim()) throw Error('Explain why this case is invalid.')
  if (!state.cases.some((_, i) => i !== index && !state.retired?.[i]))
    throw Error('Keep at least one active test for the retest.')
  return {
    ...state,
    retired: { ...state.retired, [index]: { at: now(), by: user, reason: reason.trim() } },
  }
}

// Live drafts can change without a revision bump. Compare only the exact item and protocol
// tested, including stable criterion identity and order even after a storage round trip.
function key(q: Item) {
  return JSON.stringify([
    q.id,
    q.prompt,
    q.kind,
    q.element,
    q.criteria.map((c) => [c.id, c.text, c.importance, c.dimension, c.scoring]),
  ])
}
export function stressRound(
  state: StressState | undefined,
  q: Question,
  protocol = '',
  revision = 1,
) {
  if (!state?.locked) return
  const itemKey = key(q)
  return state.rounds.find(
    (r) => (r.scoringVersion === undefined ? '1' : r.scoringVersion) === scoringVersion() &&
      r.protocol === protocol && r.revision === revision && key(r.item) === itemKey,
  )
}
export function latest(round: StressRound | undefined, index: number) {
  return round?.results.find((x) => x.index === index)
}

function checkedMarks(q: Question, marks: Mark[]) {
  const expected = guidedCriteria(q)
  const v2 = scoringVersion() === '2'
  if (
    !validCriteria(q) ||
    marks.length !== expected.length ||
    expected.some(
      (_, i) => marks[i]?.id !== markId(i) || !(
        ['pass', 'fail', 'unclear'].includes(marks[i].verdict) || (v2 && marks[i].verdict === 'error')
      ),
    )
  )
    throw Error(v2 ? 'Rate every Add and Deduct row exactly once. Include an Add row.'
      : 'Rate each Add criterion in this version exactly once.')
  return marks
}

// Keys remain private to Studio. Neither the solver nor the judge receives them.
export function conclusionFor(
  q: Question,
  marks: Mark[],
  keys: string[],
): NonNullable<StressScore['conclusion']> {
  const rows = guidedCriteria(q)
  const valid = checkedMarks(q, marks)
  if (
    keys.length < 1 ||
    keys.length > 2 ||
    new Set(keys).size !== keys.length ||
    keys.some((key) => {
      const row = rows[valid.findIndex((m) => m.id === key)]
      return row?.scoring !== 'Add' || row.importance !== 'High'
    })
  )
    throw Error('Choose one or two High Add outcomes from this rubric.')
  const failed = keys.filter((key) => valid.some((m) => m.id === key && m.verdict === 'fail'))
  const unclear = keys.filter((key) => valid.some((m) => m.id === key && uncertain(m)))
  return {
    status: failed.length ? 'fail' : unclear.length ? 'unclear' : 'pass',
    failed,
    unclear,
    total: keys.length,
    passed: keys.length - failed.length - unclear.length,
  }
}

export async function scoreMarks(
  q: Question,
  marks: Mark[],
  keyIds?: string[],
): Promise<StressScore> {
  const add = guidedCriteria(q)
  const valid = checkedMarks(q, marks)
  if (scoringVersion() === '2')
    return scoreGuided(q, valid, keyIds, keyIds && conclusionFor(q, marks, keyIds))
  const criteria = valid.map(({ id, verdict }, i) => ({
    id,
    question: 'P-001',
    importance: add[i].importance,
    dimension: add[i].dimension,
    verdict,
  }))
  const response = await fetch('/api/score', {
    method: 'POST',
    headers: {
      'X-Studio-Client': 'local',
      'Content-Type': 'application/json',
      'X-Studio-Scoring-Version': '1',
    },
    body: JSON.stringify({ criteria }),
  })
  const result = await response.json().catch(() => null)
  const row = result?.questions?.[0]
  if (response.status === 409 ||
      (response.ok && (result?.version !== '1' || !guidedScore(result) ||
        row?.penalty !== undefined || row?.counts !== undefined)))
    throw Error('Guided diagnostics require scoring v1. Retry with TrialDesignBench 1.7.3.')
  if (
    !response.ok ||
    result?.questions?.length !== 1 ||
    row?.id !== 'P-001' ||
    !Number.isFinite(row.earned) ||
    !Number.isFinite(row.possible) ||
    row.possible <= 0 ||
    row.earned < 0 ||
    row.earned > row.possible ||
    row.score !== row.earned / row.possible
  )
    throw Error(
      typeof result?.detail === 'string'
        ? result.detail
        : 'Local scoring failed. Check the Studio server and retry.',
    )
  return {
    version: result.version,
    earned: row.earned,
    possible: row.possible,
    score: row.score,
    ...(keyIds && { conclusion: conclusionFor(q, marks, keyIds) }),
  }
}

export function recordStress(
  state: StressState,
  q: Question,
  result: Omit<StressResult, 'at'>,
  protocol = '',
  revision = 1,
): StressState {
  if (!state.locked || !state.cases[result.index]) throw Error('Lock test cases before grading.')
  if (state.retired?.[result.index]) throw Error('Retired tests keep their original ratings.')
  if (result.score &&
      (result.score.version !== scoringVersion() || !matchesScore(result.score, q, result.marks)))
    throw Error('These marks require scoring v' + scoringVersion() + ' with the original rubric.')
  checkedMarks(q, result.marks)
  if (
    result.receipt &&
    (result.receipt.status !== 'completed' || result.receipt.operation !== 'judge')
  )
    throw Error('Expected a completed judge request.')
  const round = stressRound(state, q, protocol, revision)
  const { id, prompt, kind, element, criteria } = q
  const item = round?.item || structuredClone({ id, prompt, kind, element, criteria })
  const entry = { ...structuredClone(result), at: now() }
  const results = [entry, ...(round?.results ?? [])]
  const next: StressRound = {
    protocol, revision, item, results,
    ...(scoringVersion() === '2' && { scoringVersion: '2' }),
  }
  return {
    ...state,
    rounds: round ? state.rounds.map((r) => (r === round ? next : r)) : [...state.rounds, next],
  }
}

export function outcome(c: Challenge, r?: StressResult) {
  if (!r?.score || r.score.version !== scoringVersion() || !guidedScore(r.score)) return 'pending'
  if (r.marks.some(uncertain)) return 'unclear'
  return (r.score.score === 1) === (c.expected === 'accept') ? 'match' : 'mismatch'
}

export function mixedStress(state?: StressState, round?: StressRound) {
  if (!state || !round) return false
  const policies = new Set<string>()
  for (const [i] of state.cases.entries()) {
    if (state.retired?.[i]) continue
    const r = latest(round, i)
    if (!r?.score) continue
    const policy = guidedPolicy(r.score)
    if (!policy) continue
    if (r.score.version !== (round.scoringVersion ?? '1') ||
        !matchesScore(r.score, round.item, r.marks)) return true
    policies.add(JSON.stringify([policy, r.score.possible]))
  }
  return policies.size > 1
}

export function stressStatus(
  state: StressState | undefined,
  q: Question,
  protocol?: string,
  revision?: number,
) {
  const round = stressRound(state, q, protocol, revision)
  const blocked = mixedStress(state, round)
  const statuses =
    state?.cases.flatMap((c, i) =>
      state.retired?.[i] ? [] : [blocked ? 'pending' : outcome(c, latest(round, i))]) ?? []
  const count = statuses.length
  const scored = statuses.filter((x) => x !== 'pending').length
  const mismatches = statuses.filter((x) => x === 'mismatch').length
  const unclear = statuses.filter((x) => x === 'unclear').length
  const stale = !!state?.rounds.length && !round
  return {
    count,
    scored,
    mismatches,
    unclear,
    stale,
    complete: !!count && count === scored && !unclear,
  }
}

export function stressSummary(
  state: StressState | undefined,
  q: Question,
  protocol?: string,
  revision?: number,
) {
  if (!state?.cases.length) return ''
  const { count, scored, mismatches, unclear, stale } = stressStatus(state, q, protocol, revision)
  const round = stressRound(state, q, protocol, revision)
  if (mixedStress(state, round)) return 'Incompatible score versions or weights. Review each rating separately.'
  const items = state.cases.flatMap((c, i) => {
    const retired = state.retired?.[i]
    if (retired) return [letter(i) + ' retired by ' + retired.by + ' · ' + retired.reason]
    const r = latest(round, i)
    if (!r?.score || !guidedScore(r.score)) return []
    const expected = c.expected === 'accept' ? 'full credit' : 'loss'
    const points = `${netPoints(r.score)}/${r.score.possible}`
    const source = r.receipt?.model || 'manual'
    return [
      `${letter(i)} ${c.kind} · ${points} (expected ${expected}, ${outcome(c, r)}, ${source})`,
    ]
  })
  const label = mismatches === 1 ? 'mismatch' : 'mismatches'
  return [
    `Rubric stress test v${revision ?? 1} · ${scored}/${count} synthetic answers scored · ${mismatches} ${label} · ${unclear} unclear` +
      (stale ? ' · retest required' : ''),
    ...items,
  ].join('\n')
}
