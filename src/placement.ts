import { mergeQuotes, singleLine } from './authoring'
import { designElementFields } from './domain'
import type { Content, Decision, DecisionLink, Placement, Question } from './types'

export type Choice = {
  kind: Placement['kind']
  ids: string[]
  extension?: { field: 'scope' | 'rule' | 'exceptions'; text: string }
}

export const snapshotLink = ({
  id,
  revision,
  title,
  rule,
  scope,
  exceptions,
}: Decision): DecisionLink => ({ id, revision, title, rule, scope, exceptions })

export const promptKey = (prompt: string) => singleLine(prompt).toLowerCase()

export function findRepeatedPrompt(
  ds: Decision[],
  trialId: string,
  prompt: string,
  skip?: Question,
) {
  const key = promptKey(prompt)
  if (!key) return
  for (const d of ds) {
    if (d.trialId !== trialId) continue
    const q = d.questions.find((other) => other !== skip && promptKey(other.prompt) === key)
    if (q) return { d, q }
  }
}

// The primary decision owns the only copy of the question and its rubric. Other
// links are point-in-time rule snapshots, never duplicate prompts in the intake.
export function placeDraft(
  fresh: Decision,
  candidates: Decision[],
  choice: Choice,
  placement: Placement,
): Decision {
  const { kind, ids, extension } = choice
  const eligible = candidates.filter(
    (d) => d.trialId === fresh.trialId && d.projectId === fresh.projectId,
  )
  if (fresh.questions.length !== 1) throw Error('Place one draft question at a time.')
  const q = fresh.questions[0]
  if (findRepeatedPrompt(eligible, fresh.trialId, q.prompt))
    throw Error(
      'This question already exists in this trial. Change the prompt or open the original.',
    )
  if (
    kind !== placement.kind ||
    new Set(ids).size !== ids.length ||
    (kind === 'multiple' ? ids.length < 2 : ids.length !== (kind === 'new' ? 0 : 1))
  )
    throw Error(
      'Choose a primary decision and a different secondary decision for a combined question.',
    )
  const matches = ids.map((id) => {
    const d = eligible.find((candidate) => candidate.id === id)
    if (!d) throw Error('The selected decision is no longer available in this trial.')
    return d
  })
  const question: Question = { ...q, placement }
  delete question.linkedDecisions
  if (kind === 'new') return { ...fresh, questions: [question] }
  const [primary, ...others] = matches
  // Preserve the draft's custom design element if the destination uses a different category.
  if (question.element.trim().toLowerCase() === 'others' && primary.category !== fresh.category) {
    const original = designElementFields(question.element, fresh.category).design_element_other
    if (original) question.element = original
  }
  if (others.some((d) => !d.rule.trim() || !d.title.trim()))
    throw Error('Choose secondary decisions with a title and a rule.')
  if (others.length) question.linkedDecisions = others.map(snapshotLink)
  if (primary.questions.some((old) => old.id === q.id))
    throw Error('This question is already linked.')
  const evidence = mergeQuotes(primary.evidence, fresh.evidence)
  if (q.aiSource && q.aiSource.evidenceIndex !== null) {
    const quote = fresh.evidence[q.aiSource.evidenceIndex]
    const index = quote?.quote.trim()
      ? evidence.findIndex((e) => e.sectionId === quote.sectionId && e.quote === quote.quote)
      : -1
    if (index < 0) throw Error('The AI question has lost its supporting passage.')
    question.aiSource = { ...q.aiSource, evidenceIndex: index }
  }
  const next: Decision = {
    ...primary,
    evidence,
    questions: [...primary.questions, question],
    author: fresh.author,
    updated: fresh.updated,
    status: 'draft',
    revision: primary.revision + (primary.status === 'draft' ? 0 : 1),
  }
  if (kind === 'extend') {
    if (!extension?.text.trim())
      throw Error('Describe the additional rule, scope or exception before saving.')
    if (!fresh.evidence.some((e) => e.quote.trim() && e.sectionId))
      throw Error('Link the supporting passage for this extension first.')
    const { field, text } = extension
    if (singleLine(next[field]).toLowerCase().includes(singleLine(text).toLowerCase()))
      throw Error(
        'That wording is already present. Use the existing decision or add a different condition.',
      )
    next[field] = [next[field].trim(), text.trim()].filter(Boolean).join('\n')
  }
  return next
}

type AiResult = Pick<Placement, 'kind' | 'reason'> & {
  confidence: 'strong' | 'possible' | 'low'
  indices: number[]
  duplicates: { candidateIndex: number; promptIndex: number; reason: string }[]
}

// Only prepare matching material. Never serialize the workspace or private answers / criteria.
export function matchingInput(draft: Content, ordered: Decision[]) {
  let shortened = false
  const excerpt = (text: string, n: number) => {
    if (text.length <= n) return text
    shortened = true
    return text.slice(0, n - 1) + '…'
  }
  const fields = (d: Content) => {
    const evidence = d.evidence.filter((e) => e.quote.trim())
    if (evidence.length > 3) shortened = true
    // Local paste can initialize the proposed rule from the private answer.
    const copiedAnswer = d.questions.some(
      (q) => q.referenceAnswer?.trim() && promptKey(d.rule).includes(promptKey(q.referenceAnswer)),
    )
    if (copiedAnswer) shortened = true
    return {
      title: excerpt(d.title, 280),
      rule: copiedAnswer ? '' : excerpt(d.rule, 2200),
      scope: excerpt(d.scope, 800),
      exceptions: excerpt(d.exceptions, 800),
      evidence: evidence.slice(0, 3).map((e) => excerpt(e.quote, 550)),
    }
  }
  const shortlist = ordered.slice(0, 6)
  const data = {
    draft: { ...fields(draft), prompt: excerpt(draft.questions[0].prompt, 4500) },
    candidates: shortlist.map((d) => {
      if (d.questions.length > 4) shortened = true
      return { ...fields(d), prompts: d.questions.slice(0, 4).map((q) => excerpt(q.prompt, 900)) }
    }),
  }
  return { data, shortlist, shortened }
}

export function resolveAdvice(value: AiResult, shortlist: Decision[]) {
  const { kind, confidence, indices, reason } = value
  const valid = (i: number) => Number.isInteger(i) && !!shortlist[i]
  if (
    !['new', 'existing', 'extend', 'multiple'].includes(kind) ||
    !Array.isArray(indices) ||
    !indices.every(valid) ||
    new Set(indices).size !== indices.length ||
    (kind === 'multiple' ? indices.length < 2 : indices.length !== (kind === 'new' ? 0 : 1))
  )
    throw Error('The model did not identify a valid set of decisions.')
  const duplicates = value.duplicates.map(({ candidateIndex: i, promptIndex: j, reason }) => {
    if (!valid(i) || !Number.isInteger(j) || j >= 4 || !shortlist[i].questions[j])
      throw Error('Unknown duplicate suggestion.')
    return { decisionId: shortlist[i].id, questionId: shortlist[i].questions[j].id, reason }
  })
  return { kind, confidence, ids: indices.map((i) => shortlist[i].id), reason, duplicates }
}
