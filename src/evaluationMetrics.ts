import type { Attempt, Grade } from './aiRuns'
import { isV2Scores, type Report } from './calibration'
import { comparisonKey, linkedRun } from './scoreCompatibility'
import type { Studio } from './types'

type Run = { attempt: Attempt; report: Report; grade?: Grade }
export type EvaluationSet = {
  id: string
  judge: string
  runs: Run[]
  regrades: number
}

function runKey({ attempt, report, grade }: Run) {
  const key = comparisonKey(report)
  if (!key || !linkedRun(report, attempt, grade)) return
  return JSON.stringify([
    key, report.mode, grade ? [grade.receipt.model, grade.receipt.host] : report.reviewer,
  ])
}

export function evaluationSets(data: Studio, projectId: string, trialId: string) {
  const local = (x: { projectId: string; trialId: string }) =>
    x.projectId === projectId && x.trialId === trialId
  const attempts = new Map((data.aiAttempts || []).filter(local).map((a) => [a.id, a]))
  const grades = new Map((data.aiGrades || []).filter(local).map((g) => [g.id, g]))
  const grouped = new Map<string, EvaluationSet>()
  const rated = new Set<string>()
  let excluded = 0
  const reports = (data.calibrations || [])
    .filter(local)
    .sort((a, b) => b.time.localeCompare(a.time))
  for (const report of reports) {
    const grade = report.mode === 'ai' && report.gradeId ? grades.get(report.gradeId) : undefined
    const id = report.mode === 'manual' ? report.attemptId : grade?.attemptId
    const attempt = id ? attempts.get(id) : undefined
    const key = attempt && runKey({ attempt, report, grade })
    if (!attempt || !key) {
      excluded++
      continue
    }
    const judge = grade
      ? grade.receipt.model + ' · ' + grade.receipt.host
      : 'Human · ' + report.reviewer
    let set = grouped.get(key)
    if (!set) {
      set = { id: report.id, judge, runs: [], regrades: 0 }
      grouped.set(key, set)
    }
    // Newest scorecard for each saved response, never count repeated ratings as new answers.
    if (set.runs.some((r) => r.attempt.id === attempt.id)) {
      set.regrades++
      continue
    }
    set.runs.push({ attempt, report, grade })
    rated.add(attempt.id)
  }
  const sets = [...grouped.values()].sort((a, b) => b.runs.length - a.runs.length)
  for (const set of sets)
    set.runs.sort((a, b) => a.attempt.receipt.time.localeCompare(b.attempt.receipt.time))
  return { sets, excluded, pending: attempts.size - rated.size }
}

export function compareRuns(set: EvaluationSet) {
  const { runs } = set
  // Also validate callers that supply a group directly, including export paths.
  const key = runs.length && runKey(runs[0])
  if (!key || runs.some((run) => runKey(run) !== key) ||
      new Set(runs.map((r) => r.attempt.id)).size !== runs.length)
    throw Error('Choose distinct responses with a compatible task, rubric, judge and scoring policy.')
  const links = runs[0].report.links
  const byDecision = new Map<string, number[]>()
  const questions = links.map((link, i) => {
    const group = byDecision.get(link.decisionId) ?? []
    group.push(i)
    byDecision.set(link.decisionId, group)
    const scores = runs.map((r) => r.report.scores.questions[i].score)
    const differs = link.criteria.some((c) =>
      runs.some((r) => r.report.verdicts[c.id] !== runs[0].report.verdicts[c.id]),
    )
    return {
      id: link.question,
      questionId: link.questionId,
      decisionId: link.decisionId,
      scores,
      differs,
    }
  })
  const decisions = [...byDecision].map(([id, indices]) => ({
    id,
    title: links[indices[0]].decision,
    count: indices.length,
    scores: runs.map(
      (_, j) => indices.reduce((sum, i) => sum + questions[i].scores[j], 0) / indices.length,
    ),
  }))
  const { projectId, trialId, taskId, instructionHash, rubricHash, scores } = runs[0].report
  return {
    projectId,
    trialId,
    taskId,
    instructionHash,
    rubricHash,
    scoringVersion: scores.version,
    ...(isV2Scores(scores) && {
      schemaVersion: scores.schemaVersion,
      packageVersion: scores.packageVersion,
      revision: scores.revision,
      weights: scores.weights,
    }),
    judge: set.judge,
    omittedEarlierRatings: set.regrades,
    runs: runs.map(({ attempt, report }) => ({
      model: attempt.receipt.model,
      host: attempt.receipt.host,
      time: attempt.receipt.time,
      attemptId: attempt.id,
      reportId: report.id,
      gradeId: report.gradeId,
      ratedAt: report.time,
      score: report.scores.mean,
    })),
    decisions,
    questions,
  }
}
