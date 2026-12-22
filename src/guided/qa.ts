import type { Critique } from '../critic'
import type { Evidence, Trial } from '../types'
import { reviewIssue, reviewVersion } from './panel'
import { verifiedProtocol } from './protocol'
import type { Session } from './state'
import { stressStatus, stressSummary } from './StressState'

export const phases = ['Evidence', 'Critic', 'Rubric stress test', 'Feedback']
type Choice = { action: 'adopt' | 'dismiss' | 'defer'; reason: string; by: string }
type Point = {
  phase: number
  by: string
  at: string
  revision: number
  summary: string
  evidence?: Evidence[]
  critique?: Critique
  decisions?: Record<string, Choice>
  protocol?: string
}
export type QA = {
  stage: number
  points: Point[]
  past: Point[]
  decisions: Record<string, Choice>
  resolution?: {
    by: string
    at: string
    revision: number
    reason: string
    action: 'kept' | 'approved'
  }
}
export const startQA = (): QA => ({ stage: 0, points: [], past: [], decisions: {} })
export const phase = (s: Session) => s.qa?.stage ?? 0
export function reopenQA(s: Session, stage: number): Partial<Session> {
  const qa = s.qa || startQA()
  if (qa.resolution || stage < 0 || stage > qa.stage || s.step >= 3)
    throw Error('Reopen an earlier QA checkpoint before submission.')
  return {
    qa: {
      ...qa,
      stage,
      points: qa.points.slice(0, stage),
      past: [...qa.past, ...qa.points.slice(stage)],
    },
    checked: false,
  }
}
export function critiqueIssue(s: Session, accept = false) {
  const items = s.critique?.findings || []
  for (let i = 0; i < items.length; i++) {
    const decision = s.qa?.decisions[i]
    if (!decision || (decision.action !== 'adopt' && !decision.reason.trim()))
      return 'Decide on each AI finding. Explain dismissed or deferred findings.'
    if (accept && decision.action !== 'dismiss')
      return 'An AI finding still needs action. Revise or revisit the Critic decision.'
  }
  return ''
}
export function testStatus(s: Session, t: Trial) {
  return stressStatus(
    s.stress,
    s.draft.questions.find((q) => q.id === s.questionId)!,
    t.workflowProtocol?.hash,
    reviewVersion(s),
  )
}
export function testIssue(s: Session, t: Trial, accept: boolean) {
  if (!s.stress?.cases.length) return ''
  const result = testStatus(s, t)
  if (!result.complete)
    return 'Score all locked answers for this version and resolve unclear marks. Manual ratings are available.'
  return accept && result.mismatches
    ? 'A test answer still scores against its expectation. Check the ratings or request a revision.'
    : ''
}
export function qaIssue(s: Session, t: Trial, keep = false) {
  const stage = phase(s)
  if (
    !s.verified ||
    !verifiedProtocol(t, s.draft.evidence) ||
    s.evidenceHash !== t.workflowProtocol?.hash
  )
    return 'Verify the linked protocol evidence and its context first.'
  if (stage >= 1) {
    const issue = critiqueIssue(s, keep) || reviewIssue(s, t, keep)
    if (issue) return issue
  }
  if (stage >= 2) {
    const issue = testIssue(s, t, keep)
    if (issue) return issue
  }
  if (stage === 3 && !s.note.trim())
    return 'Describe what should change or why the original can be kept.'
  return ''
}
export function advanceQA(s: Session, t: Trial, user: string, keep = false): QA {
  const qa = s.qa || startQA()
  const issue = qaIssue(s, t, keep)
  if (issue) throw Error(issue)
  const stage = qa.stage
  if (
    s.mode !== 'review' ||
    s.step !== 1 ||
    qa.points.length !== stage ||
    stage > 3 ||
    (keep && stage !== 3)
  )
    throw Error('Complete the current QA step first.')
  const q = s.draft.questions.find((q) => q.id === s.questionId)!
  const at = new Date().toISOString()
  const point: Point = { phase: stage, by: user, at, revision: s.revision, summary: '' }
  if (stage === 0) {
    point.evidence = s.draft.evidence
    point.protocol = t.workflowProtocol?.hash
    point.summary = 'Verified ' + point.evidence.length + ' linked passage(s)'
  } else if (stage === 1) {
    point.critique = s.critique
    point.decisions = qa.decisions
    point.summary = s.critique
      ? s.critique.receipt.model + ' · ' + s.critique.findings.length + ' findings reviewed'
      : 'Local checks reviewed'
  } else if (stage === 2) {
    point.summary =
      stressSummary(s.stress, q, t.workflowProtocol?.hash, s.revision) ||
      'Skipped · no diagnostic answers'
  } else {
    point.summary = s.note.trim()
  }
  return {
    ...qa,
    stage: stage + 1,
    points: [...qa.points, point],
    ...(keep
      ? {
          resolution: {
            by: user,
            at,
            revision: s.revision,
            reason: s.note.trim(),
            action: 'kept' as const,
          },
        }
      : {}),
  }
}
export function closeIssue(s: Session, t: Trial) {
  if (!s.qa || s.qa.stage !== 4) return ''
  const blocked = testIssue(s, t, true)
  if (blocked) return blocked
  if (
    (s.stress?.locked || Object.values(s.qa.decisions).some((d) => d.action === 'defer')) &&
    !s.note.trim()
  )
    return 'Explain how the retest or deferred findings were resolved in Your feedback.'
  return ''
}
