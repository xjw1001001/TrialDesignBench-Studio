import type { Attempt, Grade } from './aiRuns'
import type { Mapping, Report } from './calibration'
import type { Studio } from './types'

type Run = { attempt: Attempt; report: Report; grade?: Grade }
export type EvaluationSet = {
  id: string
  judge: string
  runs: Run[]
  regrades: number
}

// Verify ordered task contents as well as hashes. The same question can move to
// a different primary decision, which would invalidate decision-level comparisons.
function blueprint(links: Mapping) {
  return links.map((q) => [
    q.question,
    q.questionId,
    q.decisionId,
    q.prompt,
    q.criteria.map((c) => [c.id, c.question, c.dimension, c.importance, c.text]),
  ])
}

function validRun(r: Report, a: Attempt, grade?: Grade) {
  if (
    !r.links.length ||
    r.links.length !== a.items.length ||
    r.scores.questions.length !== r.links.length ||
    a.projectId !== r.projectId ||
    a.trialId !== r.trialId ||
    a.taskId !== r.taskId ||
    a.instructionHash !== r.instructionHash ||
    a.receipt.operation !== 'answer' ||
    a.receipt.status !== 'completed'
  )
    return false
  // A response can be regraded under a changed private rubric if public inputs match.
  if (
    r.mode === 'ai' &&
    (!grade ||
      grade.projectId !== r.projectId ||
      grade.trialId !== r.trialId ||
      grade.instructionHash !== r.instructionHash ||
      grade.rubricHash !== r.rubricHash ||
      grade.receipt.operation !== 'judge' ||
      grade.receipt.status !== 'completed' ||
      JSON.stringify(blueprint(grade.links)) !== JSON.stringify(blueprint(r.links)))
  )
    return false
  const marks = new Map(grade?.marks.map((m) => [m.id, m.verdict]))
  return r.links.every((q, i) => {
    const item = a.items[i]
    const score = r.scores.questions[i]
    return (
      item.id === q.question &&
      q.prompt === item.prompt &&
      r.answers[q.question] === item.answer &&
      score.id === q.question &&
      q.criteria.length > 0 &&
      q.criteria.every(
        (c) =>
          c.question === q.question &&
          r.verdicts[c.id] &&
          (!grade || marks.get(c.id) === r.verdicts[c.id]),
      )
    )
  })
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
    if (!attempt || !validRun(report, attempt, grade)) {
      excluded++
      continue
    }
    const judge = grade
      ? grade.receipt.model + ' · ' + grade.receipt.host
      : 'Human · ' + report.reviewer
    const key = JSON.stringify([
      report.taskId,
      report.instructionHash,
      report.rubricHash,
      report.scores.version,
      blueprint(report.links),
      report.mode,
      grade ? [grade.receipt.model, grade.receipt.host] : report.reviewer,
    ])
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
