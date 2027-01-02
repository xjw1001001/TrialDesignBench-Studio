import type { Question } from './types'
import type { ScoresV2, Verdict } from './calibration'
export type HarborView = {
  pair: HarborPair
  instruction?: string
  skillText?: string
  answerDeadline?: string
  solvers?: Both<{ instruction: string; skillText?: string; requestHash: string }>
  packets?: { requestHash: string; system: string; content: unknown; schema: unknown }[]
}
export async function harborAction(action: string, body: object): Promise<HarborView> {
  const response = await fetch('/api/harbor/' + action, {
    method: 'POST',
    mode: 'same-origin',
    redirect: 'error',
    headers: { 'X-Studio-Client': 'local', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.pair)
    throw Error(
      typeof result?.detail === 'string'
        ? result.detail
        : 'Check Studio and the Harbor runner, then retry.',
    )
  return result
}
export type Arm = 'control' | 'skill'
export type Both<T> = Record<Arm, T>
export type HarborAnswer = { output: { output: unknown[] }; code: string }
export type HarborAnswerReceipt = {
  model: string
  requestedModel: string
  billing: string
  inputTokens: number | null
  outputTokens: number | null
  requestHash: string
}
export type HarborReplay = {
  reward: number | null
  status: 'passed' | 'failed' | 'error'
  trialId: string
  stdout: string
  reason: string
  skillHash: string | null
}
// Legacy v1 replay checkpoints did not carry a policy or contract digest.
export type HarborContract = { scoringVersion?: '2'; contractHash?: string }
export type HarborScore = Partial<Pick<ScoresV2,
  'schemaVersion' | 'packageVersion' | 'revision' | 'weights' | 'rubricPenalty'
>> & {
  version: string
  contractHash?: string
  penalty?: number
  counts?: Record<Verdict, number>
  mean: number
  earned: number
  possible: number
  dimensions: Record<string, number>
  requestHash: string
  criteria: {
    id: string
    criterionId: string
    question: string
    text: string
    importance: 'High' | 'Medium' | 'Low'
    scoring?: 'Add' | 'Deduct'
    dimension: string
    verdict: 'pass' | 'fail' | 'unclear'
    rationale: string
    evidence: string
    rubricIndex: number
    criterionIndex: number
  }[]
}
export type HarborPair = HarborContract & {
  id: string
  trialId: string
  decisionId: string
  questionId: string
  revision: number
  promptId: string
  prompt: string
  taskHash: string
  rubricHash: string
  skillHash: string
  skillName: string
  model: string
  judge: string
  created: string
  updated: string
  status: 'prepared' | 'answered' | 'replayed' | 'failed' | 'scored'
  replay?: Both<HarborReplay> & { harborVersion: string; image: string; imageId: string }
  scores?: Both<HarborScore>
  answers?: Both<HarborAnswer>
  answerReceipts?: Both<HarborAnswerReceipt>
  question: Question
  protocolHash: string
  message?: string
}
