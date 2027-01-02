import type { Attempt, Grade } from './aiRuns'
import { isV2Scores, type Mapping, type Report, type Verdict } from './calibration'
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

// Historical v1 scorecards have no explicit weight table. Keep their saved
// denominators in the comparison key. Never fill in provenance or rescore them.
export function scorePolicy(report: Report): string | undefined {
  const { scores, links, verdicts } = report
  const v2 = isV2Scores(scores) ? scores : undefined
  if (!v2 && (
    scores?.version !== '1' ||
    ['schemaVersion', 'packageVersion', 'revision', 'weights', 'rubricPenalty'].some((k) => k in scores)
  ))
    return
  const context = [report.taskId, report.instructionHash, report.rubricHash]
  if (
    !links.length || links.length !== scores.questions?.length ||
    context.some((field) => typeof field !== 'string' || !field.trim()) ||
    !Number.isFinite(scores.mean) || scores.mean < 0 || scores.mean > 1
  )
    return
  const ids = new Set<string>()
  const questions = new Set<string>()
  const targets = new Set<string>()
  const dimensions = new Map<string, { possible: number; earned: number }>()
  for (const [i, link] of links.entries()) {
    const row = scores.questions[i]
    const target = JSON.stringify([link.decisionId, link.questionId])
    if (
      !link.decisionId || !link.questionId || targets.has(target) ||
      !link.question || questions.has(link.question) || row?.id !== link.question || !link.criteria.length ||
      new Set(link.criteria.map((c) => c.criterionId)).size !== link.criteria.length ||
      !Number.isFinite(row.possible) || row.possible <= 0 ||
      !Number.isFinite(row.score) || row.score < 0 || row.score > 1 ||
      (!v2 && ('penalty' in row || 'counts' in row))
    )
      return
    questions.add(link.question)
    targets.add(target)
    const counts = { pass: 0, fail: 0, unclear: 0, error: 0 }
    let possible = 0, earned = 0
    for (const c of link.criteria) {
      const vote = verdicts[c.id]
      if (
        !c.id || ids.has(c.id) || !c.criterionId || c.question !== link.question ||
        !votes.includes(vote) || (c.scoring !== undefined && c.scoring !== 'Add')
      )
        return
      ids.add(c.id)
      if (v2) {
        const level = c.importance
        if (level !== 'High' && level !== 'Medium' && level !== 'Low') return
        const dimension = c.dimension || 'extraction'
        const group = dimensions.get(dimension) ?? { possible: 0, earned: 0 }
        const weight = v2.weights[level]
        const credit = vote === 'pass' ? weight : 0
        possible += weight
        earned += credit
        group.possible += weight
        group.earned += credit
        dimensions.set(dimension, group)
        counts[vote]++
      }
    }
    if (v2) {
      // The public scorecard path currently supports Add criteria only.
      const item = v2.questions[i]
      if (
        !sameWeight(item.possible, possible) || !sameWeight(item.earned, earned) ||
        item.penalty !== 0 || votes.some((v) => item.counts[v] !== counts[v])
      )
        return
    }
  }
  if (ids.size !== Object.keys(verdicts).length) return
  if (!v2) return '1'
  if (dimensions.size !== Object.keys(v2.dimensions).length) return
  for (const [name, totals] of dimensions) {
    if (!sameWeight(v2.dimensions[name], totals.earned / totals.possible)) return
  }
  return JSON.stringify([
    v2.version, v2.schemaVersion, v2.packageVersion, v2.revision,
    v2.weights.High, v2.weights.Medium, v2.weights.Low,
  ])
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
      a.receipt.status !== 'completed')
    return false
  if (r.mode === 'ai') {
    if (!grade || grade.id !== r.gradeId || grade.attemptId !== a.id ||
        (r.attemptId !== undefined && r.attemptId !== a.id) ||
        grade.projectId !== r.projectId || grade.trialId !== r.trialId ||
        grade.instructionHash !== r.instructionHash || grade.rubricHash !== r.rubricHash ||
        grade.receipt.operation !== 'judge' || grade.receipt.status !== 'completed' ||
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
