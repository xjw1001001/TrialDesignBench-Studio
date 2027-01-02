import type { HarborAnswer, HarborContract, HarborReplay, HarborScore } from './harbor'

export type SolverTrace = {
  version: '1.0.0' | '1.1.0'
  protocolHash: string
  model: string
  calls: {
    fallback?: ('requirements' | 'search_terms' | 'formulas')[]
    stage: 'plan' | 'evidence' | 'method' | 'draft' | 'audit' | 'final'
    requestHash: string
    responseHash: string
    inputTokens: number | null
    outputTokens: number | null
    model: string
  }[]
  sourcePages: number[]
}

export type SolverAttempt = HarborContract & {
  id: string
  pairId: string
  taskHash: string
  protocolHash: string
  rubricHash: string
  status: 'running' | 'replayed' | 'scored' | 'failed'
  created: string
  answer: HarborAnswer
  trace: SolverTrace
  replay?: HarborReplay & {
    harborVersion: string
    image: string
    imageId: string
    codeHash: string
    answerHash: string
  }
  score?: HarborScore
  message?: string
}
