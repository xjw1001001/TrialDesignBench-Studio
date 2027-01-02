import { stages } from '../packages/tdb-solver/index.js'
import type { HarborAnswerReceipt, HarborPair } from './harbor'
import { verifiedProtocol } from './guided/protocol'
import { harborPolicy, pairedMarks, sameContract, type PairedMark } from './harborFeedbackData'
import type { SolverAttempt } from './solverTypes'
import type { Review, Studio } from './types'

type Mark = PairedMark['control']
export type SolverRow = PairedMark & { solver: Mark }

type Call = Pick<HarborAnswerReceipt, 'model' | 'inputTokens' | 'outputTokens'>
const modelId = (value?: string) => (typeof value === 'string' ? value.trim() : '')

function usage(requested: string | undefined, calls: Call[]) {
  function total(field: 'inputTokens' | 'outputTokens') {
    if (!calls.length) return null
    let sum = 0
    for (const call of calls) {
      const n = call?.[field]
      if (n == null || !Number.isSafeInteger(n) || n < 0) return null
      sum += n
    }
    return sum
  }
  return {
    requested: modelId(requested),
    models: [...new Set(calls.map((c) => modelId(c?.model)).filter(Boolean))],
    calls: calls.length || null,
    inputTokens: total('inputTokens'),
    outputTokens: total('outputTokens'),
  }
}

// A shared request alias can resolve to a different, dated model ID. Compare
// the request IDs with each other and the returned IDs with each other.
export function solverModelComparison(pair: HarborPair, attempt: SolverAttempt) {
  const { control, skill } = pair.answerReceipts ?? {}
  const { trace } = attempt
  const calls = Array.isArray(trace.calls) ? trace.calls : []
  const arms = {
    control: usage(control?.requestedModel, control ? [control] : []),
    skill: usage(skill?.requestedModel, skill ? [skill] : []),
    solver: usage(trace.model, calls),
  }
  const all = Object.values(arms)
  const requested = new Set(all.map((arm) => arm.requested).filter(Boolean))
  const returned = new Set(all.flatMap((arm) => arm.models))
  const complete =
    all.every((arm) => arm.requested && arm.models.length) &&
    calls.length === stages.length &&
    stages.every(({ stage }, i) => calls[i]?.stage === stage && modelId(calls[i]?.model))
  // The free-text Harbor label may also include settings. It cannot establish a match.
  const label = modelId(pair.model)
  const status =
    requested.size > 1 || returned.size > 1
      ? 'mixed'
      : complete
        ? 'matched'
        : (!control || !skill) && label && arms.solver.requested && label !== arms.solver.requested
          ? 'labels-differ'
          : 'unknown'
  return { status, arms } as const
}

export function matchesSolver(pair: HarborPair, attempt: SolverAttempt) {
  return !!(
    pair.status === 'scored' &&
    sameContract(pair, attempt) &&
    attempt.id &&
    attempt.pairId === pair.id &&
    pair.taskHash &&
    attempt.taskHash === pair.taskHash &&
    pair.protocolHash &&
    attempt.protocolHash === pair.protocolHash &&
    attempt.trace?.protocolHash === pair.protocolHash &&
    pair.rubricHash &&
    attempt.rubricHash === pair.rubricHash
  )
}

// A failed R check measures execution and can still have an independent rubric grade.
// An infrastructure error or a different task cannot be compared.
export function solverRows(pair: HarborPair, attempt: SolverAttempt): SolverRow[] {
  const { score, replay } = attempt
  const baseline = pair.scores?.control
  const policy = score && harborPolicy(attempt, score)
  if (
    !matchesSolver(pair, attempt) ||
    attempt.status !== 'scored' ||
    !baseline ||
    !score ||
    !replay?.trialId ||
    replay.skillHash !== null ||
    replay.imageId !== pair.replay?.imageId ||
    replay.harborVersion !== pair.replay?.harborVersion ||
    [pair.replay?.control.trialId, pair.replay?.skill.trialId].includes(replay.trialId) ||
    !(
      (replay.status === 'passed' && replay.reward === 1) ||
      (replay.status === 'failed' && replay.reward === 0)
    ) ||
    !score.requestHash ||
    score.requestHash === baseline.requestHash ||
    score.requestHash === pair.scores?.skill?.requestHash ||
    !policy || policy !== harborPolicy(pair, baseline) ||
    score.possible !== baseline.possible ||
    !Array.isArray(score.criteria)
  )
    return []
  const historical = pairedMarks(pair)
  const index = new Map(score.criteria.map((mark) => [mark.id, mark]))
  if (index.size !== score.criteria.length || index.size !== historical.length) return []
  const rows: SolverRow[] = []
  for (const { control, skill } of historical) {
    const solver = index.get(control.id)
    if (
      !solver ||
      solver.criterionId !== control.criterionId ||
      solver.text !== control.text ||
      solver.question !== control.question ||
      solver.importance !== control.importance ||
      solver.dimension !== control.dimension ||
      solver.scoring !== control.scoring ||
      (score.version === '2' && (
        solver.rubricIndex !== control.rubricIndex || solver.criterionIndex !== control.criterionIndex
      )) ||
      !['pass', 'fail', 'unclear'].includes(solver.verdict)
    )
      return []
    rows.push({
      control,
      skill,
      solver,
      changed: control.verdict !== solver.verdict || skill.verdict !== solver.verdict,
    })
  }
  return rows
}

// The trace lists physical pages that contributed text. A request can contain
// only part of a page, so this is not proof that the model saw the full quote.
export function solverSources(data: Studio, pair: HarborPair, attempt: SolverAttempt) {
  const trial = data.trials.find((t) => t.id === pair.trialId)
  const decision = data.decisions.find(
    (d) => d.id === pair.decisionId && d.trialId === pair.trialId,
  )
  const revision =
    decision?.history.find((h) => h.revision === pair.revision)?.content ??
    (decision?.revision === pair.revision ? decision : undefined)
  if (
    !matchesSolver(pair, attempt) ||
    !trial?.workflowProtocol ||
    trial.workflowProtocol.hash !== pair.protocolHash ||
    !revision ||
    !revision.questions.some(
      (q) => q.id === pair.questionId && q.prompt.trim() === pair.prompt.trim(),
    ) ||
    !verifiedProtocol(trial, revision.evidence)
  )
    return []
  const pages = trial.workflowProtocol.sections
  return revision.evidence.map((e) => {
    const page = pages.findIndex((p) => p.id === e.sectionId) + 1
    return { quote: e.quote, page, selected: attempt.trace.sourcePages.includes(page) }
  })
}

type SolverReview = Review & {
  harborPairId: string
  solverAttemptId: string
  solverCriterion: string
  solverGrade: string
}

export function solverNotes(
  reviews: Review[],
  pair: HarborPair,
  attempt: SolverAttempt,
  mark: Mark,
) {
  return reviews.filter((r): r is SolverReview => {
    const log = r as Partial<SolverReview>
    return (
      r.action === 'comment' &&
      r.decisionId === pair.decisionId &&
      r.questionId === pair.questionId &&
      r.revision === pair.revision &&
      r.criterionId === mark.criterionId &&
      log.solverCriterion === mark.id &&
      log.harborPairId === pair.id &&
      log.solverAttemptId === attempt.id &&
      !!log.solverGrade &&
      log.solverGrade === attempt.score?.requestHash
    )
  })
}

export function saveSolverNote(
  data: Studio,
  projectId: string,
  pair: HarborPair,
  attempt: SolverAttempt,
  criterionId: string,
  input: Pick<Review, 'id' | 'time' | 'reviewer' | 'note'>,
) {
  const project = data.projects.find((p) => p.id === projectId)
  const decision = data.decisions.find((d) => d.id === pair.decisionId)
  if (
    !project?.harborPairs?.includes(pair) ||
    !project.solverAttempts?.includes(attempt) ||
    decision?.projectId !== projectId ||
    decision.trialId !== pair.trialId ||
    !project.trialIds.includes(pair.trialId)
  )
    throw Error('Reopen this comparison before recording feedback.')
  const row = solverRows(pair, attempt).find((r) => r.solver.criterionId === criterionId)
  if (
    !row ||
    !attempt.score ||
    !input.note.trim() ||
    !input.reviewer.trim() ||
    data.reviews.some((r) => r.id === input.id)
  )
    throw Error('Choose a scored criterion and write a new note.')
  const event: SolverReview = {
    id: input.id,
    time: input.time,
    reviewer: input.reviewer.trim(),
    note: input.note.trim(),
    action: 'comment',
    decisionId: pair.decisionId,
    revision: pair.revision,
    questionId: pair.questionId,
    criterionId,
    target: ['API-only solver', row.solver.id, attempt.id.slice(0, 8)].join(' · '),
    harborPairId: pair.id,
    solverAttemptId: attempt.id,
    solverCriterion: row.solver.id,
    solverGrade: attempt.score.requestHash,
  }
  return { ...data, reviews: [event, ...data.reviews] }
}
