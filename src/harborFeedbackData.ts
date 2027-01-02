import type { HarborPair } from './harbor'
import type { Review, Studio } from './types'

type Score = NonNullable<HarborPair['scores']>['control']
type Mark = Score['criteria'][number]
export type PairedMark = {
  control: Mark
  skill: Mark
  changed: boolean
}
export const sides = {
  both: 'Both runs',
  control: 'Without skill',
  skill: 'With skill',
}
export type Side = keyof typeof sides

// A scorer may reorder its output. Pair by its stable identifier and confirm
// the complete Studio mapping before rendering a difference or saving a note.
export function pairedMarks(pair: HarborPair): PairedMark[] {
  const scores = pair.scores
  const replay = pair.replay
  if (
    pair.status !== 'scored' ||
    !scores?.control ||
    !scores.skill ||
    !replay ||
    replay.control?.status !== 'passed' ||
    replay.skill?.status !== 'passed' ||
    replay.control.reward !== 1 ||
    replay.skill.reward !== 1 ||
    !replay.control.trialId ||
    !replay.skill.trialId ||
    replay.control.trialId === replay.skill.trialId ||
    replay.control.skillHash !== null ||
    !pair.skillHash ||
    replay.skill.skillHash !== pair.skillHash ||
    !pair.question ||
    pair.question.id !== pair.questionId ||
    pair.question.prompt.trim() !== pair.prompt.trim()
  )
    return []
  const { control, skill } = scores
  if (
    control.version !== '1' ||
    control.version !== skill.version ||
    control.possible !== skill.possible ||
    !Number.isFinite(control.possible) ||
    control.possible <= 0 ||
    ![control, skill].every(
      ({ mean, earned, possible }) =>
        Number.isFinite(mean) &&
        mean >= 0 &&
        mean <= 1 &&
        Number.isFinite(earned) &&
        earned >= 0 &&
        earned <= possible,
    ) ||
    !Array.isArray(control.criteria) ||
    !Array.isArray(skill.criteria) ||
    control.criteria.length !== skill.criteria.length ||
    control.criteria.length !== pair.question.criteria.length ||
    !control.requestHash ||
    !skill.requestHash ||
    control.requestHash === skill.requestHash
  )
    return []
  const lookup = new Map(skill.criteria.map((c) => [c.id, c]))
  if (lookup.size !== control.criteria.length) return []
  const seen = new Set<string>()
  const rows: PairedMark[] = []
  for (const c of control.criteria) {
    const s = lookup.get(c.id)
    const source = pair.question.criteria.find((item) => item.id === c.criterionId)
    if (
      !c.id ||
      !s ||
      !c.criterionId ||
      seen.has(c.criterionId) ||
      !source ||
      source.text.trim() !== c.text ||
      source.importance !== c.importance ||
      source.dimension !== c.dimension ||
      source.scoring !== 'Add' ||
      c.question !== pair.promptId ||
      c.criterionId !== s.criterionId ||
      c.question !== s.question ||
      c.text !== s.text ||
      c.importance !== s.importance ||
      c.dimension !== s.dimension
    )
      return []
    rows.push({ control: c, skill: s, changed: c.verdict !== s.verdict })
    lookup.delete(c.id)
    seen.add(c.criterionId)
  }
  return rows
}

// Harbor replay receipts currently establish a v1 comparison only.
export function pairedResult(pair: HarborPair) {
  const scores = pair.scores
  if (!scores || !pairedMarks(pair).length) return
  return { scores, delta: 100 * (scores.skill.mean - scores.control.mean) }
}

export function focusCriterion(rows: PairedMark[]) {
  return rows.find((r) => r.changed) ?? rows.find((r) => r.control.verdict !== 'pass') ?? rows[0]
}

type HarborReview = Review & {
  harborPairId: string
  harborArm: Side
  harborCriterion: string
  harborTaskHash: string
  harborRubricHash: string
  harborControlGrade: string
  harborSkillGrade: string
}

export function criterionNotes(reviews: Review[], pair: HarborPair, criterion: Mark) {
  return reviews.filter((r): r is HarborReview => {
    const item = r as Partial<HarborReview>
    return (
      item.harborPairId === pair.id &&
      r.action === 'comment' &&
      r.decisionId === pair.decisionId &&
      r.questionId === pair.questionId &&
      r.revision === pair.revision &&
      r.criterionId === criterion.criterionId &&
      item.harborCriterion === criterion.id &&
      item.harborTaskHash === pair.taskHash &&
      item.harborRubricHash === pair.rubricHash &&
      item.harborControlGrade === pair.scores?.control.requestHash &&
      item.harborSkillGrade === pair.scores?.skill.requestHash
    )
  })
}

export function saveHarborNote(
  data: Studio,
  projectId: string,
  pair: HarborPair,
  criterionId: string,
  input: { id: string; time: string; reviewer: string; side: Side; note: string },
): Studio {
  const project = data.projects.find((p) => p.id === projectId)
  const target = project?.harborPairs?.find((p) => p.id === pair.id)
  const decision = data.decisions.find((d) => d.id === pair.decisionId)
  if (
    !project ||
    pair !== target ||
    !decision ||
    decision.trialId !== pair.trialId ||
    decision.projectId !== projectId ||
    !project.trialIds.includes(pair.trialId)
  )
    throw Error('The comparison changed. Open the saved pair again.')
  const criterion = pairedMarks(pair).find((x) => x.control.criterionId === criterionId)?.control
  if (
    !criterion ||
    !pair.scores ||
    !input.note.trim() ||
    !input.reviewer.trim() ||
    !Object.hasOwn(sides, input.side) ||
    data.reviews.some((r) => r.id === input.id)
  )
    throw Error('Choose a scored criterion and write a review note.')
  const event: HarborReview = {
    id: input.id,
    time: input.time,
    reviewer: input.reviewer.trim(),
    note: input.note.trim(),
    action: 'comment',
    decisionId: pair.decisionId,
    revision: pair.revision,
    questionId: pair.questionId,
    criterionId,
    target: ['Harbor', pair.promptId, sides[input.side], criterion.id, pair.id.slice(0, 8)].join(
      ' · ',
    ),
    harborPairId: pair.id,
    harborArm: input.side,
    harborCriterion: criterion.id,
    harborTaskHash: pair.taskHash,
    harborRubricHash: pair.rubricHash,
    harborControlGrade: pair.scores.control.requestHash,
    harborSkillGrade: pair.scores.skill.requestHash,
  }
  return { ...data, reviews: [event, ...data.reviews] }
}
