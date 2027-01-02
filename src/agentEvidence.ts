import type { Mapping } from './calibration'
import { evaluationSets } from './evaluationMetrics'
import type { Question, Studio } from './types'

export function currentRubric(q: Question, link: Mapping[number]) {
  // Compiling a derivation groups criteria by dimension, so the authoring
  // order can differ. Require a one-to-one match on the stable criterion IDs.
  const current = new Map(q.criteria.map((c) => [c.id, c]))
  if (!current.size || current.size !== link.criteria.length || current.size !== q.criteria.length)
    return false
  return link.criteria.every((c) => {
    const item = current.get(c.criterionId)
    current.delete(c.criterionId)
    return (
      item?.scoring === (c.scoring ?? 'Add') &&
      item.text.trim() === c.text &&
      item.dimension === c.dimension &&
      item.importance === c.importance
    )
  })
}

// A completed agent answer can be graded by a person or a model. Lab verifies
// the saved answer, task, hashes and judge marks, including valid regrades.
// Only the most recent matching scorecard for each live question is linked.
export function agentEvidence(data: Studio, projectId: string) {
  const result = new Map<Question, { reportId: string; attemptId: string }>()
  if (data.practice || !data.aiAttempts?.length || !data.calibrations?.length) return result
  const decisions = new Map(
    data.decisions
      .filter((d) => d.projectId === projectId && d.status === 'approved')
      .map((d) => [d.id, d]),
  )
  const trials = new Set(
    data.calibrations.filter((r) => r.projectId === projectId).map((r) => r.trialId),
  )
  for (const trialId of trials) {
    const runs = evaluationSets(data, projectId, trialId)
      .sets.flatMap((s) => s.runs)
      .sort((a, b) => Date.parse(b.report.time) - Date.parse(a.report.time))
    for (const { report, attempt, grade } of runs) {
      if (
        report.mode === 'simulation' ||
        attempt.receipt.host === 'practice.invalid' ||
        grade?.receipt.host === 'practice.invalid'
      )
        continue
      report.links.forEach((link, i) => {
        const d = decisions.get(link.decisionId)
        if (!d || d.trialId !== trialId || d.revision !== link.revision) return
        const q = d.questions.find((q) => q.id === link.questionId)
        if (
          !q ||
          result.has(q) ||
          !q.prompt.trim() ||
          q.prompt.trim() !== link.prompt ||
          !attempt.items[i].answer.trim() ||
          !Number.isFinite(report.scores.questions[i].score) ||
          !currentRubric(q, link) ||
          (grade && (grade.links[i].revision !== d.revision || !currentRubric(q, grade.links[i])))
        )
          return
        result.set(q, { reportId: report.id, attemptId: attempt.id })
      })
    }
  }
  return result
}
