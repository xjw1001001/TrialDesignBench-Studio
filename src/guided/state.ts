import type { Content, Decision, Project, Question, Review, Studio, Trial } from '../types'
import type { Receipt } from '../contribute'
import type { Critique } from '../critic'
import { defaultDifficulty, type Difficulty } from '../authoring'
import { validateDecision } from '../domain'
import { verifiedProtocol } from './protocol'
import { checkedR, checkpointLabel, reviewIssue, type PanelRun } from './panel'
import type { RState } from './rChecks.ts'
import type { DraftRun } from './draftRun'
import { screenResult, type Screen } from './screening'
import type { StressState } from './StressState'
import { closeIssue, reopenQA, testIssue, type QA } from './qa'

export type Mode = 'propose' | 'review'
export type Checkpoint = {
  step: number
  at: string
  by: string
  summary: string
  difficulty?: Difficulty
}
export type Session = {
  difficulty?: Difficulty
  questionSetId?: string
  setAside?: boolean
  id: string
  trialId: string
  mode: Mode
  created: string
  updated: string
  owner: string
  step: number
  checkpoints: Checkpoint[]
  past: Checkpoint[]
  paused: boolean
  decisionId: string
  questionId: string
  revision: number
  anchor?: Question
  sourceLabel?: string
  base?: Content
  baseRevision?: number
  baseStatus?: Decision['status']
  original?: Content
  draft: Content
  intent: string
  direction: string
  assessment: string
  verified: boolean
  note: string
  target: string
  notesToWriter: boolean
  checks: string[]
  checksBy?: string
  checked: boolean
  critique?: Critique
  qa?: QA
  stress?: StressState
  draftRuns?: DraftRun[]
  screens?: Screen[]
  heldDraft?: Content
  candidate?: Content
  evidenceHash?: string
  focusAdvice?: import('../AgentDiscussion').AgentTurn
  outcome?: 'kept'
  contributor?: string
  receipt?: Receipt
  previousReceipts?: Receipt[]
  derivationRecord: string
  rChecks?: RState
  panels?: PanelRun[]
  manualPanel?: { snapshot: string; by: string; reason: string }
}
const now = () => new Date().toISOString()
const id = () => crypto.randomUUID()
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
export const copyContent = (d: Content): Content => ({
  title: d.title,
  scope: d.scope,
  rule: d.rule,
  exceptions: d.exceptions,
  category: d.category,
  evidence: d.evidence,
  questions: d.questions,
})
export const question = (s: Session) => s.draft.questions.find((q) => q.id === s.questionId)!
// Older proposals used Standard. An unrelated review has no authoring target.
export const sessionDifficulty = (s: Session) =>
  s.difficulty ?? (s.mode === 'propose' ? 'standard' : undefined)
export function changeDifficulty(difficulty: Difficulty): Partial<Session> {
  return {
    difficulty,
    candidate: undefined,
    focusAdvice: undefined,
    critique: undefined,
    checked: false,
  }
}
export const anchorLabel = (d: Decision, q: Question) =>
  d.intake?.promptId || q.label || d.title || 'Local question'
export function begin(mode: Mode, t: Trial, owner: string, d?: Decision, q?: Question): Session {
  const review = mode === 'review'
  if (review && (!d || !q)) throw Error('Choose a question to review.')
  if (d && (d.trialId !== t.id || !q || !d.questions.some((x) => x.id === q.id)))
    throw Error('Choose a question from this trial.')
  const linked = d && verifiedProtocol(t, d.evidence)
  const fresh: Question = {
    id: id(),
    prompt: '',
    label: '',
    element: q?.element || 'Hypotheses/Endpoints',
    kind: 'extraction_only',
    criteria: [{ id: id(), importance: 'High', scoring: 'Add', text: '', dimension: '' }],
  }
  const target = review ? q! : fresh
  const draft: Content = review
    ? structuredClone(copyContent(d!))
    : {
        title: '',
        category: 'Other',
        scope: t.name,
        rule: '',
        exceptions: '',
        evidence: [],
        questions: [target],
      }
  if (!linked) {
    draft.evidence = []
    draft.questions = draft.questions.map((v) =>
      v.aiSource ? { ...v, aiSource: { ...v.aiSource, evidenceIndex: null } } : v,
    )
  }
  return {
    id: id(),
    mode,
    ...(!review && { difficulty: defaultDifficulty }),
    trialId: t.id,
    owner,
    created: now(),
    updated: now(),
    step: 0,
    paused: false,
    checkpoints: [],
    past: [],
    decisionId: review ? d!.id : id(),
    questionId: target.id,
    revision: review ? d!.revision : 1,
    ...(d && q ? { anchor: structuredClone(q), sourceLabel: anchorLabel(d, q) } : {}),
    ...(review
      ? {
          base: structuredClone(copyContent(d!)),
          baseRevision: d!.revision,
          baseStatus: d!.status,
          original: structuredClone(copyContent(d!)),
        }
      : {}),
    draft,
    direction: '',
    intent: '',
    assessment: '',
    verified: false,
    checked: false,
    checks: [],
    note: '',
    target: 'prompt',
    notesToWriter: false,
    derivationRecord: '',
  }
}
export function put(s: Studio, pid: string, entry: Session) {
  const project = s.projects.find((x) => x.id === pid)
  if (!project?.trialIds.includes(entry.trialId))
    throw Error('This trial is no longer in the project.')
  const guided = [
    { ...entry, updated: now() },
    ...(project.guided || []).filter((x) => x.id !== entry.id),
  ]
  return { ...s, projects: s.projects.map((p) => (p.id === pid ? { ...p, guided } : p)) }
}
export function checkpoint(s: Session, user: string, summary: string): Session {
  const point = { step: s.step, at: now(), by: user, summary, difficulty: sessionDifficulty(s) }
  return {
    ...s,
    checkpoints: [...s.checkpoints, point],
    step: Math.min(5, s.step + 1),
    checked: false,
    checks: [],
    paused: false,
  }
}
export function rewind(s: Session, step: number): Session {
  if (step >= s.step || step < 0 || s.step >= 3)
    throw Error('Submitted work can only be reopened by a review decision.')
  return {
    ...s,
    ...(s.mode === 'review' && s.qa
      ? {
          ...reopenQA(s, 0),
          ...(s.step === 2 && s.base
            ? {
                heldDraft: s.draft,
                draft: changeDraft({ ...s, draft: s.base }, { evidence: s.draft.evidence }).draft!,
                target: 'prompt',
              }
            : {}),
        }
      : {}),
    step,
    checkpoints: s.checkpoints.filter((c) => c.step < step),
    past: [...s.past, ...s.checkpoints.filter((c) => c.step >= step)],
    checked: false,
    checks: [],
    verified: false,
    critique: undefined,
    candidate: undefined,
  }
}
// Typed rows and JSON extras can return in different key order after a save.
function stable(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
}
export function current(s: Session, d?: Decision) {
  if (!s.base) return d === undefined
  return (
    !!d &&
    s.baseRevision === d.revision &&
    s.baseStatus === d.status &&
    stable(copyContent(d)) === stable(s.base)
  )
}
export function changeDraft(s: Session, fields: Partial<Content>): Partial<Session> {
  const draft = { ...s.draft, ...fields }
  if (fields.evidence) {
    draft.questions = draft.questions.map((q) => {
      if (!q.aiSource) return q
      const prev =
        q.aiSource.evidenceIndex === null ? undefined : s.draft.evidence[q.aiSource.evidenceIndex]
      const n = fields.evidence!.findIndex(
        (e) => e.sectionId === prev?.sectionId && e.quote === prev?.quote,
      )
      return { ...q, aiSource: { ...q.aiSource, evidenceIndex: n < 0 ? null : n } }
    })
  }
  return {
    draft,
    checked: false,
    critique: undefined,
    candidate: undefined,
    derivationRecord: '',
    ...(fields.evidence
      ? {
          verified: false,
          focusAdvice: undefined,
          ...(s.qa && s.step === 1 ? { qa: { ...s.qa, decisions: {} } } : {}),
        }
      : {}),
  }
}
export function applySuggestion(s: Session, proposal: Content): Partial<Session> {
  const original = question(s)
  const {
    questions: [replacement],
    ...fields
  } = proposal
  // Preserve other questions and their link indices in a shared rule.
  const evidence = [...s.draft.evidence]
  const mapped = proposal.evidence.map((e) => {
    const i = evidence.findIndex((x) => x.quote === e.quote && x.sectionId === e.sectionId)
    return i >= 0 ? i : evidence.push(e) - 1
  })
  const src = replacement.aiSource
  const updated: Question = {
    ...original,
    ...replacement,
    id: s.questionId,
    criteria: replacement.criteria.map((c) => {
      const earlier = original.criteria.find(
        (x) => x.text === c.text && x.dimension === c.dimension && x.scoring === c.scoring,
      )
      return earlier ? { ...c, id: earlier.id } : c
    }),
    ...(src
      ? {
          aiSource: {
            ...src,
            evidenceIndex: src.evidenceIndex === null ? null : mapped[src.evidenceIndex],
          },
        }
      : {}),
  }
  return {
    draft: {
      ...fields,
      evidence,
      questions: s.draft.questions.map((q) => (q.id === s.questionId ? updated : q)),
    },
    candidate: undefined,
    checked: false,
    critique: undefined,
    derivationRecord: '',
  }
}
export function draftError(s: Session, t: Trial, ds: Decision[]) {
  if (s.qa && (s.qa.stage !== 4 || s.qa.points.length !== 4))
    return 'Complete all four Benchmark QA checkpoints first.'
  if (s.candidate) return 'Apply or discard the suggested draft first.'
  if (
    !s.verified ||
    !verifiedProtocol(t, s.draft.evidence) ||
    s.evidenceHash !== t.workflowProtocol?.hash
  )
    return 'Verify the selected protocol passages again.'
  const q = question(s)
  if (!q || !q.prompt.trim()) return 'Write a public question.'
  if (
    s.draft.questions.length > 1 &&
    !s.draft.questions.every((other) => other.referenceAnswer?.trim())
  )
    return 'Complete the private reference answer for each question sharing this rule.'
  if (!q.referenceAnswer?.trim()) return 'Write a private reference answer.'
  if (s.qa?.stage === 4 && s.stress?.locked) {
    const issue = testIssue(s, t, false)
    if (issue) return issue
  }
  const r = checkedR(s, t)
  if (s.rChecks?.rows.length && !r)
    return 'Run R verification again for the current question and inputs.'
  if (r && !r.passed) return 'R verification failed. Check your inputs and the scoring requirement.'
  if (
    s.draft.questions.some(
      (item) => item.kind === 'derivation_required' && (item.id !== q.id || !r),
    ) &&
    !s.derivationRecord.trim()
  )
    return 'Record your independent R verification and numeric tolerances.'
  const norm = (x: string) => x.trim().toLowerCase().replace(/\s+/g, ' ')
  const original = ds.find((d) => d.id === s.decisionId)?.intake
  const otherPrompt = ds.some(
    (d) =>
      d.trialId === t.id &&
      d.id !== s.decisionId &&
      !(
        original &&
        d.intake &&
        d.intake.promptId === original.promptId &&
        d.intake.hash !== original.hash
      ) &&
      d.questions.some((v) => norm(v.prompt) === norm(q.prompt)),
  )
  if (otherPrompt) return 'This prompt already exists. Change the decision being tested.'
  if (new Set(q.criteria.map((c) => norm(c.text))).size !== q.criteria.length)
    return 'Remove duplicate criteria.'
  return validateDecision(s.draft)[0] || ''
}
export function stampReview(
  s: Session,
  d: Decision,
  user: string,
  action: Review['action'],
  note: string,
): Review {
  const q = d.questions.find((x) => x.id === s.questionId)
  if (!q) throw Error('The original question changed. Start a fresh review.')
  const c = q.criteria.find((x) => x.id === s.target)
  return {
    id: id(),
    time: now(),
    guidedId: s.id,
    decisionId: d.id,
    questionId: q.id,
    revision: d.revision,
    reviewer: user,
    action,
    note: note.trim(),
    target: c ? 'Scoring criterion' : s.target === 'evidence' ? 'Protocol evidence' : 'Question',
    ...(c ? { criterionId: c.id } : {}),
    ...(d.intake ? { submissionHash: d.intake.hash } : {}),
  }
}
export function saveReview(
  data: Studio,
  s: Session,
  d: Decision,
  user: string,
  action: Review['action'],
  body: string,
) {
  if (action !== 'approved' && !body.trim()) throw Error('Write a review note first.')
  const r = stampReview(s, d, user, action, body)
  const previous = data.reviews.find((x) => x.guidedId === s.id)
  if (
    action === 'comment' &&
    previous &&
    previous.reviewer === user &&
    previous.note === r.note &&
    previous.action === action &&
    previous.revision === r.revision &&
    previous.target === r.target &&
    previous.criterionId === r.criterionId
  )
    return data
  return { ...data, reviews: [r, ...data.reviews] }
}
export function validateContext(data: Studio, pid: string, s: Session) {
  const p = data.projects.find((x) => x.id === pid)
  const t = data.trials.find((x) => x.id === s.trialId)
  const d = data.decisions.find((x) => x.id === s.decisionId)
  if (!p || !t || !p.trialIds.includes(t.id) || (d && d.projectId !== pid) || !current(s, d))
    throw Error('This work has changed elsewhere. Reopen the current question before continuing.')
  return { t, d, p }
}
export function submit(data: Studio, pid: string, s: Session, user: string): Studio {
  const { t, d } = validateContext(data, pid, s)
  if (s.step !== 2 || !s.checked || d?.status === 'review')
    throw Error('Confirm the current draft before sending it for review.')
  if (!same(user, s.owner)) throw Error('Switch to the draft author to submit.')
  const error = draftError(
    s,
    t,
    data.decisions.filter((x) => x.projectId === pid),
  )
  if (error) throw Error(error)
  const at = now(),
    revision = d ? d.revision + 1 : 1
  const record = { author: user, submitted: at, content: s.draft, revision }
  const history = [...(d?.history || [])]
  if (d && !history.some((h) => h.revision === d.revision))
    history.push({
      author: d.author,
      submitted: d.updated,
      content: copyContent(d),
      revision: d.revision,
    })
  const next: Decision = {
    ...d,
    ...s.draft,
    author: user,
    updated: at,
    revision,
    id: s.decisionId,
    projectId: pid,
    trialId: s.trialId,
    guidedId: s.id,
    status: 'review',
    history: [...history, record],
  }
  const screen =
    s.mode === 'propose' && s.difficulty === 'hard'
      ? screenResult(s, question(s), t.workflowProtocol?.hash || '')
      : undefined
  const diagnostic = screen && (screen.status === 'pending' && screen.resolved
    ? 'deferred'
    : screen.status.replaceAll('_', ' '))
  const flow = checkpoint(
    {
      ...s,
      base: s.draft,
      baseRevision: revision,
      baseStatus: 'review',
      revision,
      critique: undefined,
      notesToWriter: false,
      note: '',
      target: 'prompt',
    },
    user,
    'Submitted v' + revision + ' for independent review' +
      (diagnostic ? ' · Strong-model screen · ' + diagnostic : ''),
  )
  return put(
    { ...data, decisions: [next, ...data.decisions.filter((x) => x.id !== next.id)] },
    pid,
    flow,
  )
}
export function resolve(
  data: Studio,
  pid: string,
  s: Session,
  user: string,
  approve: boolean,
): Studio {
  const { t, d } = validateContext(data, pid, s)
  if (
    !d ||
    stable(copyContent(d)) !== stable(s.draft) ||
    s.step !== 3 ||
    d.status !== 'review' ||
    d.guidedId !== s.id
  )
    throw Error('Only the current submitted version can be reviewed.')
  if (same(d.author, user)) throw Error('Choose another reviewer profile.')
  if (approve) {
    const reason = reviewIssue(s, t, true) || closeIssue(s, t)
    if (reason) throw Error(reason)
  }
  if (
    approve &&
    (!s.checked ||
      !same(s.checksBy || '', user) ||
      !['source', 'coverage', 'fair'].every((k) => s.checks.includes(k)) ||
      draftError(
        s,
        t,
        data.decisions.filter((x) => x.projectId === pid),
      ))
  )
    throw Error('Complete the checks for this version first.')
  const result = saveReview(data, s, d, user, approve ? 'approved' : 'changes', s.note)
  const status = approve ? 'approved' : 'changes'
  const changed: Decision = { ...d, status, updated: now() }
  const entry: Session = {
    ...s,
    ...(approve && s.qa?.stage === 4
      ? {
          qa: {
            ...s.qa,
            resolution: {
              by: user,
              at: now(),
              revision: d.revision,
              action: 'approved' as const,
              reason: s.note.trim() || 'Protocol, question coverage and scoring checks confirmed.',
            },
          },
        }
      : {}),
    baseStatus: status,
    note: '',
    checked: false,
    checks: [],
    target: 'prompt',
  }
  const flow = approve
    ? checkpoint(
        entry,
        user,
        'Approved v' +
          d.revision +
          ' after three checks' +
          checkpointLabel(s, t) +
          (entry.qa?.resolution ? ' · QA closed' : ''),
      )
    : {
        ...entry,
        step: 2,
        past: [...s.past, ...s.checkpoints.slice(2)],
        checkpoints: s.checkpoints.slice(0, 2),
        original: copyContent(d),
        critique: undefined,
      }
  return put(
    { ...result, decisions: result.decisions.map((x) => (x.id === d.id ? changed : x)) },
    pid,
    flow,
  )
}
export function pathFor(s: Session) {
  return '#workflow/' + s.id
}
export function active(p: Project, d: Decision, q: Question) {
  return p.guided?.find(
    (s) =>
      s.decisionId === d.id &&
      s.questionId === q.id &&
      !s.outcome &&
      (s.step < 5 || s.receipt?.mode === 'downloaded') &&
      current(s, d),
  )
}
