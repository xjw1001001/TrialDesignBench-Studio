import { normalizeTrialId, parseIntake } from './domain'
import type { Question } from './types'

/** External reviews are historical evidence, never a Studio approval. */
export type ProgressReview = {
  at: string
  reviewer: string
  status: 'pending' | 'reviewed' | 'needs_fix'
  note: string
  stale: boolean
  raw: unknown
}

export type ProgressSubmission = {
  id: string
  trialId: string
  author: string
  version: string
  submittedAt: string
  hash: string
  raw: unknown
  questions: { id: string; question: Question; reviews: ProgressReview[] }[]
  reviews: ProgressReview[]
}

type Row = Record<string, unknown>

function row(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Expected a JSON object in the intake files.')
  return value as Row
}

function required(record: Row, key: string): string {
  const value = record[key]
  if (typeof value !== 'string' || !value.trim()) throw Error('Missing or invalid ' + key + '.')
  return value
}

function optional(record: Row, key: string): string {
  if (!Object.hasOwn(record, key)) return ''
  const value = record[key]
  if (typeof value !== 'string') throw Error('Invalid ' + key + '.')
  return value
}

function timestamp(record: Row, key: string): string {
  const value = required(record, key)
  const date = value.slice(0, 10)
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    throw Error('Invalid timestamp in ' + key + '.')
  return value
}

// Mirror Python json.dumps(..., sort_keys=True, ensure_ascii=False), including its spaces.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(', ') + ']'
  if (value && typeof value === 'object') {
    const data = row(value)
    return (
      '{' +
      Object.keys(data)
        .sort()
        .map((k) => JSON.stringify(k) + ': ' + canonical(data[k]))
        .join(', ') +
      '}'
    )
  }
  if (
    value !== null &&
    typeof value !== 'string' &&
    typeof value !== 'boolean' &&
    !Number.isFinite(value)
  )
    throw Error('Intake files must contain valid JSON.')
  return JSON.stringify(value)
}

async function digest(value: unknown, algorithm: 'SHA-1' | 'SHA-256') {
  const bytes = new TextEncoder().encode(canonical(value))
  const result = new Uint8Array(await crypto.subtle.digest(algorithm, bytes))
  return Array.from(result, (n) => n.toString(16).padStart(2, '0')).join('')
}

// Exact lib/schema.py question_content_hash fields. SHA-1 is only for comparison
// with the intake form's change indicator. Version identity uses SHA-256.
function questionContent(prompt: Row) {
  if (!Array.isArray(prompt.rubrics) || !prompt.rubrics.length)
    throw Error('A submitted prompt needs rubric blocks.')
  return {
    design_element: required(prompt, 'design_element'),
    design_element_other: optional(prompt, 'design_element_other'),
    question: required(prompt, 'question'),
    question_type: required(prompt, 'question_type'),
    rubrics: prompt.rubrics.map((block: unknown) => {
      const r = row(block)
      if (r.artifact !== 'output.json')
        throw Error('Only output.json rubric artifacts are supported.')
      if (!Array.isArray(r.criteria)) throw Error('Invalid rubric criteria.')
      const dimension = optional(r, 'dimension')
      if (required(prompt, 'question_type').trim().toLowerCase() === 'extraction_only' && dimension)
        throw Error('Unexpected extraction rubric dimension.')
      return {
        artifact: r.artifact,
        dimension,
        criteria: r.criteria.map((item: unknown) => {
          const c = row(item)
          return {
            criterion: required(c, 'criterion'),
            importance: required(c, 'importance'),
            scoring: required(c, 'scoring'),
          }
        }),
      }
    }),
  }
}

function* unpack(records: unknown[]): Generator<Row> {
  for (const value of records) {
    if (Array.isArray(value)) {
      yield* unpack(value)
      continue
    }
    const data = row(value)
    if ('submissions' in data || 'reviews' in data) {
      if (Object.keys(data).some((k) => k !== 'submissions' && k !== 'reviews'))
        throw Error('A progress bundle may only contain submissions and reviews arrays.')
      for (const key of ['submissions', 'reviews']) {
        if (!(key in data)) continue
        const group = data[key]
        if (!Array.isArray(group)) throw Error('Expected an array of ' + key + '.')
        yield* unpack(group)
      }
    } else yield data
  }
}

async function readSubmission(raw: Row): Promise<ProgressSubmission> {
  const id = required(raw, 'submissionId')
  const version = required(raw, 'version')
  const submittedAt = timestamp(raw, 'submittedAt')
  const trialId = required(raw, 'trial_id')
  const author = required(raw, 'username')
  const comparison = row(raw.comparison)
  if (
    id.startsWith('submissions/') &&
    id.split('/').length > 2 &&
    !id.endsWith('/' + version + '.json')
  )
    throw Error('Submission ID does not match its version.')
  if (
    'trial_id' in comparison &&
    normalizeTrialId(required(comparison, 'trial_id')) !== normalizeTrialId(trialId)
  )
    throw Error('Conflicting trial identifiers in a submission.')
  if ('username' in comparison && comparison.username !== author)
    throw Error('Conflicting usernames in a submission.')
  if (!Array.isArray(comparison.prompts) || !comparison.prompts.length)
    throw Error('Expected a nonempty comparison.prompts array.')
  const prompts = comparison.prompts.map(row)
  const ids = prompts.map((prompt) => required(prompt, 'id'))
  if (new Set(ids).size !== ids.length) throw Error('Duplicate question ID in one submission.')
  prompts.forEach(questionContent)
  const parsed = parseIntake(prompts)
  const hash = await digest(raw, 'SHA-256')
  const questions = parsed.map((question, index) => {
    const qid = 'intake-' + hash + '-q' + (index + 1)
    question.id = qid
    question.criteria.forEach((c, n) => {
      c.id = qid + '-c' + (n + 1)
    })
    return { id: ids[index], question, reviews: [] }
  })
  return { id, trialId, author, version, submittedAt, hash, raw, questions, reviews: [] }
}

async function attachReview(sub: ProgressSubmission, raw: Row) {
  if ('version' in raw && raw.version !== sub.version)
    throw Error('Review version does not match the submission.')
  if (
    'trial_id' in raw &&
    normalizeTrialId(required(raw, 'trial_id')) !== normalizeTrialId(sub.trialId)
  )
    throw Error('Review trial does not match the submission.')
  if ('username' in raw && raw.username !== sub.author)
    throw Error('Review submission author does not match the submission.')
  const status = raw.status
  if (status !== 'pending' && status !== 'reviewed' && status !== 'needs_fix')
    throw Error('Unrecognized intake review status.')
  const at = timestamp(raw, 'at')
  const reviewer = optional(raw, 'reviewer')
  const note = optional(raw, 'note')
  const id = optional(raw, 'question_id')
  const hash = optional(raw, 'question_hash')
  if (!id) {
    if (hash) throw Error('A question hash requires a question ID.')
    sub.reviews.push({ at, reviewer, status, note, stale: false, raw })
    return
  }
  const index = sub.questions.findIndex((entry) => entry.id === id)
  if (index < 0) throw Error('Review has no matching question in this submission.')
  if (hash && !/^[0-9a-f]{40}$/i.test(hash)) throw Error('Invalid intake question hash.')
  const prompts = row(row(sub.raw).comparison).prompts as Row[]
  const stale =
    !!hash && hash.toLowerCase() !== (await digest(questionContent(prompts[index]), 'SHA-1'))
  sub.questions[index].reviews.push({ at, reviewer, status, note, stale, raw })
}

function chronological(a: string, b: string) {
  return Date.parse(a) - Date.parse(b) || a.localeCompare(b)
}

/** Accept individual files or a bundle in any order. Never join on a DOI or prompt number alone. */
export async function parseProgress(records: unknown[]): Promise<ProgressSubmission[]> {
  const versions = new Map<string, ProgressSubmission>()
  const reviews: Row[] = []
  for (const raw of unpack(records)) {
    if ('comparison' in raw) {
      if ('question_id' in raw || 'question_hash' in raw || 'reviewer' in raw)
        throw Error('Supply the submission and its reviews as separate records.')
      const sub = await readSubmission(raw)
      const existing = versions.get(sub.id)
      if (existing && existing.hash !== sub.hash)
        throw Error('Conflicting content for the same submission ID.')
      versions.set(sub.id, sub)
    } else {
      required(raw, 'submissionId')
      reviews.push(raw)
    }
  }
  for (const raw of reviews) {
    const sub = versions.get(required(raw, 'submissionId'))
    if (!sub)
      throw Error('Review has no matching submission. Include the exact version it references.')
    await attachReview(sub, raw)
  }
  if (!versions.size) throw Error('Include at least one versioned intake submission.')
  const entries = [...versions.values()]
  const byTime = (a: ProgressReview, b: ProgressReview) => chronological(a.at, b.at)
  for (const sub of entries) {
    sub.reviews.sort(byTime)
    for (const item of sub.questions) item.reviews.sort(byTime)
  }
  return entries.sort((a, b) => chronological(a.submittedAt, b.submittedAt))
}
