import type { Mapping, Report, Verdict } from './calibration'
import type { Studio } from './types'

type Difference = { question: string; id: string; text: string; manual: Verdict; ai: Verdict }

// A scorecard can carry a new name, notes or a different selection of supporting
// passages. Match the actual, ordered TDB questions and grading criteria.
function sameRubric(left: Mapping, right: Mapping) {
  return (
    left.length === right.length &&
    left.every((q, i) => {
      const peer = right[i]
      return (
        q.question === peer.question &&
        q.prompt === peer.prompt &&
        q.criteria.length === peer.criteria.length &&
        q.criteria.every((c, j) => {
          const other = peer.criteria[j]
          return (
            c.id === other.id &&
            c.question === other.question &&
            c.text === other.text &&
            c.importance === other.importance &&
            c.dimension === other.dimension
          )
        })
      )
    })
  )
}

function sameTask(a: Report, b: Report) {
  return (
    a.projectId === b.projectId &&
    a.trialId === b.trialId &&
    a.taskId === b.taskId &&
    a.instructionHash === b.instructionHash &&
    a.rubricHash === b.rubricHash &&
    Object.keys(a.answers).length === Object.keys(b.answers).length &&
    sameRubric(a.links, b.links) &&
    a.links.every(({ question }) => a.answers[question] === b.answers[question])
  )
}

export function counterparts(r: Report, data: Studio): Report[] {
  if (r.mode === 'simulation') return []
  const grades = new Map(data.aiGrades?.map((g) => [g.id, g]))
  function linkedAttempt(card: Report) {
    if (card.mode === 'manual') return card.attemptId
    if (card.mode !== 'ai' || !card.gradeId) return
    const g = grades.get(card.gradeId)
    if (
      g &&
      g.trialId === card.trialId &&
      g.projectId === card.projectId &&
      g.instructionHash === card.instructionHash &&
      g.rubricHash === card.rubricHash &&
      sameRubric(g.links, card.links)
    )
      return g.attemptId
  }
  const id = linkedAttempt(r)
  if (!id) return []
  const run = data.aiAttempts?.find((a) => a.id === id)
  // A saved answer can be regraded under a revised private rubric. Both reports
  // must use that same rubric, even if the original generation used another.
  if (
    !run ||
    run.projectId !== r.projectId ||
    run.trialId !== r.trialId ||
    run.taskId !== r.taskId ||
    run.instructionHash !== r.instructionHash ||
    run.items.length !== r.links.length ||
    Object.keys(r.answers).length !== run.items.length ||
    !run.items.every(
      (item, i) =>
        item.id === r.links[i].question &&
        item.prompt === r.links[i].prompt &&
        r.answers[item.id] === item.answer,
    )
  )
    return []
  const other = r.mode === 'manual' ? 'ai' : 'manual'
  return (data.calibrations ?? []).filter(
    (peer) => peer.mode === other && linkedAttempt(peer) === id && sameTask(r, peer),
  )
}

export function agreement(manual: Report, ai: Report) {
  if (manual.mode !== 'manual' || ai.mode !== 'ai' || !sameTask(manual, ai))
    throw Error('Choose a manual and model review of the same task and answers.')
  const differences: Difference[] = []
  let total = 0
  for (const { question, criteria } of manual.links) {
    for (const { id, text } of criteria) {
      const human = manual.verdicts[id],
        model = ai.verdicts[id]
      if (!human || !model) throw Error('Both reviews need a verdict for every criterion.')
      total++
      if (human !== model) differences.push({ question, id, text, manual: human, ai: model })
    }
  }
  return { same: total - differences.length, total, differences }
}
