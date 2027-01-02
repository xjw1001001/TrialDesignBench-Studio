import type { Decision, Trial } from './types'
import type { makeIntake } from './domain'
export type Intake = ReturnType<typeof makeIntake>
export type Compiled = {
  taskId: string
  instruction: string
  instructionHash: string
  rubricHash: string
  criteria: BuiltCriterion[]
}
export type BuiltCriterion = {
  id: string
  question: string
  dimension: string
  importance: string
  text: string
  scoring?: 'Add' | 'Deduct'
}
type QuestionScore = { id: string; score: number; earned: number; possible: number }
type LegacyScores = {
  mean: number
  version: string
  questions: QuestionScore[]
  dimensions: Record<string, number>
}
export type Verdict = 'pass' | 'fail' | 'unclear' | 'error'
export type ScoresV2 = Omit<LegacyScores, 'version' | 'questions'> & {
  version: '2'
  schemaVersion: '2'
  packageVersion: '1.8.0'
  revision: string
  weights: Record<'High' | 'Medium' | 'Low', number>
  rubricPenalty: number
  questions: (QuestionScore & { penalty: number; counts: Record<Verdict, number> })[]
}
export type Scores = LegacyScores | ScoresV2

const unit = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1
const close = (a: number, b: number) => Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b))
export function isV2Scores(scores: Scores): scores is ScoresV2 {
  const s = scores as ScoresV2
  if (
    s?.version !== '2' || s.schemaVersion !== '2' || s.packageVersion !== '1.8.0' ||
    s.revision !== '1e44f0a024c29d842b143dec7ae5442df983d52f' ||
    !s.weights || Object.keys(s.weights).length !== 3 ||
    ![s.weights.High, s.weights.Medium, s.weights.Low].every(w => Number.isFinite(w) && w > 0 && w <= Number.MAX_VALUE / 501) ||
    !unit(s.mean) || !unit(s.rubricPenalty) || !Array.isArray(s.questions) || !s.questions.length ||
    !s.dimensions || Array.isArray(s.dimensions) || !Object.keys(s.dimensions).length ||
    !Object.values(s.dimensions).every(unit)
  ) return false
  let total = 0, loss = 0
  const ids = new Set<string>()
  for (const q of s.questions) {
    if (
      !q || typeof q.id !== 'string' || !q.id || ids.has(q.id) ||
      !Number.isFinite(q.earned) || !Number.isFinite(q.possible) || !Number.isFinite(q.penalty) ||
      q.possible <= 0 || q.earned < 0 || q.earned > q.possible || q.penalty < 0 ||
      !unit(q.score) || !close(q.score, Math.max(0, q.earned - q.penalty) / q.possible) ||
      !q.counts || Object.keys(q.counts).length !== 4 ||
      ![q.counts.pass, q.counts.fail, q.counts.unclear, q.counts.error].every(n => Number.isSafeInteger(n) && n >= 0) ||
      !Object.values(q.counts).some(n => n > 0)
    ) return false
    ids.add(q.id)
    total += q.score
    loss += q.earned / q.possible - q.score
  }
  return close(s.mean, total / ids.size) && close(s.rubricPenalty, loss / ids.size)
}

export type Judgments = Record<string, Verdict>
export type Mapping = ReturnType<typeof crosswalk>
export type Report = {
  id: string
  projectId: string
  trialId: string
  reviewer: string
  time: string
  mode: 'manual' | 'simulation' | 'ai'
  gradeId?: string
  attemptId?: string
  taskId: string
  instructionHash: string
  rubricHash: string
  links: Mapping
  scores: Scores
  verdicts: Judgments
  answers: Record<string, string>
}

export async function requestLocal<T>(route: string, body: object, version?: '1' | '2'): Promise<T> {
  const response = await fetch('/api/' + route, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(version && { 'X-Studio-Scoring-Version': version }),
    },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw Error(
      response.status === 404
        ? 'This server predates offline builds. Restart Studio.'
        : error.detail || 'The local check failed.',
    )
  }
  return response.json()
}

export async function buildDocument(t: Trial) {
  if (!t.sourceUrl) return t.sections.map((s) => '## ' + s.title + '\n\n' + s.text).join('\n\n')
  const response = await fetch('/api/pages/' + encodeURIComponent(t.id))
  if (!response.ok) throw Error('Could not read the document. Check the local source files.')
  const { pages } = (await response.json()) as { pages: string[] }
  if (!pages?.some((text) => text.trim()))
    throw Error(
      'Original text missing. Supply a full source before building. Study notes alone may omit relevant details.',
    )
  return pages.map((s, i) => '## PDF page ' + (i + 1) + '\n\n' + s).join('\n\n')
}

// A v1 compiler omits polarity on every row. Never default individual rows of a
// v2 response, even when its other rows all happen to be Add.
export function isV2Compiled(task: Compiled) {
  const explicit = task.criteria.some(c => 'scoring' in c)
  if (explicit && task.criteria.some(c => c.scoring !== 'Add' && c.scoring !== 'Deduct'))
    throw Error('Missing or unknown scoring rule in the compiled rubric. Build again.')
  const ids = new Set(task.criteria.map(c => c.id))
  if (!ids.size || ids.has('') || ids.size !== task.criteria.length)
    throw Error('The compiled rubric needs distinct criterion IDs. Build again.')
  const group = (c: BuiltCriterion) => JSON.stringify([c.question, c.dimension || 'extraction'])
  const credit = new Set(task.criteria.filter(c => c.scoring !== 'Deduct').map(group))
  if (task.criteria.some(c => !credit.has(group(c))))
    throw Error('Every scored dimension needs at least one Add criterion.')
  return explicit
}

// Join each TDB identifier to a stable Studio ID using the exact exported order.
// A changed ordering, dimension or criterion text must fail before scoring.
export function crosswalk(ds: Decision[], intake: Intake, task: Compiled) {
  isV2Compiled(task)
  const rows = ds.flatMap((d) => d.questions.map((q) => ({ d, q })))
  if (rows.length !== intake.comparison.prompts.length ||
      new Set(intake.comparison.prompts.map(p => p.id)).size !== rows.length ||
      rows.reduce((n, { q }) => n + q.criteria.length, 0) !== task.criteria.length)
    throw Error('The selected decisions changed. Build again.')
  let offset = 0
  return rows.map(({ d, q }, i) => {
    const p = intake.comparison.prompts[i]
    if (p.question !== q.prompt.trim()) throw Error('The prompt order changed. Build again.')
    const ordered = p.rubrics.flatMap((r) =>
      q.criteria.filter((c) => !r.dimension || c.dimension === r.dimension),
    )
    const submitted = p.rubrics.flatMap(r => r.criteria.map(c => ({ ...c, dimension: r.dimension })))
    const items = task.criteria.slice(offset, offset + q.criteria.length)
    offset += items.length
    if (
      !items.length || submitted.length !== items.length || ordered.length !== items.length ||
      new Set(ordered.map(c => c.id)).size !== items.length ||
      items.some(
        (c, j) =>
          c.question !== p.id ||
          c.text !== ordered[j].text.trim() || c.text !== submitted[j].criterion ||
          c.dimension !== ordered[j].dimension || c.dimension !== submitted[j].dimension ||
          c.importance !== ordered[j].importance || c.importance !== submitted[j].importance ||
          (c.scoring ?? 'Add') !== ordered[j].scoring || ordered[j].scoring !== submitted[j].scoring,
      )
    )
      throw Error('The compiled rubric differs from ' + p.id + '. Review the decision and rebuild.')
    return {
      question: p.id,
      prompt: p.question,
      decisionId: d.id,
      decision: d.title,
      revision: d.revision,
      evidence: d.evidence,
      questionId: q.id,
      criteria: items.map((c, j) => ({ ...c, criterionId: ordered[j].id })),
    }
  })
}

function checkVerdicts(task: Compiled, verdicts: Judgments) {
  if (Object.keys(verdicts).length !== task.criteria.length ||
      task.criteria.some(c => !Object.hasOwn(verdicts, c.id) ||
        !['pass', 'fail', 'unclear', 'error'].includes(verdicts[c.id])))
    throw Error('Select a verdict for every criterion. Check for stale or extra verdicts.')
}

export function scoreInput(task: Compiled, verdicts: Judgments) {
  if (isV2Compiled(task)) throw Error('Use the private compiled rubric to score v2.')
  checkVerdicts(task, verdicts)
  return { criteria: task.criteria.map(({ id, question, dimension, importance }) =>
    ({ id, question, dimension, importance, verdict: verdicts[id] })) }
}

export async function scoreCompiled(task: Compiled, verdicts: Judgments) {
  const v2 = isV2Compiled(task)
  const { taskId, instructionHash, rubricHash } = task
  if (v2) checkVerdicts(task, verdicts)
  // The server owns the compiled v2 rubric. Send only its identity and verdicts.
  const scores = v2
    ? await requestLocal<Scores>('score-compiled', { taskId, instructionHash, rubricHash, verdicts }, '2')
    : await requestLocal<Scores>('score', scoreInput(task, verdicts), '1')
  const questions = [...new Set(task.criteria.map(c => c.question))]
  if ((v2 ? !isV2Scores(scores) : scores.version !== '1') ||
      scores.questions.length !== questions.length ||
      scores.questions.some((row, i) => row.id !== questions[i]))
    throw Error('The score does not match this build. Rebuild with the active scoring version.')
  return scores
}
export function decisionScores(report: Report) {
  const groups = new Map<string, { title: string; revision: number; scores: number[] }>()
  for (const q of report.links) {
    const score = report.scores.questions.find((s) => s.id === q.question)
    if (!score) continue
    const group = groups.get(q.decisionId) ?? {
      title: q.decision,
      revision: q.revision,
      scores: [] as number[],
    }
    group.scores.push(score.score)
    groups.set(q.decisionId, group)
  }
  return [...groups.values()].map((s) => ({
    ...s,
    mean: s.scores.reduce((a, b) => a + b, 0) / s.scores.length,
  }))
}
