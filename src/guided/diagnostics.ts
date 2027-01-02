import type { Mark } from '../aiRuns'
import { isV2Scores, type ScoresV2, type Verdict } from '../calibration'
import { addCriteria, blindGrade } from '../critic'
import { scoringVersion } from '../scoringVersion'
import type { Question } from '../types'
import type { StressScore } from './StressState'

export type GuidedMark = Omit<Mark, 'verdict'> & { verdict: Verdict }
type Criteria = Pick<Question, 'criteria'>
type Version = ReturnType<typeof scoringVersion>

// Missing markers only have meaning on the original Guided Add-only records.
export function guidedCriteria(q: Criteria, version: Version = scoringVersion()) {
  return version === '2' ? q.criteria : addCriteria(q.criteria)
}

export const markId = (index: number) => 'P-001/C-' + String(index + 1).padStart(3, '0')

export function guidedJudge(q: Question, answer: string) {
  if (scoringVersion() === '1') return blindGrade(q, answer)
  return {
    questions: [{
      id: 'P-001', prompt: q.prompt, answer, code: '',
      criteria: q.criteria.map(({ text, dimension, scoring }, i) => ({
        id: markId(i), text, dimension, scoring,
      })),
    }],
  }
}

export function validCriteria(q: Criteria) {
  const rows = guidedCriteria(q)
  return rows.length <= 80 && rows.some(c => c.scoring === 'Add') &&
    new Set(rows.map(c => c.id)).size === rows.length &&
    rows.every(c => c.id && c.text.trim() && ['Add', 'Deduct'].includes(c.scoring))
}

export const uncertain = (m: GuidedMark) => m.verdict === 'unclear' || m.verdict === 'error'

export function guidedPolicy(score?: StressScore) {
  if (!score) return
  if (score.version === '1') {
    if (!['schemaVersion', 'packageVersion', 'revision', 'weights', 'rubricPenalty', 'penalty', 'counts']
      .some((key) => key in score))
      return '1'
    return
  }
  if (score.version !== '2' || !isV2Scores({
    ...score, mean: score.score, questions: [{ ...score, id: 'P-001' }],
  } as ScoresV2)) return
  const { High, Medium, Low } = score.weights!
  return JSON.stringify(['2', score.schemaVersion, score.packageVersion, score.revision, High, Medium, Low])
}

export function guidedScore(score?: StressScore) {
  return !!guidedPolicy(score)
}

// Check the saved point totals against the exact ordered marks and captured weights.
// Reading a diagnostic never calls the installed scorer or rewrites the score.
export function matchesScore(score: StressScore, q: Criteria, marks: GuidedMark[]) {
  if (!guidedScore(score)) return false
  if (score.version === '1') return true
  if (q.criteria.length !== marks.length || new Set(q.criteria.map(c => c.id)).size !== marks.length)
    return false
  let possible = 0, earned = 0, penalty = 0
  const counts = { pass: 0, fail: 0, unclear: 0, error: 0 }
  for (const [i, c] of q.criteria.entries()) {
    const m = marks[i]
    if (m?.id !== markId(i) || !Object.hasOwn(counts, m.verdict)) return false
    counts[m.verdict]++
    const weight = score.weights![c.importance]
    if (!weight || !c.id) return false
    if (c.scoring === 'Add') {
      possible += weight
      if (m.verdict === 'pass') earned += weight
    } else if (c.scoring === 'Deduct') {
      if (m.verdict === 'fail') penalty += weight
    } else return false
  }
  const close = (a: number, b: number) => Math.abs(a - b) <= 1e-12 * Math.max(a, b)
  return close(score.possible, possible) && close(score.earned, earned) && close(score.penalty!, penalty) &&
    Object.entries(counts).every(([key, n]) => score.counts![key as Verdict] === n)
}

export function netPoints(score: StressScore) {
  return score.version === '2' && score.penalty !== undefined
    ? Math.max(0, score.earned - score.penalty)
    : score.earned
}

export async function scoreGuided(
  q: Question,
  marks: GuidedMark[],
  keys?: string[],
  conclusion?: StressScore['conclusion'],
): Promise<StressScore> {
  // Studio IDs stay on the local server. Only opaque positional IDs reach the judge.
  const studioId = (id: string) => q.criteria[marks.findIndex(m => m.id === id)].id
  const verdicts = Object.fromEntries(q.criteria.map((c, i) => [c.id, marks[i].verdict]))
  const response = await fetch('/api/score-guided', {
    method: 'POST',
    headers: {
      'X-Studio-Client': 'local',
      'Content-Type': 'application/json',
      'X-Studio-Scoring-Version': '2',
    },
    body: JSON.stringify({ question: q, verdicts, ...(keys && { keyIds: keys.map(studioId) }) }),
  })
  const result = await response.json().catch(() => null)
  const returned = result?.conclusion
  if (!response.ok)
    throw Error(typeof result?.detail === 'string' ? result.detail : 'Check the local v2 scorer.')
  if (!isV2Scores(result) || result.questions.length !== 1 || result.questions[0].id !== 'P-001')
    throw Error('Guided scoring requires one verified v2 result.')
  if (conclusion && (
    returned?.status !== conclusion.status || returned.total !== conclusion.total ||
    returned.passed !== conclusion.passed ||
    JSON.stringify(returned.failed) !== JSON.stringify(conclusion.failed.map(studioId)) ||
    JSON.stringify(returned.unclear) !== JSON.stringify(conclusion.unclear.map(studioId))
  )) throw Error('The key conclusions do not match these marks.')
  const { version, schemaVersion, packageVersion, revision, weights, dimensions, rubricPenalty } = result
  const { score, earned, possible, penalty, counts } = result.questions[0]
  const saved = {
    version, schemaVersion, packageVersion, revision, weights, dimensions, rubricPenalty,
    score, earned, possible, penalty, counts, ...(conclusion && { conclusion }),
  }
  if (!matchesScore(saved, q, marks)) throw Error('The score does not match these marks.')
  return saved
}
