import { derivationDimensions as dimensions, makeIntake, normalizeTrialId, validateDecision } from '../domain'
import { parseProgress } from '../intakeProgress'
import { scoringVersion } from '../scoringVersion'
import { verifiedProtocol } from '../guided/protocol'
import type { Decision, Project, Review, Trial } from '../types'

export type Receipt = {
  mode: 'uploaded' | 'downloaded' | 'manual'
  trialId: string
  username: string
  at: string
  count: number
  hash: string
  submissionId?: string
  version?: string
  commit?: string
}
type Prompt = ReturnType<typeof makeIntake>['comparison']['prompts'][number]
type Change = {
  before?: Prompt
  after: Prompt
  approved?: Decision
  status: 'Added' | 'Revised' | 'Unchanged'
  issues: string[]
}
export type Release = {
  paper?: boolean
  baseline?: {
    id: string
    hash: string
    author: string
    version: string
    submittedAt: string
    count: number
  }
  rows: Change[]
  comparison: { trial_id: string; username: string; prompts: Prompt[] }
  warnings: string[]
  excluded: number
}

// Copy only HF intake fields. Even a valid imported record can have extra annotations.
function clean(p: Prompt): Prompt {
  return {
    id: p.id,
    design_element: p.design_element,
    design_element_other: p.design_element_other ?? '',
    question: p.question,
    question_type: p.question_type,
    rubrics: p.rubrics.map((r) => ({
      artifact: 'output.json',
      dimension: r.dimension ?? '',
      criteria: r.criteria.map((c) => ({
        criterion: c.criterion,
        importance: c.importance,
        scoring: c.scoring,
      })),
    })),
  }
}
const elements = [
  'Hypotheses/Endpoints',
  'Multiplicity control',
  'Sample size and power',
  'Interim analyses',
  'Others',
]
function ordered(p: Prompt) {
  return clean({
    ...p,
    rubrics: [...p.rubrics].sort(
      (a, b) => dimensions.indexOf(a.dimension) - dimensions.indexOf(b.dimension),
    ),
  })
}
function sameQuestion(a: Prompt, b: Prompt) {
  return JSON.stringify(ordered(a)) === JSON.stringify(ordered({ ...b, id: a.id }))
}
function issues(p: Prompt): string[] {
  const flags: string[] = []
  if (!elements.includes(p.design_element)) flags.push('Check design element')
  if (p.design_element === 'Others' && !p.design_element_other.trim()) flags.push('Specify Others')
  const dims = p.question_type === 'extraction_only' ? [''] : dimensions
  for (const dim of dims) {
    if (!p.rubrics.some((r) => r.dimension === dim && r.criteria.some((c) => c.scoring === 'Add')))
      flags.push('Missing ' + (dim || 'Add criterion'))
  }
  if (p.rubrics.length > dims.length || p.rubrics.some((r) => !dims.includes(r.dimension)))
    flags.push('Check rubric dimensions')
  if (p.rubrics.some((r) => r.criteria.some((c) => !['High', 'Medium', 'Low'].includes(c.importance))))
    flags.push('Check criterion importance')
  if (
    p.question.length > 16000 ||
    p.design_element_other.length > 512 ||
    p.rubrics.some((r) => r.criteria.some((c) => c.criterion.length > 16000))
  )
    flags.push('Text exceeds the intake limit')
  if (p.rubrics.some((r) => r.criteria.some((c) => c.scoring !== 'Add' && c.scoring !== 'Deduct')))
    flags.push('Check criterion scoring')
  if (scoringVersion() === '1' && p.rubrics.some((r) => r.criteria.some((c) => c.scoring === 'Deduct')))
    flags.push('Deduct is excluded from v1 scoring')
  return flags
}
function acceptable(d: Decision, t: Trial, reviews: Review[]) {
  return (
    d.status === 'approved' &&
    !validateDecision(d).length &&
    verifiedProtocol(t, d.evidence) &&
    reviews.some(
      (r) =>
        r.decisionId === d.id &&
        r.revision === d.revision &&
        r.action === 'approved' &&
        !!r.reviewer.trim() &&
        r.reviewer.trim().toLowerCase() !== d.author.trim().toLowerCase(),
    )
  )
}
function number(i: number) {
  return 'P-' + String(i).padStart(3, '0')
}

export function assemble(
  trial: Trial,
  project: Project,
  approved: Decision,
  decisions: Decision[],
  reviews: Review[],
  username: string,
): Release {
  const scope = decisions.filter((d) => d.projectId === project.id && d.trialId === trial.id)
  const current = scope.find((d) => d.id === approved.id)
  if (!current || current.revision !== approved.revision || !acceptable(current, trial, reviews))
    throw Error(
      'Return to review. This revision needs a second reviewer and verified protocol evidence.',
    )
  const matches = [trial.doi, trial.id, trial.name].filter(Boolean).map(normalizeTrialId)
  const candidates = (project.submissions ?? [])
    .filter((s) => matches.includes(normalizeTrialId(s.trialId)))
    .sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt))
  const base = current.intake ? candidates.find((s) => s.hash === current.intake!.hash) : candidates[0]
  if (current.intake && !base)
    throw Error('Restore the original intake version before contributing this revision.')
  const originals: Prompt[] = base
    ? (base.raw as { comparison: { prompts: Prompt[] } }).comparison.prompts.map(clean)
    : []
  const warnings: string[] = []
  if (base && base.hash !== candidates[0]?.hash)
    warnings.push('A newer submission exists. Rebase the change before uploading.')
  if (
    base &&
    candidates.some(
      (s) => s.hash !== base.hash && Date.parse(s.submittedAt) === Date.parse(base.submittedAt),
    )
  )
    warnings.push('Two submissions share this timestamp. Check the baseline before uploading.')
  const rows: Change[] = originals.map((before) => ({
    before,
    after: before,
    status: 'Unchanged',
    issues: [],
  }))
  const sessions = new Map(project.guided?.map((s) => [s.id, s]))
  function link(d: Decision) {
    const s = d.guidedId && sessions.get(d.guidedId)
    if (!s || !('paperHandoff' in s)) return
    const ref = s.paperHandoff as { paper: string; edition: string; itemId: string } | null
    if (!ref?.paper || !ref.edition || !ref.itemId) throw Error('Restore the paper handoff first.')
    return ref
  }
  const paper = link(current)
  const selected = scope.filter((d) => {
    const ref = link(d)
    if (ref?.paper !== paper?.paper || ref?.edition !== paper?.edition) return false
    return (!d.intake || d.intake.hash === base?.hash) && acceptable(d, trial, reviews)
  })
  if (paper && (new Set(selected.map((d) => link(d)!.itemId)).size !== selected.length ||
      selected.some((d) => d.questions.length !== 1 || (d.intake && d.intake.promptId !== link(d)!.itemId))))
    throw Error('Each frozen question needs its own matching Guided approval.')
  let last = Math.max(0, ...originals.map((p) => (/^P-\d{3}$/.test(p.id) ? Number(p.id.slice(2)) : 0)))
  const newId = () => {
    if (last >= 999) throw Error('No additional three-digit prompt IDs are available.')
    return number(++last)
  }
  for (const d of selected) {
    const prompts = makeIntake(trial, [d], username).comparison.prompts
    const slot = d.intake && rows.findIndex((r) => r.before?.id === d.intake!.promptId)
    const original = base?.questions.find((q) => q.id === d.intake?.promptId)
    const first =
      d.questions.length === 1 ? 0 : d.questions.findIndex((q) => q.id === original?.question.id)
    if (d.intake && (slot === undefined || slot < 0 || !original || first < 0 || rows[slot].approved))
      throw Error(
        'Cannot match this revision to exactly one original prompt. Check the intake history.',
      )
    prompts.forEach((p, i) => {
      // Re-importing a later snapshot must never append an earlier proposal twice.
      if (!paper && !d.intake && d.id !== current.id && originals.some((before) => sameQuestion(before, p)))
        return
      const dest = i === first ? slot : undefined
      const before = dest === undefined ? undefined : originals[dest]
      const after = ordered({ ...p, id: before?.id ?? newId() })
      const status = before ? (sameQuestion(before, after) ? 'Unchanged' : 'Revised') : 'Added'
      const change: Change = { before, after, status, approved: d, issues: [] }
      if (dest === undefined) rows.push(change)
      else rows[dest] = change
    })
  }
  if (paper && rows.some((r) => !r.approved))
    throw Error('Review every original question in this frozen paper before contributing.')
  const prompts = rows.map((r) => r.after)
  if (
    new Set(prompts.map((p) => p.question.trim().replace(/\s+/g, ' ').toLowerCase())).size !==
    prompts.length
  )
    throw Error(
      'Duplicate question text in this release. Compare your change with the original questions.',
    )
  if (
    rows.length > 100 ||
    rows.reduce((n, r) => n + r.after.rubrics.reduce((a, b) => a + b.criteria.length, 0), 0) > 500
  )
    warnings.push('Too many prompts or criteria for one Studio task.')
  rows.forEach((r, i) => {
    r.issues = issues(r.after)
    if (r.after.id !== number(i + 1)) r.issues.push('Original numbering needs review')
  })
  const id = normalizeTrialId(trial.doi)
  if (!/^10\.\d{4,9}_[\w.-]+$/.test(id) || id.includes('..') || id.endsWith('.') || id.length > 96)
    warnings.push('Check the publication DOI before uploading.')
  if (rows.every((r) => r.status === 'Unchanged'))
    warnings.push('There are no new or revised prompts to upload.')
  const count = rows.filter((r) => r.issues.length).length
  if (count)
    warnings.push(count + ' question(s) need attention. Resolve the flagged rows before submission.')
  const comparison = { trial_id: id, username: username.trim(), prompts }
  if (new TextEncoder().encode(JSON.stringify(comparison)).length > 2 * 1024 * 1024)
    warnings.push('The contribution exceeds the 2 MiB limit.')
  return {
    ...(paper && { paper: true }),
    rows,
    comparison,
    warnings,
    excluded: scope.length - selected.length,
    baseline: base && {
      id: base.id,
      hash: base.hash,
      author: base.author,
      version: base.version,
      submittedAt: base.submittedAt,
      count: originals.length,
    },
  }
}

export async function hashRelease(comparison: Release['comparison']) {
  // The JSON fields are ordered as in backend.contribute.render.
  const raw = new TextEncoder().encode(JSON.stringify(comparison))
  const result = await crypto.subtle.digest('SHA-256', raw)
  return Array.from(new Uint8Array(result), (n) => n.toString(16).padStart(2, '0')).join('')
}

export async function matchManual(release: Release, raw: unknown): Promise<Receipt> {
  if (release.warnings.length) throw Error('Resolve the pending questions before confirming a handoff.')
  if (!raw || typeof raw !== 'object' || !('submissionId' in raw) || !('comparison' in raw))
    throw Error('Choose one saved submission from HF, including its submission ID and version.')
  const [sub] = await parseProgress([raw])
  const c = release.comparison
  const submitted = (sub.raw as { comparison: { prompts: Prompt[] } }).comparison.prompts.map(ordered)
  const folder = (c.trial_id + '__' + c.username).replace(/[^a-zA-Z0-9_-]/gu, '_')
  if (
    !/^[a-zA-Z0-9_+-]{1,64}$/.test(sub.version) ||
    sub.id !== 'submissions/' + folder + '/' + sub.version + '.json' ||
    sub.id === release.baseline?.id ||
    (release.baseline && Date.parse(sub.submittedAt) <= Date.parse(release.baseline.submittedAt)) ||
    sub.author !== c.username ||
    normalizeTrialId(sub.trialId) !== c.trial_id ||
    JSON.stringify(submitted) !== JSON.stringify(c.prompts.map(ordered))
  )
    throw Error(
      'Check the contributor, trial, version and questions. This file does not match this handoff.',
    )
  return {
    mode: 'manual',
    trialId: c.trial_id,
    username: c.username,
    at: sub.submittedAt,
    count: c.prompts.length,
    submissionId: sub.id,
    version: sub.version,
    hash: await hashRelease(c),
  }
}
