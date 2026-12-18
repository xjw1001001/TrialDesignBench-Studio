import type { Receipt } from './ai'
import type { Compiled, Mapping, Judgments } from './calibration'
import type { Studio } from './types'

export type ModelItem = { id: string; prompt: string; answer: string; code: string }
export type Mark = { id: string; verdict: 'pass' | 'fail' | 'unclear'; rationale: string }
export type Attempt = {
  id: string
  projectId: string
  trialId: string
  taskId: string
  instructionHash: string
  rubricHash: string
  receipt: Receipt
  items: ModelItem[]
}
export type Grade = {
  id: string
  projectId: string
  trialId: string
  attemptId: string
  instructionHash: string
  rubricHash: string
  receipt: Receipt
  marks: Mark[]
  links: Mapping
}

// Only fields that appear in the public compiled artifact cross this boundary.
export function answerPayload(task: Compiled, links: Mapping) {
  return {
    instruction: task.instruction,
    questions: links.map(({ question, prompt }) => ({ id: question, prompt })),
  }
}
export function matches(a: Attempt, task: Compiled, links: Mapping) {
  return (
    a.instructionHash === task.instructionHash &&
    a.taskId === task.taskId &&
    a.items.length === links.length &&
    links.every((q, i) => q.question === a.items[i].id && q.prompt === a.items[i].prompt)
  )
}
export function judgePayload(a: Attempt, task: Compiled, links: Mapping) {
  if (!matches(a, task, links))
    throw Error('These answers belong to a different task. Generate new answers for this version.')
  return {
    questions: links.map((q, i) => ({
      id: q.question,
      prompt: q.prompt,
      answer: a.items[i].answer,
      code: a.items[i].code,
      criteria: q.criteria.map(({ id, text, dimension }) => ({ id, text, dimension })),
    })),
  }
}
export function gradeVotes(grade: Grade): Judgments {
  return Object.fromEntries(grade.marks.map((m) => [m.id, m.verdict]))
}
export function writeAttempt(s: Studio, a: Attempt): Studio {
  return { ...s, aiAttempts: [a, ...(s.aiAttempts || [])] }
}
export function writeGrade(s: Studio, g: Grade): Studio {
  return { ...s, aiGrades: [g, ...(s.aiGrades || [])] }
}
export const answerRecord = (a: Attempt) => Object.fromEntries(a.items.map((x) => [x.id, x.answer]))
