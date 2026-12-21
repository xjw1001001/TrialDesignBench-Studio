import type { Arm, Both, HarborAnswer, HarborAnswerReceipt, HarborView } from './harbor'

type Packet = NonNullable<HarborView['solvers']>[Arm]
type Request = <T>(path: string, body?: object) => Promise<T>
export type PlanStatus = {
  supportsHarborReceipts?: boolean
  kind: string
  ready: boolean
  host: string
  models: { answer: string }
  plan?: {
    active: string
    granted: boolean
    email?: string
    profiles: { id: string; label: string }[]
  }
}
export type PlanPreview = {
  operation: string
  ticket: string
  requestHash: string
  model: string
  system: string
  content: string
  schema: object
  status: PlanStatus
}
type Reply = {
  value: Record<string, string>
  receipt: HarborAnswerReceipt & { id: string; host: string; operation: string; status: string }
}
export type PlanAnswer = {
  response: HarborAnswer & { requestHash: string }
  receiptId: string
  model: string
}

export function planModel(s?: PlanStatus) {
  if (!s?.supportsHarborReceipts || !s.ready || s.kind !== 'chatgpt' || s.host !== 'api.openai.com')
    return ''
  return s.plan?.active && s.plan.granted ? s.models.answer : ''
}

function checkConnection(initial: PlanStatus, current: PlanStatus, model: string) {
  if (
    !model ||
    planModel(initial) !== model ||
    planModel(current) !== model ||
    initial.plan?.active !== current.plan?.active ||
    initial.plan?.email !== current.plan?.email
  )
    throw Error('ChatGPT connection or model changed. Check AI settings before continuing.')
}

// Supply only the two public fields. The Harbor delivery hash stays local.
function task(arm: Arm, packet: Packet) {
  const { instruction, skillText } = packet
  if (
    !instruction ||
    !packet.requestHash ||
    (arm === 'skill' ? !skillText : skillText !== undefined)
  )
    throw Error('The public packet does not match this arm.')
  const content = JSON.stringify(arm === 'skill' ? { instruction, skillText } : { instruction })
  return { operation: 'solver', payload: { stage: 'single', content } }
}

export async function previewPlanAnswer(
  request: Request,
  initial: PlanStatus,
  model: string,
  arm: Arm,
  packet: Packet,
) {
  checkConnection(initial, initial, model)
  const body = task(arm, packet)
  const p = await request<PlanPreview>('preview', body)
  checkConnection(initial, p.status, model)
  if (
    !p.ticket ||
    !p.requestHash ||
    p.operation !== body.operation ||
    p.model !== model ||
    p.content !== body.payload.content ||
    !p.system ||
    !p.schema
  )
    throw Error('The preview does not match this public packet.')
  return p
}

function wrap(packet: Packet, value: Reply['value']) {
  const rest = packet.instruction.split('## Evaluation question\n')[1]
  const form = rest?.split(/\n\n## (?:Required output files|Output)\n/)[0]
  const question = form && JSON.parse(form).prompt?.[0]
  const { code, ...fields } = value
  const extraction = question?.question_type === 'extraction_only'
  const keys = extraction ? ['extracted_value'] : ['inputs_used', 'method', 'calculated_value']
  if (
    (!extraction && question?.question_type !== 'derivation_required') ||
    !code?.trim() ||
    Object.keys(fields).length !== keys.length ||
    keys.some((k) => !fields[k]?.trim())
  )
    throw Error('The response does not match the public answer format.')
  const output = extraction ? fields : { dimensions: fields }
  return { requestHash: packet.requestHash, output: { output: [{ ...question, output }] }, code }
}

export async function confirmPlanAnswer(
  request: Request,
  initial: PlanStatus,
  model: string,
  arm: Arm,
  packet: Packet,
  preview: PlanPreview,
  active: () => boolean,
): Promise<PlanAnswer> {
  const body = task(arm, packet)
  checkConnection(initial, preview.status, model)
  if (preview.model !== model || preview.content !== body.payload.content || !preview.ticket)
    throw Error('Review a fresh preview of this packet.')
  checkConnection(initial, await request<PlanStatus>('status'), model)
  if (!active()) throw Error('The answer window has closed.')
  const { value, receipt } = await request<Reply>('run', {
    ...body,
    ticket: preview.ticket,
    confirm: true,
  })
  if (
    !receipt.id ||
    receipt.operation !== body.operation ||
    receipt.status !== 'completed' ||
    receipt.billing !== 'chatgpt' ||
    receipt.host !== initial.host ||
    receipt.requestedModel !== model ||
    !receipt.model ||
    receipt.requestHash !== preview.requestHash
  )
    throw Error('The response does not match the confirmed ChatGPT request. Check AI usage.')
  return { response: wrap(packet, value), receiptId: receipt.id, model: receipt.model }
}

export function planSubmission(saved: Partial<Both<PlanAnswer>>) {
  const { control, skill } = saved
  if (!control || !skill || control.model !== skill.model || control.receiptId === skill.receiptId)
    return null
  return {
    answers: { control: control.response, skill: skill.response },
    receiptIds: { control: control.receiptId, skill: skill.receiptId },
  }
}
