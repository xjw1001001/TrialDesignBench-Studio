import type { AIResult, Receipt } from '../ai'
import { scoringVersion } from '../scoringVersion'
import { guidedCriteria, guidedJudge, type GuidedMark } from './diagnostics'
import type { Criterion, Question } from '../types'
import type { Protocol } from './protocol'
import type { StressScore } from './StressState'

export type DraftGrade = {
  scoringVersion?: '2'
  receipt: Receipt
  criteria: Criterion[]
  marks: GuidedMark[]
  revision: number
  score?: StressScore
}
export type DraftRun = {
  screenId?: string
  receipt: Receipt
  protocol: string
  prompt: string
  revision: number
  answer: string
  code: string
  grades: DraftGrade[]
}

// Deliberately construct a public task. No evidence selection, reviewer notes,
// reference answer, scoring hints, question labels or author metadata.
export function publicDraft(doc: Protocol, prompt: string) {
  return {
    instruction: doc.sections.map((p) => p.title + '\n' + p.text).join('\n\n'),
    questions: [{ id: 'P-001', prompt }],
  }
}
export function draftAnswer(
  result: AIResult,
  protocol: string,
  prompt: string,
  revision: number,
): DraftRun {
  const answers = result.value?.answers
  const item = answers?.[0]
  if (
    result.receipt?.status !== 'completed' ||
    result.receipt.operation !== 'answer' ||
    !Array.isArray(answers) ||
    answers.length !== 1 ||
    item?.id !== 'P-001' ||
    typeof item.answer !== 'string' ||
    !item.answer.trim() ||
    typeof item.code !== 'string'
  )
    throw Error('The model did not return an answer for this draft.')
  return {
    receipt: result.receipt,
    protocol,
    prompt,
    revision,
    answer: item.answer,
    code: item.code,
    grades: [],
  }
}
export function matchesDraft(run: DraftRun, q: Question, protocol?: string) {
  return run.protocol === protocol && run.prompt === q.prompt
}
export function draftJudge(run: DraftRun, q: Question, protocol?: string) {
  if (!matchesDraft(run, q, protocol))
    throw Error('Generate a new answer for the edited question or protocol.')
  const request = guidedJudge(q, run.answer)
  request.questions[0].code = run.code
  return request
}
export function sameRubric(grade: DraftGrade, q: Question) {
  const current = guidedCriteria(q)
  return (
    (grade.scoringVersion === undefined ? '1' : grade.scoringVersion) === scoringVersion() &&
    grade.criteria.length === current.length &&
    grade.criteria.every((c, i) => {
      const next = current[i]
      return (
        c.text === next.text &&
        c.importance === next.importance &&
        c.dimension === next.dimension &&
        c.id === next.id &&
        c.scoring === next.scoring
      )
    })
  )
}
