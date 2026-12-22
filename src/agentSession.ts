import type { AgentTurn } from './AgentDiscussion'
import type { Stage } from './quickDraft'
import type { Finding } from './investigate'
import { interimStatus } from './investigate'
import { mapTopics, type TopicId, type MapTopic } from './studyCoverage'
import type { Brief, Direction } from './agentProposals'
import type { Trial, Evidence, Studio, Decision } from './types'
import { defaultDifficulty, type Difficulty } from './authoring'

export type Answer = {
  status: Finding['status']
  evidence: Evidence[]
  turns: AgentTurn[]
  directions: Direction[]
  recordOnly: boolean
}
export type Plan = Answer & { id: string; topic: TopicId; author: string; time: string }
export type Candidate = {
  planId: string
  direction: Direction
  stage: Stage
  decisionId?: string
  rejected?: string
}
export type AgentSession = {
  difficulty?: Difficulty
  trialId: string
  scope: TopicId[]
  answers: Partial<Record<TopicId, Answer>>
  plans: Plan[]
  candidates: Candidate[]
}
export const topicFor = (id: TopicId) => mapTopics.find((t) => t.id === id)!
export const choices: Record<Direction, string> = {
  distinguish: 'Distinguish two concepts',
  scenario: 'Apply the rule to a scenario',
  extract: 'Find the documented rule',
  custom: 'Use my own direction',
}
export const findings: Record<Finding['status'], string> = {
  present: 'Supported by the source',
  absent: 'Explicitly absent',
  uncertain: 'Needs verification',
  conflict: 'Conflicting statements',
}
export function agentPath(id: string, step = '') {
  return 'agent/' + id + (step ? '/' + step : '')
}
export function sessionFor(trialId: string, sessions: AgentSession[] = []): AgentSession {
  return (
    sessions.find((s) => s.trialId === trialId) ?? {
      trialId,
      difficulty: defaultDifficulty,
      scope: [],
      answers: {},
      plans: [],
      candidates: [],
    }
  )
}
export function updateSession(
  s: Studio,
  projectId: string,
  trialId: string,
  apply: (work: AgentSession) => AgentSession,
) {
  return {
    ...s,
    projects: s.projects.map((p) => {
      if (p.id !== projectId || !p.trialIds.includes(trialId)) return p
      const next = apply(sessionFor(trialId, p.agentSessions))
      return {
        ...p,
        agentSessions: [next, ...(p.agentSessions ?? []).filter((w) => w.trialId !== trialId)],
      }
    }),
  }
}
export function activePlan(s: AgentSession, topic: TopicId) {
  const last = s.plans.find((p) => p.topic === topic)
  const a = s.answers[topic]
  // Edits invalidate the active plan without removing earlier records or saved questions.
  if (!last || !a || !sameAnswer(last, a)) return
  return last
}
function sameAnswer(a: Answer, b: Answer) {
  return (
    a.status === b.status &&
    a.recordOnly === b.recordOnly &&
    JSON.stringify([a.evidence, a.directions, instructions(a)]) ===
      JSON.stringify([b.evidence, b.directions, instructions(b)])
  )
}
export const instructions = (a: Answer) =>
  a.turns
    .filter((t) => t.role === 'user' && t.kind !== 'query')
    .map((t) => t.text.trim())
    .filter(Boolean)
export function recommended(topic: MapTopic, finding: Finding): Direction {
  if (topic.id === 'interim' && finding.status === 'absent') return 'distinguish'
  return finding.related.length || finding.status === 'present' ? 'scenario' : 'extract'
}
export function proposedAnswer(topic: MapTopic, finding: Finding): Answer {
  return {
    status: finding.status,
    evidence: finding.evidence,
    turns: [],
    directions: [recommended(topic, finding)],
    recordOnly:
      finding.status === 'conflict' || finding.status === 'uncertain' || !finding.evidence.length,
  }
}
export function answerIssue(t: Trial, topic: MapTopic, a: Answer): string {
  if (
    a.evidence.some(
      (e) =>
        !e.quote.trim() ||
        !t.sections.some((s) => s.id === e.sectionId && s.text.includes(e.quote)),
    )
  )
    return 'A selected passage no longer matches this source. Select it again.'
  if (a.recordOnly && (a.status === 'uncertain' || a.status === 'conflict')) return ''
  if (!a.evidence.length) return 'Select supporting evidence or record an unresolved finding.'
  if (a.status === 'conflict' || a.status === 'uncertain')
    return 'Check the evidence, then choose a finding or record this topic for follow-up.'
  if (topic.id === 'interim' && interimStatus(a.evidence) !== a.status)
    return 'Select a clear statement supporting this finding or leave it unresolved.'
  if (a.recordOnly) return ''
  if (!a.directions.length) return 'Choose at least one direction.'
  if (a.directions.includes('custom') && !instructions(a).length)
    return 'Add a direction in the discussion first.'
  if (a.evidence.reduce((n, e) => n + e.quote.length, 0) > 40000 || a.evidence.length > 80)
    return 'Select at most 80 passages and 40,000 characters.'
  return ''
}
export function confirmAnswer(
  s: AgentSession,
  topic: MapTopic,
  a: Answer,
  t: Trial,
  author: string,
) {
  const reason = answerIssue(t, topic, a)
  if (reason) throw Error(reason)
  const next = {
    ...s,
    scope: s.scope.includes(topic.id) ? s.scope : [...s.scope, topic.id],
    answers: { ...s.answers, [topic.id]: a },
  }
  if (activePlan(next, topic.id)) return next
  const plan: Plan = {
    ...a,
    topic: topic.id,
    id: crypto.randomUUID(),
    time: new Date().toISOString(),
    author,
  }
  return { ...next, plans: [plan, ...s.plans] }
}
export function tasks(s: AgentSession) {
  return s.scope.flatMap((id) => {
    const plan = activePlan(s, id)
    if (!plan || plan.recordOnly) return []
    return plan.directions.map((direction) => ({
      plan,
      direction,
      feedback: s.candidates.find(
        (c) => c.planId === plan.id && c.direction === direction && c.rejected !== undefined,
      )?.rejected,
      candidate: s.candidates.find(
        (c) => c.planId === plan.id && c.direction === direction && c.rejected === undefined,
      ),
    }))
  })
}
export function publicPrompts(trial: Trial, ds: Decision[], topic: MapTopic) {
  return ds
    .filter((d) => d.trialId === trial.id)
    .flatMap((d) => d.questions)
    .sort((a, b) => Number(b.element === topic.name) - Number(a.element === topic.name))
    .map((q) => q.prompt.trim())
    .filter(Boolean)
    .slice(0, 8)
    .map((p) => p.slice(0, 1200))
}
export function buildBrief(t: Trial, ds: Decision[], plan: Plan, direction: Direction): Brief {
  if (plan.recordOnly || !plan.directions.includes(direction))
    throw Error('This direction was not selected.')
  const topic = topicFor(plan.topic)
  return {
    trial: t,
    topic,
    direction,
    status: plan.status,
    evidence: plan.evidence,
    instructions: instructions(plan),
    existing: publicPrompts(t, ds, topic),
  }
}
export function putCandidate(s: AgentSession, c: Candidate): AgentSession {
  const old = s.candidates.find(
    (x) => x.planId === c.planId && x.direction === c.direction && x.rejected === undefined,
  )
  if (old?.decisionId || (old && old.stage.draft.questions[0].id !== c.stage.draft.questions[0].id))
    return s
  if (
    !old &&
    !s.plans.some((p) => p.id === c.planId && p.directions.includes(c.direction) && !p.recordOnly)
  )
    return s
  return { ...s, candidates: [c, ...s.candidates.filter((x) => x !== old)] }
}
