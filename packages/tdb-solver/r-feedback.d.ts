import type { Checkpoint, Request, Result, Reply, SolverInput } from './index.js'

export const feedbackVersion: 'r-feedback-1'
export type ExecutionReceipt = {
  status: string
  promptId: string
  answerHash: string
  codeHash: string
  stdout: string
}
export type RevisionRequest = Omit<Request, 'stage'> & { stage: 'single' }
export type RevisionTrace = {
  version: typeof feedbackVersion
  baseVersion: '1.1.0'
  model: string
  requestedModel: string
  checkpointHash: string
  answerHash: string
  codeHash: string
  stdoutHash: string
  requestHash: string
  responseHash: string
  revisedHash: string
  echoedCodeIdentical: boolean
  sourcePages: number[]
}
export function prepareRFeedback(
  input: SolverInput,
  options: {
    model: string
    checkpoint: Checkpoint
    execute: (answer: Result['answer']) => Promise<ExecutionReceipt>
  },
): Promise<{
  preview(): RevisionRequest
  revise(
    provider: (request: RevisionRequest) => Promise<Reply & { model: string }>,
    confirm: (request: RevisionRequest) => boolean | Promise<boolean>,
  ): Promise<{ answer: Result['answer']; trace: RevisionTrace }>
}>
