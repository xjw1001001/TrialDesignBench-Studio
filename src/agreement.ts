import type { Report, Verdict } from './calibration'
import { linkedRun, sameReviewedAnswers } from './scoreCompatibility'
import type { Studio } from './types'

type Difference = { question: string; id: string; text: string; manual: Verdict; ai: Verdict }

export function counterparts(r: Report, data: Studio): Report[] {
  if (r.mode === 'simulation') return []
  const grades = new Map(data.aiGrades?.map((g) => [g.id, g]))
  const gradeFor = (card: Report) => card.gradeId ? grades.get(card.gradeId) : undefined
  const grade = gradeFor(r)
  const id = grade?.attemptId ?? r.attemptId
  const run = data.aiAttempts?.find((a) => a.id === id)
  if (!run || !linkedRun(r, run, grade)) return []
  const other = r.mode === 'manual' ? 'ai' : 'manual'
  return (data.calibrations ?? []).filter(
    (peer) => peer.mode === other && linkedRun(peer, run, gradeFor(peer)) && sameReviewedAnswers(r, peer),
  )
}

export function agreement(manual: Report, ai: Report) {
  if (manual.mode !== 'manual' || ai.mode !== 'ai' || !sameReviewedAnswers(manual, ai))
    throw Error('Choose manual and model reviews of the same task and answers with compatible scoring and complete verdicts.')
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
