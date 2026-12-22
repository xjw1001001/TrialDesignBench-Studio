import { fromComposition, type Difficulty } from '../authoring'
import type { DraftSource, Evidence, Project, Studio, Trial } from '../types'
import { verifiedProtocol } from './protocol'
import { begin, checkpoint, type Session } from './state'

export const topics = [
  'Hypotheses/Endpoints',
  'Multiplicity control',
  'Interim analyses',
  'Sample size and power',
  'Others',
]
export const defaults = [1, 1, 1, 1, 0]
export type SetScope = { counts: number[]; first: number; last: number; difficulty?: Difficulty }
export type Quota = { element: string; count: number }
type Batch = DraftSource & { report: (Quota & { saved: number; reason: string })[] }
export type StudySet = SetScope & {
  id: string
  trialId: string
  protocolHash: string
  created: string
  owner: string
  sessions: string[]
  batches: Batch[]
}
export type SetReply = {
  drafts: Parameters<typeof fromComposition>[0][]
  missing: { element: string; reason: string }[]
}
export function coverage(scope: SetScope, batches: Batch[] = []) {
  return topics.map((element, i) => {
    const rows = batches.flatMap((b) => b.report.filter((r) => r.element === element))
    const reason = rows
      .map((r) => r.reason)
      .filter(Boolean)
      .join(' ')
    const saved = rows.reduce((n, r) => n + r.saved, 0)
    const count = scope.counts[i]
    return { element, count, saved, reason, remaining: reason ? 0 : count - saved }
  })
}
// Reserve only the next six places. A gap closes its category without shifting its target to another.
export function nextQuotas(scope: SetScope, batches: Batch[] = []): Quota[] {
  let room = 6
  return coverage(scope, batches).flatMap(({ element, remaining }) => {
    const count = Math.min(remaining, room)
    if (!(count > 0)) return []
    room -= count
    return [{ element, count }]
  })
}
export const setUrl = (trial = '', group = '') =>
  '#workflow?mode=set' +
  (trial ? '&trial=' + encodeURIComponent(trial) : '') +
  (group ? '&set=' + encodeURIComponent(group) : '')
export const normalizePrompt = (s: string) =>
  s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')

export function sourcePages(trial: Trial, scope: SetScope): Evidence[] {
  const doc = trial.workflowProtocol
  const { first, last, counts } = scope
  if (!doc) throw Error('Pin the study protocol first.')
  if (
    !Number.isInteger(first) ||
    !Number.isInteger(last) ||
    first < 1 ||
    last < first ||
    last > doc.sections.length
  )
    throw Error('Select a valid range of protocol pages.')
  if (
    counts.length !== topics.length ||
    counts.some((n) => !Number.isInteger(n) || n < 0 || n > 10) ||
    !counts.some((n) => n > 0)
  )
    throw Error('Use whole numbers from 0 to 10 and request at least one question.')
  const pages = doc.sections
    .slice(first - 1, last)
    .filter((s) => s.text.trim())
    .map((s) => ({ sectionId: s.id, quote: s.text }))
  if (!pages.length) throw Error('No readable text on these pages. Choose another page range.')
  if (
    pages.length > 800 ||
    pages.some((e) => e.quote.length > 40000) ||
    pages.reduce((n, e) => n + e.quote.length, 0) > 600000
  )
    throw Error(
      'Choose a shorter page range. Each page can contain up to 40,000 characters and one request can contain up to 600,000.',
    )
  if (!verifiedProtocol(trial, pages)) throw Error('The protocol index changed. Reopen the study.')
  return pages
}
export function existingPrompts(data: Studio, project: Project, trialId: string) {
  const prompts = [
    ...data.decisions
      .filter((d) => d.projectId === project.id && d.trialId === trialId)
      .flatMap((d) => d.questions),
    ...(project.guided ?? [])
      .filter((s) => s.trialId === trialId)
      .flatMap((s) => s.draft.questions),
  ]
    .map((q) => q.prompt.trim())
    .filter(Boolean)
  return Array.from(new Set(prompts))
}

// Create the whole local queue in one edit. No approval, evidence verification or submission is implied.
export function saveStudySet(
  data: Studio,
  pid: string,
  trialId: string,
  hash: string,
  scope: SetScope,
  owner: string,
  reply: SetReply,
  receipt: DraftSource,
  previous?: StudySet,
): Studio {
  const p = data.projects.find((x) => x.id === pid)
  const trial = data.trials.find((t) => t.id === trialId)
  if (
    !p?.trialIds.includes(trialId) ||
    !trial?.workflowProtocol ||
    trial.workflowProtocol.hash !== hash
  )
    throw Error('The study or protocol changed. Preview the selected source again.')
  if (
    !receipt.id ||
    !receipt.model ||
    p.questionSets?.some((g) => g.batches.some((b) => b.id === receipt.id))
  )
    throw Error('This request is missing its receipt or was already saved.')
  const prior = previous && p.questionSets?.find((g) => g.id === previous.id)
  const difficulty = scope.difficulty ?? 'standard'
  if (
    previous &&
    (!prior ||
      prior.trialId !== trialId ||
      prior.protocolHash !== hash ||
      (prior.difficulty ?? 'standard') !== difficulty ||
      prior.batches.length !== previous.batches.length ||
      prior.first !== scope.first ||
      prior.last !== scope.last ||
      prior.counts.some((n, i) => scope.counts[i] !== n))
  )
    throw Error('The saved set changed. Reopen it before generating the next batch.')
  const groupId = prior?.id ?? receipt.id
  const pages = sourcePages(trial, scope)
  const report = nextQuotas(scope, prior?.batches).map((q) => ({
    ...q,
    saved: 0,
    skipped: 0,
    reason: '',
  }))
  if (!report.length || !Array.isArray(reply.drafts) || !Array.isArray(reply.missing))
    throw Error('No pending questions or invalid response.')
  for (const note of reply.missing) {
    const row = report.find((r) => r.element === note.element)
    if (!row || row.reason || !note.reason.trim())
      throw Error('Check the reasons for missing questions.')
    row.reason = note.reason.trim()
  }
  const seen = new Set(existingPrompts(data, p, trialId).map(normalizePrompt))
  const sessions: Session[] = []
  for (const item of reply.drafts) {
    const primary = item.quotes.findIndex((c) => c.sourceIndex === item.question.evidenceIndex)
    const draft = fromComposition(
      { ...item, question: { ...item.question, evidenceIndex: primary } },
      pages,
      receipt,
    )
    const q = draft.questions[0]
    const name = q.element.trim()
    const row = report.find((r) => r.element === (topics.includes(name) ? name : 'Others'))
    if (
      !verifiedProtocol(trial, draft.evidence) ||
      !row ||
      !name ||
      /^(other|others)$/i.test(name) ||
      row.saved + row.skipped >= row.count ||
      !q.prompt.trim() ||
      !q.referenceAnswer?.trim() ||
      !q.criteria.length
    )
      throw Error(
        'One draft is missing verified evidence or required fields. No drafts were saved.',
      )
    const key = normalizePrompt(q.prompt)
    if (seen.has(key)) {
      row.skipped++
      continue
    }
    seen.add(key)
    row.saved++
    sessions.push(
      checkpoint(
        {
          ...begin('propose', trial, owner),
          difficulty,
          draft,
          questionId: q.id,
          questionSetId: groupId,
          sourceLabel: 'AI draft ' + ((prior?.sessions.length ?? 0) + sessions.length + 1),
          intent: q.prompt,
          direction:
            q.kind === 'derivation_required'
              ? 'Reproduce a calculation in R'
              : 'Extract a protocol rule',
        },
        'AI · ' + receipt.model,
        'Generated a draft from the pinned protocol. Human evidence verification is pending.',
      ),
    )
  }
  const batch: Batch = {
    id: receipt.id,
    model: receipt.model,
    time: receipt.time,
    report: report.map(({ skipped, ...row }) => {
      if (row.saved + skipped < row.count !== !!row.reason)
        throw Error('Every unfilled category needs a reason.')
      return {
        ...row,
        reason: [row.reason, skipped ? 'Skipped ' + skipped + ' duplicate prompt(s).' : '']
          .filter(Boolean)
          .join(' '),
      }
    }),
  }
  const group: StudySet = {
    difficulty,
    counts: scope.counts,
    first: scope.first,
    last: scope.last,
    id: groupId,
    trialId,
    protocolHash: hash,
    created: prior?.created ?? receipt.time,
    owner: prior?.owner ?? owner,
    sessions: [...(prior?.sessions ?? []), ...sessions.map((s) => s.id)],
    batches: [...(prior?.batches ?? []), batch],
  }
  const project = {
    ...p,
    questionSets: [group, ...(p.questionSets ?? []).filter((g) => g.id !== group.id)],
    guided: [...sessions, ...(p.guided ?? [])],
  }
  const next = { ...data, projects: data.projects.map((x) => (x === p ? project : x)) }
  if (new TextEncoder().encode(JSON.stringify(next)).length > 48 * 1024 ** 2 - 1024)
    throw Error('The local workspace is full. Save a backup before continuing.')
  return next
}
export function setAside(
  data: Studio,
  pid: string,
  groupId: string,
  id: string,
  aside: boolean,
): Studio {
  const p = data.projects.find((x) => x.id === pid)
  const s = p?.guided?.find((x) => x.id === id && x.questionSetId === groupId)
  if (
    !p ||
    !s ||
    s.step >= 3 ||
    s.base ||
    !p.questionSets?.some((g) => g.id === groupId && g.sessions.includes(id))
  )
    throw Error('Only an unsubmitted draft can be set aside or restored.')
  return {
    ...data,
    projects: data.projects.map((x) =>
      x !== p
        ? x
        : {
            ...x,
            guided: p.guided!.map((g) =>
              g !== s ? g : { ...s, setAside: aside, updated: new Date().toISOString() },
            ),
          },
    ),
  }
}
