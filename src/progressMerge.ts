import { categoryElements, normalizeTrialId } from './domain'
import { parseProgress, type ProgressReview, type ProgressSubmission } from './intakeProgress'
import type { Decision, Studio, Trial } from './types'

export const publicProjectId = 'tdb-public'
export function reviewRecords(submission: ProgressSubmission) {
  return [...submission.reviews, ...submission.questions.flatMap((q) => q.reviews)]
}

function distinct(reviews: ProgressReview[]) {
  const seen = new Set<string>()
  return reviews.filter((r) => {
    const key = JSON.stringify(r.raw, Object.keys(r.raw as object).sort())
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function match(trials: Trial[], externalId: string) {
  const key = normalizeTrialId(externalId)
  const matches = trials.filter((t) =>
    [t.id, t.doi, t.name].some((x) => x && normalizeTrialId(x) === key),
  )
  if (matches.length !== 1) {
    throw Error(
      matches.length
        ? 'More than one trial matches ' + externalId + '. Resolve the duplicate before importing.'
        : 'First add a source for ' +
            externalId +
            ' in this project. Match its DOI or trial identifier.',
    )
  }
  return matches[0]
}

export async function mergeProgress(data: Studio, projectId: string, records: unknown[]) {
  const project = data.projects.find((p) => p.id === projectId)
  if (!project) throw Error('Choose a project before importing.')
  const trials = data.trials.filter((t) => project.trialIds.includes(t.id))
  const existing = project.submissions ?? []
  const history = existing.flatMap((s) => [s.raw, ...reviewRecords(s).map((r) => r.raw)])
  // Including previously imported versions makes later review-only imports possible.
  const submissions = await parseProgress([...history, ...records])
  const drafts: Decision[] = []
  const known = new Set(existing.map((s) => s.hash))
  const ids = new Set(data.decisions.map((d) => d.id))
  for (const sub of submissions) {
    sub.reviews = distinct(sub.reviews)
    for (const entry of sub.questions) entry.reviews = distinct(entry.reviews)
    if (known.has(sub.hash)) continue
    const trial = match(trials, sub.trialId)
    for (const { id: promptId, question: q } of sub.questions) {
      const id = projectId + '-' + q.id
      if (ids.has(id))
        throw Error('A decision already uses this intake ID. No records were changed.')
      ids.add(id)
      // The intake schema has no reviewed decision boundaries, rule, or passage.
      // Give each prompt an independent, editable draft without fabricating any of them.
      const category =
        Object.entries(categoryElements).find(([, value]) => value === q.element)?.[0] ?? 'Other'
      drafts.push({
        id,
        projectId,
        trialId: trial.id,
        title: promptId + ' · ' + q.element,
        category,
        scope: '',
        exceptions: '',
        rule: '',
        evidence: [],
        intake: { hash: sub.hash, promptId },
        questions: [structuredClone(q)],
        revision: 1,
        author: sub.author,
        updated: new Date(sub.submittedAt).toISOString(),
        status: 'draft',
        history: [],
      })
    }
  }
  const added = submissions.length - existing.length
  const reviews = submissions.flatMap(reviewRecords).length - existing.flatMap(reviewRecords).length
  const next: Studio =
    !added && !reviews
      ? data
      : {
          ...data,
          projects: data.projects.map((p) => (p.id === projectId ? { ...p, submissions } : p)),
          decisions: [...data.decisions, ...drafts],
        }
  if (new TextEncoder().encode(JSON.stringify(next)).length > 48 * 1024 * 1024 - 1024)
    throw Error('This import exceeds the Studio workspace size limit. No records were changed.')
  return { next, drafts, added, reviews, submissions }
}
