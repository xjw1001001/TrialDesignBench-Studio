export type Importance = 'High' | 'Medium' | 'Low'
export type Criterion = {
  id: string
  text: string
  importance: Importance
  dimension: string
  scoring: 'Add' | 'Deduct'
}
export type DraftSource = { id: string; model: string; time: string }
export type DecisionLink = {
  id: string
  revision: number
  title: string
  rule: string
  scope: string
  exceptions: string
}
export type Placement = {
  kind: 'new' | 'existing' | 'extend' | 'multiple'
  source: 'manual' | 'local' | 'ai'
  reason: string
  model?: string
}
export type Question = {
  linkedDecisions?: DecisionLink[]
  placement?: Placement
  referenceAnswer?: string
  aiSource?: DraftSource & { evidenceIndex: number | null }
  id: string
  kind: 'extraction_only' | 'derivation_required'
  element: string
  prompt: string
  criteria: Criterion[]
  label: string
}
export type Section = { id: string; section: string; title: string; page: string; text: string }
export type Trial = {
  id: string
  name: string
  title: string
  phase: string
  indication: string
  doi: string
  sourceUrl: string
  publicPdfUrl?: string
  sourceName: string
  sections: Section[]
}
export type Project = { id: string; name: string; description: string; trialIds: string[] }
export type Evidence = { sectionId: string; quote: string; aiSource?: DraftSource }
export type Content = {
  title: string
  scope: string
  rule: string
  exceptions: string
  evidence: Evidence[]
  questions: Question[]
  category: string
}
export type Status = 'draft' | 'review' | 'changes' | 'approved'
export type Revision = { revision: number; content: Content; author: string; submitted: string }
export type Decision = Content & {
  id: string
  projectId: string
  trialId: string
  status: Status
  revision: number
  author: string
  updated: string
  history: Revision[]
}
export type Review = {
  id: string
  decisionId: string
  revision: number
  reviewer: string
  action: 'comment' | 'changes' | 'approved'
  note: string
  target: string
  time: string
}
export type Studio = {
  practice?: boolean
  projects: Project[]
  trials: Trial[]
  decisions: Decision[]
  reviews: Review[]
  calibrations?: import('./calibration').Report[]
  aiAttempts?: import('./aiRuns').Attempt[]
  aiGrades?: import('./aiRuns').Grade[]
  feedback?: import('./feedback').FeedbackEvent[]
}
export type Snapshot = { version: number; data: Studio }
