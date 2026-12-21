import { normalizeTrialId, serializeQuestion } from '../domain'
import type { Trial } from '../types'
import type { Session } from './state'
import { verifiedProtocol } from './protocol'
import { currentRReport, reportChecks } from './rChecks.ts'

export const roles: Record<string, string> = {
  AF: 'Protocol fidelity and coverage',
  B: 'Question and rubric alignment',
  C: 'Testing order and alpha',
  D: 'Calculations and tolerances',
  E: 'Grading consistency',
  BE: 'Alignment and grading',
  CD: 'Testing paths and calculations',
}
type Report = {
  reviewer: string
  sourceIndex: number | null
  quote: string
  checkId: string | null
  confidence: string
  proposed_fix?: string
  before?: string
  question?: string
  likely_wrong_answer?: string
  rubric?: { criterion: string }[]
}
export type Finding = {
  id: string
  prompt: string
  where: string
  summary: string
  severity: string
  reviewers: string[]
  reports: Report[]
  reopened: boolean
  needs_r: boolean
  verification: string
  decision?: string
  reason?: string
  verified_by?: string
}
export type Disposition = {
  finding: Finding
  by: string
  at: string
  action: 'revise' | 'dismiss' | 'defer'
}
export type PanelResult = {
  value: {
    reviewers: string[]
    findings: Finding[]
    suppressed: Finding[]
    failed_checks: string[]
    missing_checks: string[]
  }
  receipts: { id: string; model: string; requestHash: string; time: string; billing: string }[]
}
export type PanelRun = PanelResult & {
  id: string
  at: string
  by: string
  external: boolean
  revision: number
  requestHash: string
  snapshot: string
  decisions: Record<string, Disposition>
}
export function reviewVersion(s: Session) {
  return s.step === 2 && !!s.base ? s.revision + 1 : s.revision
}
export function promptKey(s: Session) {
  return s.mode === 'review' && /^P-\d{3}$/.test(s.sourceLabel || '') ? s.sourceLabel! : 'P-001'
}
function context(s: Session) {
  const q = s.draft.questions.find((v) => v.id === s.questionId)!
  const id = promptKey(s)
  const prompt = { ...serializeQuestion(q, 0, s.draft.category), id }
  // Use the same dimension order as the release, including empty groups under review.
  const order = ['Inputs used', 'Calculated value', 'Method']
  prompt.rubrics.sort((a, b) => order.indexOf(a.dimension) - order.indexOf(b.dimension))
  return { id, q, prompt }
}
export function checkedR(s: Session, t: Trial) {
  const { id, q } = context(s)
  return currentRReport(s.rChecks, q, id, s.draft.evidence, t, reviewVersion(s))
}
export function panelData(s: Session, t: Trial) {
  const r = checkedR(s, t)
  return {
    trialId: normalizeTrialId(t.doi) || t.id,
    prompts: [context(s).prompt],
    evidence: s.draft.evidence.map((e) => e.quote),
    ...(r ? { checks: reportChecks(r) } : {}),
  }
}
export function snapshot(s: Session, t: Trial) {
  return JSON.stringify(
    {
      session: s.id,
      question: s.questionId,
      revision: reviewVersion(s),
      step: s.step,
      protocol: t.workflowProtocol?.hash,
      pages: s.draft.evidence.map((e) => e.sectionId),
      ...panelData(s, t),
    },
    (_, v) =>
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, v[k]]),
          )
        : v,
  )
}
export function currentPanel(s: Session, t: Trial) {
  const run = s.panels?.[0]
  return run && run.snapshot === snapshot(s, t) ? run : undefined
}
export function panelInput(s: Session, t: Trial) {
  if (!verifiedProtocol(t, s.draft.evidence))
    throw Error('Link an exact protocol passage before preparing a review.')
  if (s.rChecks?.rows.length && !checkedR(s, t))
    throw Error('Run your current R inputs first, or remove the unused rows.')
  const prior: Finding[] = []
  const seen = new Set<string>()
  for (const run of s.panels || []) {
    for (const entry of Object.values(run.decisions)) {
      const f = entry.finding
      // An outstanding edit or postponed issue still needs a fresh look.
      if (!seen.has(f.id) && entry.action === 'dismiss') prior.push(f)
      seen.add(f.id)
    }
  }
  return { ...panelData(s, t), rereview: !!s.panels?.length, prior }
}
export function pending(run: PanelRun) {
  return run.value.findings.filter((f) => !run.decisions[f.id])
}
export function reviewIssue(s: Session, t: Trial, accept: boolean) {
  const run = currentPanel(s, t)
  const r = checkedR(s, t)
  if (accept && s.rChecks?.rows.length && !r)
    return 'Run the current R checks before accepting this version.'
  if (accept && r && !r.passed)
    return 'An R check failed. Correct the inputs or return this version for changes.'
  if (run) {
    if (pending(run).length) return 'Record a decision for each panel finding first.'
    if (accept && Object.values(run.decisions).some((v) => v.action === 'revise'))
      return 'A finding requires revision. Send the question back with feedback.'
    if (accept && run.value.failed_checks.length)
      return 'Resolve the failed checks before approval.'
    if (accept && run.value.missing_checks.length && !s.derivationRecord.trim())
      return 'Verify the missing numerical checks before approval.'
  } else if (s.panels?.length && !manualReason(s, t)) {
    return 'Run a fresh panel for this version or document an independent manual review.'
  }
  return ''
}
export function manualReason(s: Session, t: Trial) {
  return s.manualPanel?.snapshot === snapshot(s, t) ? s.manualPanel.reason.trim() : ''
}
export function checkpointLabel(s: Session, t: Trial) {
  const r = checkedR(s, t),
    run = currentPanel(s, t)
  return (
    (r ? ' · R ' + r.checks.filter((c) => c.passed).length + '/' + r.checks.length : '') +
    (run
      ? ' · ' +
        run.value.reviewers.length +
        ' reviewers · ' +
        run.value.findings.length +
        ' findings'
      : manualReason(s, t)
        ? ' · Manual review'
        : '')
  )
}
