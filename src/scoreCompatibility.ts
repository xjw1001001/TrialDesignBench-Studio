import type { Attempt, Grade } from './aiRuns'
import { isV2Scores, type Judgments, type Mapping, type Report, type Scores, type Verdict } from './calibration'
import type { Studio } from './types'

// Labels and evidence can change without changing the grading contract. Both
// the ordered compiler IDs and their Studio targets must still match.
function blueprint(links: Mapping) {
  return links.map((q) => [
    q.question, q.questionId, q.decisionId, q.prompt,
    q.criteria.map((c) => [
      c.id, c.criterionId, c.question, c.dimension, c.importance, c.text, c.scoring ?? 'Add',
    ]),
  ])
}

const votes: Verdict[] = ['pass', 'fail', 'unclear', 'error']
const sameWeight = (a: number, b: number) =>
  Number.isFinite(b) && Math.abs(a - b) <= 1e-12 * Math.max(a, b)

const digest = /^[a-f0-9]{64}$/
const criterionId = /^[A-Za-z0-9][A-Za-z0-9._:-]*(?:\/[A-Za-z0-9][A-Za-z0-9._:-]*)*$/
type ReviewedQuestion = Pick<Mapping[number], 'question' | 'criteria'>
type Points = { earned: number; possible: number; penalty: number }
const empty = (): Points => ({ earned: 0, possible: 0, penalty: 0 })

// Only legacy Add cards can omit polarity. A partially tagged rubric is ambiguous.
function validPolarities(links: ReviewedQuestion[], v2: boolean) {
  const explicit = links.some(q => q.criteria.some(c => 'scoring' in c))
  return !explicit || links.every(q => q.criteria.every(c =>
    c.scoring === 'Add' || (v2 && c.scoring === 'Deduct')))
}

// Verify the saved breakdown using its own weights. The caller separately verifies
// provenance and joins the marks to their frozen source questions.
export function v2Policy(scores: Scores, links: ReviewedQuestion[], verdicts: Judgments) {
  if (!isV2Scores(scores) || !validPolarities(links, true) || links.length !== scores.questions.length)
    return
  const ids = new Set<string>()
  const dimensions = new Map<string, { net: number; possible: number }>()
  for (const [i, link] of links.entries()) {
    const row = scores.questions[i]
    if (!/^P-(?!000)\d{3}$/.test(row.id) || link.question !== row.id || !link.criteria.length ||
        link.criteria.some(c => !c.criterionId) ||
        new Set(link.criteria.map(c => c.criterionId)).size !== link.criteria.length) return
    const counts = { pass: 0, fail: 0, unclear: 0, error: 0 }
    const question = empty()
    const groups = new Map<string, Points>()
    for (const c of link.criteria) {
      const vote = verdicts[c.id]
      const level = c.importance
      const dimension = c.dimension === '' ? 'extraction' : c.dimension
      if (
        !c.id || c.id.length > 256 || !criterionId.test(c.id) || ids.has(c.id) || ids.size >= 500 ||
        c.question !== link.question || !votes.includes(vote) ||
        (level !== 'High' && level !== 'Medium' && level !== 'Low') ||
        !['extraction', 'Inputs used', 'Method', 'Calculated value'].includes(dimension)
      ) return
      ids.add(c.id)
      counts[vote]++
      const weight = scores.weights[level]
      const group = groups.get(dimension) ?? empty()
      for (const points of [question, group]) {
        if (c.scoring === 'Deduct') {
          if (vote === 'fail') points.penalty += weight
        } else {
          points.possible += weight
          if (vote === 'pass') points.earned += weight
        }
      }
      groups.set(dimension, group)
    }
    if (
      (groups.has('extraction') && groups.size !== 1) ||
      !sameWeight(row.possible, question.possible) || !sameWeight(row.earned, question.earned) ||
      !sameWeight(row.penalty, question.penalty) || votes.some((v) => row.counts[v] !== counts[v])
    ) return
    // Floor each dimension within its own question. Excess penalties cannot
    // cancel credit earned on other questions with the same dimension.
    for (const [name, points] of groups) {
      if (!points.possible) return
      const pooled = dimensions.get(name) ?? { net: 0, possible: 0 }
      pooled.net += Math.max(0, points.earned - points.penalty)
      pooled.possible += points.possible
      dimensions.set(name, pooled)
    }
  }
  if (ids.size !== Object.keys(verdicts).length || dimensions.size !== Object.keys(scores.dimensions).length)
    return
  for (const [name, pooled] of dimensions) {
    if (!sameWeight(scores.dimensions[name], pooled.net / pooled.possible)) return
  }
  return JSON.stringify([
    scores.version, scores.schemaVersion, scores.packageVersion, scores.revision,
    scores.weights.High, scores.weights.Medium, scores.weights.Low,
  ])
}

// Historical v1 scorecards have no explicit weight table. Keep their saved
// denominators in the comparison key. Never fill in provenance or rescore them.
export function scorePolicy(report: Report): string | undefined {
  const { scores, links, verdicts } = report
  const v2 = scores?.version === '2'
  if (v2) {
    if (!digest.test(report.instructionHash) || !digest.test(report.rubricHash)) return
  } else if (
    scores?.version !== '1' || !validPolarities(links, false) ||
    ['schemaVersion', 'packageVersion', 'revision', 'weights', 'rubricPenalty'].some((k) => k in scores)
  ) return
  const context = [report.taskId, report.instructionHash, report.rubricHash]
  if (
    !links.length || links.length !== scores.questions?.length ||
    context.some((field) => typeof field !== 'string' || !field.trim()) ||
    !Number.isFinite(scores.mean) || scores.mean < 0 || scores.mean > 1
  ) return
  const ids = new Set<string>()
  const questions = new Set<string>()
  const targets = new Set<string>()
  for (const [i, link] of links.entries()) {
    const row = scores.questions[i]
    const target = JSON.stringify([link.decisionId, link.questionId])
    if (
      !link.decisionId || !link.questionId || targets.has(target) ||
      !link.question || questions.has(link.question) || row?.id !== link.question || !link.criteria.length ||
      !Number.isFinite(row.possible) || row.possible <= 0 ||
      !Number.isFinite(row.score) || row.score < 0 || row.score > 1 ||
      (!v2 && ('penalty' in row || 'counts' in row))
    ) return
    questions.add(link.question)
    targets.add(target)
    if (!v2) {
      const locals = new Set<string>()
      for (const c of link.criteria) {
        if (!c.id || ids.has(c.id) || !c.criterionId || locals.has(c.criterionId) ||
            c.question !== link.question || !votes.includes(verdicts[c.id])) return
        ids.add(c.id)
        locals.add(c.criterionId)
      }
    }
  }
  if (v2) return v2Policy(scores, links, verdicts)
  return ids.size === Object.keys(verdicts).length ? '1' : undefined
}

export function comparisonKey(r: Report) {
  const policy = scorePolicy(r)
  if (!policy) return
  return JSON.stringify([
    r.projectId, r.trialId, r.taskId, r.instructionHash, r.rubricHash,
    policy, blueprint(r.links), r.scores.questions.map((q) => q.possible),
  ])
}

export function sameReviewedAnswers(a: Report, b: Report) {
  const key = comparisonKey(a)
  return !!key && key === comparisonKey(b) &&
    Object.keys(a.answers).length === a.links.length &&
    Object.keys(b.answers).length === b.links.length &&
    a.links.every(({ question }) =>
      typeof a.answers[question] === 'string' && a.answers[question] === b.answers[question])
}

// A response may be regraded under a new private rubric. The public input must
// match the response and the grade must match its own scorecard.
export function linkedRun(r: Report, a: Attempt, grade?: Grade) {
  if (r.links.length !== a.items.length || Object.keys(r.answers).length !== a.items.length ||
      a.projectId !== r.projectId || a.trialId !== r.trialId || a.taskId !== r.taskId ||
      a.instructionHash !== r.instructionHash || a.receipt.operation !== 'answer' ||
      (r.scores.version === '2' && !digest.test(a.receipt.requestHash)) ||
      a.receipt.status !== 'completed')
    return false
  if (r.mode === 'ai') {
    if (!grade || grade.id !== r.gradeId || grade.attemptId !== a.id ||
        (r.attemptId !== undefined && r.attemptId !== a.id) ||
        grade.projectId !== r.projectId || grade.trialId !== r.trialId ||
        grade.instructionHash !== r.instructionHash || grade.rubricHash !== r.rubricHash ||
        grade.receipt.operation !== 'judge' || grade.receipt.status !== 'completed' ||
        (r.scores.version === '2' && !digest.test(grade.receipt.requestHash)) ||
        !validPolarities(grade.links, r.scores.version === '2') ||
        JSON.stringify(blueprint(grade.links)) !== JSON.stringify(blueprint(r.links)) ||
        grade.marks.length !== Object.keys(r.verdicts).length)
      return false
  } else if (r.mode !== 'manual' || r.attemptId !== a.id || r.gradeId || grade) return false
  const marks = new Map(grade?.marks.map((m) => [m.id, m.verdict]))
  return r.links.every((q, i) => {
    const item = a.items[i]
    return item.id === q.question && q.prompt === item.prompt && r.answers[q.question] === item.answer &&
      (!grade || q.criteria.every((c) => marks.get(c.id) === r.verdicts[c.id]))
  })
}

export function priorRating(r: Report, data: Studio, attempt: Attempt, grade: Grade) {
  if (!linkedRun(r, attempt, grade)) return
  return data.calibrations?.find((s) =>
    s.mode === 'ai' && s.time < r.time && s.gradeId !== r.gradeId && sameReviewedAnswers(s, r) &&
    linkedRun(s, attempt, data.aiGrades?.find((g) => g.id === s.gradeId)),
  )
}
