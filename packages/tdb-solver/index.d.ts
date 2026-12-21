export type Stage = 'plan' | 'evidence' | 'method' | 'draft' | 'audit' | 'final'
export type Question = {
  id: string
  design_element: string
  question: string
  question_type: 'derivation_required' | 'extraction_only'
  output: Record<string, unknown>
}
export type SolverInput = { question: Question; pages: string[] }
export type Request = {
  stage: Stage
  system: string
  content: string
  schema: Record<string, unknown>
}
export type Reply = {
  value: Record<string, string>
  model?: string
  inputTokens?: number | null
  outputTokens?: number | null
}
export type Provider = (request: Request) => Promise<Reply>
export type Receipt = {
  stage: Stage
  model: string
  inputTokens: number | null
  outputTokens: number | null
  requestHash: string
  responseHash: string
}
export type Trace = {
  version: '1.0.0'
  model: string
  protocolHash: string
  calls: Receipt[]
  sourcePages: number[]
}
export type Checkpoint = {
  binding: string
  calls: Receipt[]
  values: Partial<Record<Stage, Record<string, string>>>
}
export type Result = { answer: { output: { output: Question[] }; code: string }; trace: Trace }
export type Confirm = (request: Request) => boolean | Promise<boolean>
export type Session = {
  preview(): Request | null
  checkpoint(): Checkpoint
  trace(): Trace
  result(): Result | null
  advance(provider: Provider, confirm: Confirm): Promise<Checkpoint>
}
export const version: '1.0.0'
export const stages: readonly { stage: Stage; label: string }[]
export function publicQuestion(
  text: string,
  options?: { id?: string; kind?: Question['question_type']; element?: string },
): Question
export function formatRequest(stage: Stage, input: Record<string, unknown>): Request
export function hash(value: unknown): Promise<string>
export function createSolver(
  input: SolverInput,
  options: { model: string; checkpoint?: Checkpoint },
): Promise<Session>
export function solve(
  input: SolverInput,
  options: {
    model: string
    provider: Provider
    confirm: Confirm
    onCheckpoint?: (checkpoint: Checkpoint) => void | Promise<void>
    checkpoint?: Checkpoint
  },
): Promise<Result>
