import type { Receipt } from './ai'
import { isV2Compiled, type Compiled, type Mapping, type Judgments } from './calibration'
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
function sameRubric(task: Compiled, links: Mapping) {
  const criteria = links.flatMap(q => q.criteria)
  return criteria.length === task.criteria.length &&
    links.every(q => q.criteria.length && q.criteria.every(c => c.question === q.question)) &&
    criteria.every((c, i) => {
      const row = task.criteria[i]
      return c.id === row.id && c.question === row.question && c.dimension === row.dimension &&
        c.text === row.text && c.importance === row.importance && c.scoring === row.scoring
    })
}

// Reuse the public answer across private revisions, never the old judgment.
export function canResumeGrade(g: Grade, a: Attempt, task: Compiled, links: Mapping) {
  const marks = new Set(g.marks.map(m => m.id))
  return g.attemptId === a.id && g.projectId === a.projectId && g.trialId === a.trialId &&
    g.instructionHash === task.instructionHash && g.rubricHash === task.rubricHash &&
    marks.size === g.marks.length && marks.size === task.criteria.length && task.criteria.every(c => marks.has(c.id)) &&
    matches(a, task, links) && matches(a, task, g.links) && sameRubric(task, links) && sameRubric(task, g.links) &&
    g.links.every((q, i) => q.questionId === links[i].questionId && q.decisionId === links[i].decisionId &&
      q.criteria.every((c, j) => c.criterionId === links[i].criteria[j]?.criterionId))
}

export function judgePayload(a: Attempt, task: Compiled, links: Mapping) {
  if (!matches(a, task, links))
    throw Error('These answers belong to a different task. Generate new answers for this version.')
  const explicit = isV2Compiled(task)
  if (!sameRubric(task, links))
    throw Error('The private grading criteria changed. Rebuild before judging.')
  return {
    questions: links.map((q, i) => ({
      id: q.question,
      prompt: q.prompt,
      answer: a.items[i].answer,
      code: a.items[i].code,
      criteria: q.criteria.map(({ id, text, dimension, scoring }) =>
        ({ id, text, dimension, ...(explicit ? { scoring } : {}) })),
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
