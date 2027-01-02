import type { AIResult, Receipt } from './ai'
import type { Mark } from './aiRuns'
import type { CriticFinding } from './criticChecks'
import type { Content, Criterion, Decision, Evidence, Question, Studio, Trial } from './types'

export type Challenge = {
  kind: 'correct' | 'alternative' | 'omission' | 'mistake' | 'manual'
  expected: 'accept' | 'reject'
  answer: string
  reason: string
  criterionIndex: number | null
}
type Vote = Mark['verdict']
export type Probe = Challenge & {
  votes: (Vote | null)[]
  graded?: { receipt: Receipt; marks: Mark[] }
  fromReport?: string
}
export type Critique = { receipt: Receipt; findings: CriticFinding[]; challenges: Challenge[] }
export type CriticReport = {
  id: string
  time: string
  user: string
  decisionId: string
  trialId: string
  questionId: string
  revision: number
  taskKey: string
  itemKey: string
  prompt: string
  rule?: string
  criteria: Criterion[]
  evidence: Evidence[]
  local: CriticFinding[]
  model?: Critique
  probes: Probe[]
  action: 'investigate' | 'revise' | 'retain' | 'evidence'
  note: string
}

export const actions = {
  investigate: 'Needs discussion',
  revise: 'Revise question or rubric',
  evidence: 'Check source evidence',
  retain: 'Keep as written',
}
export const kindLabels = {
  correct: 'Proposed correct answer',
  alternative: 'Alternative wording',
  omission: 'Omission',
  mistake: 'Plausible mistake',
  manual: 'Your test answer',
}

export function verified(trial: Trial, evidence: Evidence[]) {
  return evidence.filter(
    (e) =>
      !!e.quote.trim() &&
      trial.sections.some((s) => s.id === e.sectionId && s.text.includes(e.quote)),
  )
}

// Build role-specific payloads from allowlists. Local review notes, assessment history,
// reference answers, identifiers and the rest of the study never enter these requests.
export function criticPayload(q: Question, d: Content, trial: Trial, selected: Evidence[]) {
  return criticInput(q, d.rule, verified(trial, selected).map((e) => e.quote))
}
export function criticInput(
  q: Pick<Question, 'prompt' | 'kind' | 'criteria'>,
  rule: string,
  evidence: string[],
) {
  return {
    prompt: q.prompt,
    kind: q.kind,
    rule,
    evidence,
    criteria: q.criteria.map(({ text, scoring, dimension, importance }) => ({
      text,
      scoring,
      dimension,
      importance,
    })),
  }
}
type Payload = ReturnType<typeof criticPayload>
export function blocked(p: Payload) {
  if (!p.prompt.trim() || !p.criteria.length || p.criteria.some((c) => !c.text.trim()))
    return 'Complete the prompt and at least one criterion. Remove any blank criteria.'
  if (p.evidence.length > 12 || p.evidence.reduce((n, e) => n + e.length, 0) > 30000)
    return 'Select up to 12 passages totalling 30,000 characters.'
  if (p.criteria.length > 80 || p.criteria.reduce((n, c) => n + c.text.length, 0) > 80000)
    return 'Use at most 80 criteria totalling 80,000 characters.'
  return ''
}

const indexed = (i: number | null, size: number) =>
  i === null || (Number.isInteger(i) && i >= 0 && i < size)
const nonempty = (s: unknown) => typeof s === 'string' && !!s.trim()
export function readCritique(result: AIResult, input: Payload): Critique {
  const { value, receipt } = result
  const invalid = () => {
    throw Error(
      'The critique did not match this question or the selected passages. Retry the review.',
    )
  }
  if (
    receipt?.status !== 'completed' ||
    receipt.operation !== 'critic' ||
    !Array.isArray(value?.findings) ||
    !Array.isArray(value?.challenges) ||
    value.findings.length > 8
  )
    invalid()
  const findings: CriticFinding[] = value.findings
  const challenges: Challenge[] = value.challenges
  for (const f of findings) {
    if (
      !f ||
      !indexed(f.criterionIndex, input.criteria.length) ||
      !indexed(f.sourceIndex, input.evidence.length) ||
      !nonempty(f.issue) ||
      !nonempty(f.suggestion) ||
      !['coverage', 'grounding', 'scoring', 'redundancy', 'ambiguity', 'leakage'].includes(
        f.category,
      ) ||
      !['high', 'medium', 'low'].includes(f.severity) ||
      (f.sourceIndex === null
        ? f.quote !== ''
        : !nonempty(f.quote) || !input.evidence[f.sourceIndex].includes(f.quote))
    )
      invalid()
  }
  if (
    challenges.length !== (input.evidence.length ? 4 : 0) ||
    new Set(challenges.map((c) => c?.kind)).size !== challenges.length
  )
    invalid()
  const key = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
  const seen = new Set([key(input.prompt)])
  for (const c of challenges) {
    if (
      !c ||
      !['correct', 'alternative', 'omission', 'mistake'].includes(c.kind) ||
      !indexed(c.criterionIndex, input.criteria.length) ||
      !nonempty(c.answer) ||
      !nonempty(c.reason) ||
      c.expected !== (['correct', 'alternative'].includes(c.kind) ? 'accept' : 'reject')
    )
      invalid()
    if (seen.has(key(c.answer))) invalid()
    seen.add(key(c.answer))
  }
  return { receipt, findings, challenges }
}

export function addCriteria(criteria: Criterion[]) {
  return criteria.filter((c) => c.scoring === 'Add')
}
export function blindGrade(q: Question, answer: string) {
  return {
    questions: [
      {
        id: 'P-001',
        prompt: q.prompt,
        answer,
        code: '',
        criteria: addCriteria(q.criteria).map(({ text, dimension }, i) => ({
          id: 'P-001/C-' + String(i + 1).padStart(3, '0'),
          text,
          dimension,
        })),
      },
    ],
  }
}
export function readGrade(result: AIResult, item: ReturnType<typeof blindGrade>) {
  const expected = item.questions[0].criteria
  const raw: Mark[] = result.value?.verdicts
  const marks = Array.isArray(raw) ? expected.map((c) => raw.find((m) => m?.id === c.id)) : []
  if (
    !marks.length ||
    result.receipt?.status !== 'completed' ||
    result.receipt.operation !== 'judge' ||
    raw.length !== expected.length ||
    marks.some(
      (m) => !m || !['pass', 'fail', 'unclear'].includes(m.verdict) || !nonempty(m.rationale),
    )
  )
    throw Error('The judge did not return exactly one rating for each scored criterion.')
  return { receipt: result.receipt, marks: marks as Mark[] }
}

// Full credit is the stress-test target, not a new official benchmark pass threshold.
export function testScore(
  criteria: Criterion[],
  votes: (Vote | null)[],
  outcome: Challenge['expected'],
) {
  const add = addCriteria(criteria)
  if (!add.length || add.length !== votes.length || votes.some((v) => !v)) return null
  if (votes.includes('unclear'))
    return { label: 'Unclear · check manually', mismatch: false, points: '' }
  const weights = { High: 3, Medium: 2, Low: 1 }
  const total = add.reduce((n, c) => n + weights[c.importance], 0)
  const earned = add.reduce((n, c, i) => n + (votes[i] === 'pass' ? weights[c.importance] : 0), 0)
  const mismatch = (earned === total) !== (outcome === 'accept')
  return {
    mismatch,
    points: earned + ' / ' + total,
    label: mismatch
      ? outcome === 'accept'
        ? 'Expected full credit, lost points'
        : 'Possible gap · earned full credit'
      : 'Matches expectation',
  }
}
export function freshProbe(c: Challenge, fromReport?: string): Probe {
  // Deliberately leave behind prior votes, judging receipts and obsolete criterion positions on retest.
  return {
    kind: c.kind,
    expected: c.expected,
    answer: c.answer,
    reason: c.reason,
    criterionIndex: fromReport ? null : c.criterionIndex,
    votes: [],
    fromReport,
  }
}
async function digest(o: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(o))
  const result = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(result), (b) => b.toString(16).padStart(2, '0')).join('')
}
export async function reviewKeys(t: Trial, d: Decision, q: Question) {
  const taskKey = await digest([
    t.id,
    t.name,
    t.title,
    t.sourceName,
    t.localPdfSha256,
    t.sourceUrl,
    t.sections.map((s) => [s.id, s.title, s.text]),
    q.id,
    q.prompt,
    q.kind,
  ])
  const itemKey = await digest([
    taskKey,
    d.id,
    d.revision,
    d.category,
    d.rule,
    d.scope,
    d.exceptions,
    d.evidence.map((e) => [e.sectionId, e.quote]),
    q.element,
    q.linkedDecisions,
    q.referenceAnswer,
    q.aiSource?.evidenceIndex,
    q.criteria.map((c) => [c.id, c.text, c.dimension, c.importance, c.scoring]),
  ])
  return { taskKey, itemKey }
}
export function recordCritique(s: Studio, projectId: string, r: CriticReport): Studio {
  return {
    ...s,
    projects: s.projects.map((p) =>
      p.id === projectId
        ? { ...p, criticReports: [structuredClone(r), ...(p.criticReports ?? [])] }
        : p,
    ),
  }
}
