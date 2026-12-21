import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  confirmPlanAnswer,
  planModel,
  planSubmission,
  previewPlanAnswer,
  type PlanStatus,
} from '../src/harborPlan'

const model = 'fictional'
const initial: PlanStatus = {
  supportsHarborReceipts: true,
  kind: 'chatgpt',
  ready: true,
  host: 'api.openai.com',
  models: { answer: model },
  plan: { active: 'account-a', email: 'example@example.invalid', profiles: [], granted: true },
}
const question = {
  id: 'P-019',
  question_type: 'derivation_required',
  question: 'Compute the fictional sum.',
  design_element: 'Other',
  output: { dimensions: { inputs_used: null, method: null, calculated_value: null } },
}
const fields = { inputs_used: '1 and 2', method: 'addition', calculated_value: '3' }
const code = 'print(1+2)'
const instruction = (q: object) =>
  '## Evaluation question\n' +
  JSON.stringify({ prompt: [q] }) +
  '\n\n## Required output files\nReply in JSON.\n\n## Input document\nOne and two.'
const control = { requestHash: 'delivery-c', instruction: instruction(question) }
const skill = { ...control, requestHash: 'delivery-s', skillText: 'Recheck the sum.' }

function mock(value: object = { ...fields, code }) {
  const state = { current: initial, paths: [] as string[], fail: false }
  async function request<T>(path: string, body?: object): Promise<T> {
    state.paths.push(path)
    if (path === 'status') return state.current as T
    const { operation, payload, ticket, confirm } = body as {
      operation: string
      payload: { stage: string; content: string }
      ticket?: string
      confirm?: boolean
    }
    assert.equal(operation, 'solver')
    assert.equal(payload.stage, 'single')
    assert.doesNotMatch(JSON.stringify(body), /delivery-|account-a|example.invalid|private/)
    const id = JSON.parse(payload.content).skillText ? 's' : 'c'
    const requestHash = 'request-' + id
    if (path === 'preview') {
      assert.equal(confirm, undefined)
      return {
        operation,
        model,
        requestHash,
        system: 'Public only',
        schema: {},
        ticket: 'ticket-' + id,
        content: payload.content,
        status: state.current,
      } as T
    }
    assert.equal(path, 'run')
    assert.equal(ticket, 'ticket-' + id)
    assert.equal(confirm, true)
    if (state.fail) throw Error('Mock failure')
    return {
      value,
      receipt: {
        id,
        operation,
        requestHash,
        status: 'completed',
        billing: 'chatgpt',
        host: initial.host,
        model: model + '-v1',
        requestedModel: model,
      },
    } as T
  }
  return { request, state }
}

test('one public preview and confirmed call per arm preserve the skeleton and local delivery IDs', async () => {
  const { request, state } = mock()
  const input = { ...control, hidden: 'private' }
  const c = await previewPlanAnswer(request, initial, model, 'control', input)
  const s = await previewPlanAnswer(request, initial, model, 'skill', skill)
  assert.deepEqual(state.paths, ['preview', 'preview'])
  assert.equal(c.content, JSON.stringify({ instruction: control.instruction }))
  assert.equal(
    s.content,
    JSON.stringify({ instruction: skill.instruction, skillText: skill.skillText }),
  )
  const a = await confirmPlanAnswer(request, initial, model, 'control', input, c, () => true)
  const b = await confirmPlanAnswer(request, initial, model, 'skill', skill, s, () => true)
  const output = { output: [{ ...question, output: { dimensions: fields } }] }
  assert.deepEqual(planSubmission({ control: a, skill: b }), {
    receiptIds: { control: 'c', skill: 's' },
    answers: {
      control: { requestHash: control.requestHash, output, code },
      skill: { requestHash: skill.requestHash, output, code },
    },
  })
  assert.equal(planSubmission({ control: a }), null)
  assert.equal(planSubmission({ control: a, skill: a }), null)
  assert.equal(planSubmission({ control: a, skill: { ...b, model: 'other' } }), null)
  assert.deepEqual(state.paths, ['preview', 'preview', 'status', 'run', 'status', 'run'])
})

test('extraction replies keep their flat output shape', async () => {
  const q = { ...question, question_type: 'extraction_only', output: { extracted_value: null } }
  const input = { ...control, instruction: instruction(q) }
  const { request } = mock({ extracted_value: 'One', code })
  const p = await previewPlanAnswer(request, initial, model, 'control', input)
  const a = await confirmPlanAnswer(request, initial, model, 'control', input, p, () => true)
  assert.deepEqual(a.response.output.output, [{ ...q, output: { extracted_value: 'One' } }])
})

test('changed account, billing, endpoint, model, time window or packet prevents sending', async () => {
  const { request, state } = mock()
  assert.equal(planModel(undefined), '')
  assert.equal(planModel({ ...initial, supportsHarborReceipts: undefined }), '')
  await assert.rejects(previewPlanAnswer(request, initial, 'different', 'control', control))
  await assert.rejects(previewPlanAnswer(request, initial, model, 'control', skill))
  await assert.rejects(previewPlanAnswer(request, initial, model, 'skill', control))
  assert.deepEqual(state.paths, [])
  const p = await previewPlanAnswer(request, initial, model, 'control', control)
  await assert.rejects(confirmPlanAnswer(request, initial, model, 'skill', skill, p, () => true))
  await assert.rejects(
    confirmPlanAnswer(request, initial, model, 'control', control, p, () => false),
  )
  for (const change of [
    { ready: false },
    { kind: 'openai' },
    { host: 'other.invalid' },
    { models: { answer: 'other' } },
    { plan: { ...initial.plan!, active: 'b' } },
    { plan: { ...initial.plan!, email: 'other@example.invalid' } },
    { plan: { ...initial.plan!, granted: false } },
  ]) {
    state.current = { ...initial, ...change }
    await assert.rejects(previewPlanAnswer(request, initial, model, 'control', control))
    await assert.rejects(
      confirmPlanAnswer(request, initial, model, 'control', control, p, () => true),
    )
  }
  assert.equal(state.paths.includes('run'), false)
})

test('failed model requests are never retried automatically', async () => {
  const { request, state } = mock()
  state.fail = true
  const p = await previewPlanAnswer(request, initial, model, 'control', control)
  await assert.rejects(
    confirmPlanAnswer(request, initial, model, 'control', control, p, () => true),
  )
  assert.deepEqual(state.paths, ['preview', 'status', 'run'])
})
