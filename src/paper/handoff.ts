import { verifiedProtocol } from '../guided/protocol'
import { begin, changeDraft, current, type Session } from '../guided/state'
import type { Decision, Project, Question, Trial } from '../types'
import type { Edition, PaperItem } from './types'
import { explicit, rubricIssue } from './scoring'

type Origin = Edition['origins'][string] & { original?: Question }
type PaperSession = Session & {
  paperHandoff?: { paper: string; edition: string; itemId: string }
}

// The workspace serializer can change object key order on save.
function sameRecord(a: unknown, b: unknown) {
  const stable = (value: unknown) => JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v)
  return stable(a) === stable(b)
}

function revision(
  session: Session,
  source: Question,
  item: PaperItem,
  origin?: Origin,
): Question {
  // Historical imports numbered Add rows by their position in the full rubric,
  // but stored criterionIds as a compact list. A preceding Deduct leaves a gap.
  const originalIds = new Map<string, string>()
  const complete = explicit(item.criteria)
  if (origin) {
    source.criteria.forEach((criterion, index) => {
      if (complete || criterion.scoring === 'Add')
        originalIds.set('C' + String(index + 1).padStart(3, '0'), criterion.id)
    })
    if (!sameRecord([...originalIds.values()], origin.criterionIds) ||
        source.criteria.some(c => !c.id || !['Add', 'Deduct'].includes(c.scoring)) ||
        new Set(source.criteria.map(c => c.id)).size !== source.criteria.length ||
        new Set(item.criteria.map(c => c.id)).size !== item.criteria.length)
      throw Error('The original criterion IDs cannot be verified. Reopen the source question for review.')
  }
  // A complete v2 revision already contains its deductions, including deliberate
  // edits and removals. Only older Add projections need their omitted rows restored.
  const penalties = complete ? [] : source.criteria.filter(c => c.scoring === 'Deduct')
  if (origin && (complete || penalties.length) && item.criteria.some(c => source.criteria.some(original =>
    original.text === c.text && original.id !== originalIds.get(c.id))))
    throw Error('The original criterion IDs cannot be verified. Reopen the source question for review.')
  if (penalties.length && item.kind !== source.kind)
    throw Error('Review existing deductions before changing the question type.')
  return {
    ...source,
    id: session.questionId,
    prompt: item.prompt,
    label: item.label,
    element: item.element,
    kind: item.kind,
    referenceAnswer: item.referenceAnswer,
    // Diagnostic children stay in the paper. Transfer each weighted parent once.
    criteria: [
      ...item.criteria.map(c => ({
        id: originalIds.get(c.id) ?? crypto.randomUUID(),
        dimension: c.dimension,
        text: c.text,
        importance: c.importance,
        scoring: c.scoring ?? 'Add',
      })),
      ...penalties,
    ],
  }
}

/** Start or resume the ordinary Guided review, with no synthetic approvals or checkpoints. */
export function handoff(
  p: Project, t: Trial, ds: Decision[], user: string, edition: Edition, item: PaperItem,
): Session {
  if (p.id !== edition.project || t.id !== edition.trial || !p.trialIds.includes(t.id))
    throw Error('Open this paper in its original project and study.')
  const protocol = t.workflowProtocol
  if (!protocol || protocol.hash !== edition.protocolHash)
    throw Error('Restore the exact protocol used by this paper before opening Guided.')
  if (!sameRecord(edition.items.find(q => q.id === item.id), item))
    throw Error('Choose an unchanged item from this paper version.')
  if (explicit(item.criteria) &&
      (edition.scoreChannel !== '2' || edition.scoreAdapter !== 'paper.mixed.v2'))
    throw Error('A mixed rubric requires a verified scoring v2 edition.')
  const problem = rubricIssue(item.criteria)
  if (problem) throw Error(problem)
  if (new Set(item.criteria.map(c => c.id)).size !== item.criteria.length)
    throw Error('The original criterion IDs cannot be verified.')
  if (edition.sapIds.includes(item.id) || item.evidence.some(ref => ref.doc !== 'Protocol'))
    throw Error('Guided accepts protocol-only items. Review the SAP dependency in a separate revision first.')
  const quotes = item.evidence.map(ref => ({
    sectionId: protocol.sections[ref.page - 1]?.id ?? '',
    quote: ref.quote,
  }))
  if (quotes.length && !verifiedProtocol(t, quotes))
    throw Error('A quotation does not match this pinned protocol page.')

  const flows: PaperSession[] = p.guided ?? []
  const previous = flows.find(s => s.paperHandoff?.edition === edition.id &&
    s.paperHandoff.paper === edition.paper && s.paperHandoff.itemId === item.id)
  const study = ds.filter(d => d.projectId === p.id && d.trialId === t.id)
  if (previous) {
    if (previous.trialId !== t.id || !current(previous, study.find(d => d.id === previous.decisionId)))
      throw Error('This Guided session has changed elsewhere. Open its current revision in Guided.')
    return previous
  }

  const origin: Origin | undefined = edition.origins[item.id]
  const decision = origin && study.find(d => d.id === origin.decisionId)
  const original = decision?.questions.find(q => q.id === origin?.questionId)
  if (origin) {
    if (!decision || !original || decision.revision !== origin.revision ||
        (origin.original && !sameRecord(origin.original, original)) ||
        (decision.intake?.hash ?? '') !== edition.baseline ||
        (decision.intake && decision.intake.promptId !== item.id))
      throw Error('The imported question has changed. Open its current submission before continuing.')
    if (edition.scoreChannel === '2' && original.criteria.some(c => c.scoring === 'Deduct') &&
        !explicit(item.criteria))
      throw Error('A mixed rubric requires an explicit scoring kind on every criterion.')
    if (decision.status === 'review' || flows.some(s => s.decisionId === decision.id &&
        !s.outcome && s.step < 4 && current(s, decision)))
      throw Error('An existing review is in progress for this decision. Finish it in Guided first.')
    if (decision.questions.length > 1 && decision.rule !== item.rule)
      throw Error('Review this shared decision rule together with its other questions in Guided.')
  } else if (flows.some(s => s.trialId === t.id && s.mode === 'propose' && !s.outcome &&
      s.step < 4 && s.draft.questions.some(q => q.prompt.trim() === item.prompt.trim()))) {
    throw Error('A proposal with this prompt is already in progress in Guided.')
  }

  const work: PaperSession = begin(origin ? 'review' : 'propose', t, user, decision, original)
  work.paperHandoff = { paper: edition.paper, edition: edition.id, itemId: item.id }
  const evidence = [...work.draft.evidence]
  for (const quote of quotes) {
    if (!evidence.some(e => e.sectionId === quote.sectionId && e.quote === quote.quote)) evidence.push(quote)
  }
  work.draft = changeDraft(work, { evidence }).draft!
  const proposed = {
    ...work.draft,
    title: work.draft.title || item.label,
    rule: item.rule,
    scope: work.draft.scope || t.name,
    questions: work.draft.questions.map(q => q.id === work.questionId ? revision(work, q, item, origin) : q),
  }
  if (origin) {
    // Reviewers assess the original first. The existing QA flow releases this revision
    // after its evidence, critique, stress test and feedback steps.
    work.heldDraft = proposed
  } else {
    work.draft = proposed
    work.sourceLabel = 'Paper v' + edition.number + ' · ' + item.id
    work.intent = item.prompt
    work.direction = item.kind === 'derivation_required'
      ? 'Reproduce a calculation in R' : 'Extract a protocol rule'
  }
  return work
}
