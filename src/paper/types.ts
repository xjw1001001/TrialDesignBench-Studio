export type Page = { doc: 'Protocol' | 'SAP'; page: number; text: string }
export type Quote = Omit<Page, 'text'> & { quote: string }
export type PaperItem = {
  id: string
  label: string
  element: string
  prompt: string
  kind: 'extraction_only' | 'derivation_required'
  referenceAnswer: string
  rule: string
  criteria: {
    id: string
    text: string
    scoring?: 'Add' | 'Deduct'
    importance: 'High' | 'Medium' | 'Low'
    dimension: string
    checks: string[]
  }[]
  evidence: Quote[]
}
export type Topic = {
  id: string
  title: string
  rule: string
  element: string
  depends: string[]
  evidence: Quote[]
}
export type Change = { op: string; reason: string; item: PaperItem }
export type Proposal = {
  id: string
  feedback: string
  changes: Change[]
  missing: { element: string; reason: string }[]
}
type Receipt = {
  id: string
  model: string
  time: string
  requestHash: string
  inputTokens?: number
  outputTokens?: number
}
type Artifact<T> = { runId: string; value: T; receipt: Receipt }
export type Verdict = 'pass' | 'fail' | 'unclear'
export type Review = {
  answer?: Artifact<{ answers: { answer: string; code: string }[] }>
  grade?: Artifact<{ verdicts: { id: string; verdict: Verdict; rationale: string }[] }>
  solver?: Artifact<unknown>
  marks?: Record<string, { verdict: Verdict; checks: { verdict: Verdict; rationale: string }[] }>
  score?: number
  earned?: number
  possible?: number
  penalty?: number
  counts?: Record<Verdict | 'error', number>
  finding?: { finding: string; recommendation: string; evidence: Quote[] }
  findingId?: string
  decision?: { owner: string; note: string; criterion: string }
}
export type ModelScreen = {
  id: string
  itemId: string
  owner: string
  at: string
  models: string[]
  keys: string[]
  status: 'pending' | 'check_judging' | 'revise' | 'check_partial' | 'verify_misses' | 'compare' | 'legacy'
  entries: (Pick<Review, 'answer' | 'grade' | 'marks' | 'score'> & {
    model: string
    conclusion?: { passed: number; total: number; status: Verdict }
  })[]
  decision?: { owner: string; note: string; at: string }
}
export type Run = {
  runId: string
  stage: string
  status: string
  error: string
  completed: number
  count: number
  updated: string
  cancelRequested: boolean
  items: { key: string; status: string; receipt?: Receipt }[]
}
export type Version = {
  id: string
  paper: string
  parent: string | null
  number: number
  created: string
  note: string
  owner: string
  count: number
}
export type Edition = Version & {
  scoreChannel?: '2'
  scoreAdapter?: string
  mergedReview?: { itemId: string; source: string; sourceParent: string; answerId: string; gradeId: string }
  pendingDraft?: number[]
  draftGaps?: { element: string; reason: string }[]
  project: string
  trial: string
  items: PaperItem[]
  protocolHash: string
  sources: { Protocol: string; SAP?: string }
  sapIds: string[]
  defaultSap: boolean
  retired: string[]
  baseline: string
  origins: Record<
    string,
    { decisionId: string; questionId: string; revision: number; criterionIds: string[] }
  >
}
export type SavedScore = {
  id: string
  at: string
  owner: string
  mean: number
  policy: {
    scoringVersion: string
    schemaVersion: string
    packageVersion: string | null
    revision: string | null
    weights: Record<string, number>
    adapter: string
  }
  rubricPenalty?: number
  items: { itemId: string; score: number; earned: number; possible: number; penalty?: number;
    counts?: Record<Verdict | 'error', number> }[]
  dimensions: Record<string, number>
}
export type ScoreHistory = {
  status: 'saved' | 'legacy'
  sourceHash: string
  manifestHash?: string
  rubricHash?: string
  original?: SavedScore
  recomputations: SavedScore[]
}
export type Paper = {
  screens?: Record<string, ModelScreen>
  sourceInfo: { doc: 'Protocol' | 'SAP'; pages: number; pdf?: string | null; omitted: number[] }[]
  edition: Edition
  reviews: Record<string, Review>
  proposals: Proposal[]
  history: Run[]
  topics: Topic[]
  score?: { graded: number; mean: number | null; unavailable?: boolean } | null
  scoreHistory?: ScoreHistory
  frozen: boolean
}
export type Stage = {
  stage:
    | 'answer'
    | 'judge'
    | 'solver'
    | 'study_set'
    | 'study_map'
    | 'plan_revision'
    | 'evidence_review'
    | 'screen_answer'
    | 'screen_judge'
  screenId?: string
  ids?: string[]
  feedback?: string
  counts?: number[]
  fresh?: boolean
}
