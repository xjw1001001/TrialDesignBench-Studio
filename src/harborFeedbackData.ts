import type { HarborContract, HarborPair } from './harbor'
import { derivationDimensions } from './domain'
import { scoringVersion } from './scoringVersion'
import { v2Policy } from './scoreCompatibility'
import type { Question, Review, Studio } from './types'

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

const digest = (value?: string) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const dimensions = (q: Question) => q.kind === 'extraction_only' ? [''] : derivationDimensions

export function harborQuestion(q: Question, version = scoringVersion()) {
  const dims = dimensions(q)
  return !!q.prompt.trim() && new Set(q.criteria.map(c => c.id)).size === q.criteria.length &&
    q.criteria.every(c => !!c.id && dims.includes(c.dimension) &&
      (c.scoring === 'Add' || (version === '2' && c.scoring === 'Deduct')),
  ) && dims.every(d => q.criteria.some(c => c.dimension === d && c.scoring === 'Add'))
}

export function harborVersion(run: HarborContract) {
  if (!('scoringVersion' in run) && !('contractHash' in run)) return '1'
  if (run.scoringVersion === '2' && digest(run.contractHash)) return '2'
}

export function sameContract(a: HarborContract, b: HarborContract) {
  const version = harborVersion(a)
  return !!version && version === harborVersion(b) && a.contractHash === b.contractHash
}

export function harborPolicy(run: HarborContract, score: Score) {
  if (
    score.version !== harborVersion(run) || !Array.isArray(score.criteria) || !score.criteria.length ||
    !score.requestHash || !Number.isFinite(score.possible) || score.possible <= 0 ||
    !Number.isFinite(score.mean) || score.mean < 0 || score.mean > 1 ||
    !Number.isFinite(score.earned) || score.earned < 0 || score.earned > score.possible ||
    score.criteria.some(c => !c || !['pass', 'fail', 'unclear'].includes(c.verdict))
  ) return
  if (score.version === '1') {
    const fields = ['contractHash', 'schemaVersion', 'packageVersion', 'revision', 'weights', 'penalty', 'rubricPenalty', 'counts']
    if (fields.some(k => k in score) || score.criteria.some(c => 'scoring' in c)) return
    return '1'
  }
  if (
    score.version !== '2' || score.contractHash !== run.contractHash || !digest(score.requestHash) ||
    score.criteria.some(c => (c.scoring !== 'Add' && c.scoring !== 'Deduct') ||
      !Number.isSafeInteger(c.rubricIndex) || c.rubricIndex < 0 ||
      !Number.isSafeInteger(c.criterionIndex) || c.criterionIndex < 0)
  ) return
  const question = score.criteria[0].question
  const verdicts = Object.fromEntries(score.criteria.map(c => [c.id, c.verdict]))
  const row = { id: question, score: score.mean, earned: score.earned, possible: score.possible,
    penalty: score.penalty, counts: score.counts }
  return v2Policy({ ...score, questions: [row] }, [{ question, criteria: score.criteria }], verdicts)
}

export function harborPoints(score: Score) {
  if (score.version === '2' && score.penalty !== undefined) {
    const net = Math.max(0, score.earned - score.penalty)
    return net + ' / ' + score.possible + ' net points · ' + score.earned + ' earned · ' +
      score.penalty + ' penalty'
  }
  return score.earned + ' / ' + score.possible + ' points'
}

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
    !pair.question || !Array.isArray(pair.question.criteria) ||
    pair.question.id !== pair.questionId ||
    pair.question.prompt.trim() !== pair.prompt.trim()
  )
    return []
  const { control, skill } = scores
  const policy = harborPolicy(pair, control)
  if (
    !policy || policy !== harborPolicy(pair, skill) ||
    (control.version === '2' && (!harborQuestion(pair.question, '2') ||
      ![pair.taskHash, pair.protocolHash, pair.rubricHash, pair.skillHash].every(digest))) ||
    control.possible !== skill.possible ||
    control.criteria.length !== skill.criteria.length ||
    control.criteria.length !== pair.question.criteria.length ||
    control.requestHash === skill.requestHash
  )
    return []
  const lookup = new Map(skill.criteria.map((c) => [c.id, c]))
  if (lookup.size !== control.criteria.length) return []
  const groups = dimensions(pair.question).map(d => pair.question.criteria.filter(c => c.dimension === d))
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
      source.scoring !== (c.scoring ?? 'Add') ||
      c.scoring !== s.scoring ||
      (control.version === '2' && (
        c.rubricIndex !== s.rubricIndex || c.criterionIndex !== s.criterionIndex ||
        groups[c.rubricIndex]?.[c.criterionIndex]?.id !== c.criterionId
      )) ||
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
