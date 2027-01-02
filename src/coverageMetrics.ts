import { currentRubric } from './agentEvidence'
import { categoryElements, derivationDimensions } from './domain'
import { scorePolicy } from './scoreCompatibility'
import { scoringVersion } from './scoringVersion'
import type { Decision, Question, Studio } from './types'
import type { Report } from './calibration'

type Item = { owner: Decision; q: Question; scored: boolean }
export type CoverageRow = {
  decision: Decision
  items: Item[]
  secondary: number
  needsEvidence: boolean
  rubricGaps: Question[]
  staleLinks: Question[]
  untested: Question[]
}

// These are structural prompts for reviewers, never a judgment of scientific validity.
function rubricGap(q: Question) {
  const seen = new Set<string>()
  const add = q.criteria.filter((c) => c.scoring === 'Add')
  if (!add.length) return true
  for (const c of q.criteria) {
    const key = c.text.trim().replace(/\s+/g, ' ').toLowerCase()
    if (!key || seen.has(key)) return true
    if (c.scoring !== 'Add' && !(scoringVersion() === '2' && c.scoring === 'Deduct')) return true
    seen.add(key)
  }
  return (
    q.kind === 'derivation_required' &&
    derivationDimensions.some((dim) => !add.some((c) => c.dimension === dim))
  )
}

// A saved scorecard can be replayed many times. Only count a question once,
// matching the stable authoring IDs, revision and text rather than the ordinal P-001.
function scoredQuestions(decisions: Map<string, Decision>, reports: Report[], projectId: string) {
  const scored = new Set<Question>()
  for (const r of reports) {
    if (r.projectId !== projectId || r.mode === 'simulation') continue
    // Older coverage records can predate explicit scoring rules. Verify any
    // tagged rubric against its saved policy, independent of the active scorer.
    const tagged = r.links.some((q) => q.criteria.some((c) => 'scoring' in c))
    if ((tagged || r.scores.version === '2') && !scorePolicy(r)) continue
    for (const link of r.links) {
      const d = decisions.get(link.decisionId)
      if (!d || d.trialId !== r.trialId || d.status !== 'approved' || link.revision !== d.revision)
        continue
      const q = d.questions.find((item) => item.id === link.questionId)
      if (
        !q ||
        !q.prompt.trim() ||
        q.prompt.trim() !== link.prompt ||
        !r.answers[link.question]?.trim()
      )
        continue
      if (!currentRubric(q, link)) continue
      if (r.scores.questions.some((s) => s.id === link.question)) scored.add(q)
    }
  }
  return scored
}

export function coverageMetrics(
  data: Pick<Studio, 'decisions' | 'calibrations'>,
  projectId: string,
  trialId = '',
) {
  const scope = data.decisions.filter(
    (d) => d.projectId === projectId && (!trialId || d.trialId === trialId),
  )
  const byId = new Map(scope.map((d) => [d.id, d]))
  const scored = scoredQuestions(byId, data.calibrations ?? [], projectId)
  const rows = scope.map(
    (decision): CoverageRow => ({
      decision,
      items: [],
      secondary: 0,
      needsEvidence:
        !decision.evidence.length ||
        decision.evidence.some((e) => !e.sectionId.trim() || !e.quote.trim()),
      rubricGaps: [],
      staleLinks: [],
      untested: [],
    }),
  )
  const targets = new Map(rows.map((row) => [row.decision.id, row]))
  let questions = 0,
    approved = 0,
    linked = 0,
    blank = 0
  for (const row of rows) {
    const owner = row.decision
    for (const q of owner.questions) {
      if (
        q.aiSource &&
        (q.aiSource.evidenceIndex === null || !owner.evidence[q.aiSource.evidenceIndex])
      )
        row.needsEvidence = true
      if (rubricGap(q)) row.rubricGaps.push(q)
      if (!q.prompt.trim()) {
        blank++
        continue
      }
      questions++
      const item = { owner, q, scored: scored.has(q) }
      if (owner.status === 'approved') {
        approved++
        if (!item.scored) row.untested.push(q)
      }
      row.items.push(item)
      const visited = new Set([owner.id])
      let stale = false
      for (const link of q.linkedDecisions ?? []) {
        if (visited.has(link.id)) continue
        const destination = targets.get(link.id)
        const current = destination?.decision
        if (
          !destination ||
          !current ||
          current.trialId !== owner.trialId ||
          current.revision !== link.revision ||
          current.title !== link.title ||
          current.rule !== link.rule ||
          current.scope !== link.scope ||
          current.exceptions !== link.exceptions
        ) {
          stale = true
          continue
        }
        visited.add(link.id)
        destination.items.push(item)
        destination.secondary++
      }
      if (stale) row.staleLinks.push(q)
      if (visited.size > 1) linked++
    }
  }
  const groups = new Map<string, CoverageRow[]>()
  for (const row of rows) {
    const category = row.decision.category.trim() || 'Other'
    if (!groups.has(category)) groups.set(category, [])
    groups.get(category)!.push(row)
  }
  const categories = [...groups]
    .map(([category, group]) => ({
      category,
      rows: group,
      represented: group.filter((row) => row.items.length > 0).length,
      withScores: group.filter((row) => row.items.some((item) => item.scored)).length,
    }))
    .sort((a, b) => b.rows.length - a.rows.length || a.category.localeCompare(b.category))
  return {
    rows,
    categories,
    questions,
    linked,
    blank,
    approved,
    scored: scored.size,
    untested: approved - scored.size,
    represented: rows.filter((row) => row.items.length > 0).length,
    rubricGaps: rows.reduce((n, row) => n + row.rubricGaps.length, 0),
    stale: rows.reduce((n, row) => n + row.staleLinks.length, 0),
    unlisted: Object.keys(categoryElements).filter(
      (category) => category !== 'Other' && !groups.has(category),
    ),
  }
}
