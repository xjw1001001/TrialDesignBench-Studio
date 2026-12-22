import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import { createSolverServer } from '../serve.mjs'
import { publicQuestion, solve } from '../index.js'

const model = 'mock'
const key = 'synthetic-secret'
const env = { SOLVER_MODEL: model, SOLVER_BASE_URL: 'https://test.invalid/v1/', SOLVER_API_KEY: key }
const question = publicQuestion('How many sample items are in both boxes?')
const body = { model, stage: 'plan', content: JSON.stringify({ question }), confirm: true }

async function setup(t, request) {
  const app = createSolverServer({ env, request })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  t.after(() => app.close())
  const origin = 'http://127.0.0.1:' + app.address().port
  const post = (data, headers = {}) => fetch(origin + '/api/complete', {
    method: 'POST', body: JSON.stringify(data),
    headers: { origin, 'X-Solver-Client': 'local', 'Content-Type': 'application/json', ...headers },
  })
  return { origin, post }
}

test('serves only public assets, keeps credentials private and completes six fixed calls', async t => {
  const calls = []
  const { origin, post } = await setup(t, async (target, options) => {
    assert.equal(target, 'https://test.invalid/v1/chat/completions')
    assert.equal(options.headers.Authorization, 'Bearer ' + key)
    assert.equal(options.redirect, 'error')
    const task = JSON.parse(options.body)
    assert.equal(task.stream, false)
    assert.equal(task.model, model)
    assert.deepEqual(task.messages.map(m => m.role), ['system', 'user'])
    const { name, strict, schema } = task.response_format.json_schema
    assert.equal(strict, true)
    calls.push(name)
    const value = Object.fromEntries(schema.required.map(k => [k, k === 'pages' ? '1' : 'fiction']))
    return Response.json({ model, usage: { prompt_tokens: 22, completion_tokens: 11 },
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(value) } }] })
  })
  assert.deepEqual(await (await fetch(origin + '/api/config')).json(), { model, host: 'test.invalid' })
  for (const path of ['/index.js', '/stages.json', '/pdf.mjs', '/pdf.worker.mjs', '/serve.mjs', '/package.json']) {
    const reply = await fetch(origin + path)
    assert.equal(reply.status, ['/serve.mjs', '/package.json'].includes(path) ? 404 : 200)
    await reply.body.cancel()
  }
  const result = await solve({ question, pages: ['One box has two items. Another has three.'] }, {
    model, confirm: () => true,
    provider: async ({ stage, content }) => {
      const res = await post({ model, stage, content, confirm: true })
      assert.equal(res.status, 200)
      return res.json()
    },
  })
  assert.deepEqual(calls, ['plan', 'evidence', 'method', 'draft', 'audit', 'final'])
  assert.equal(result.trace.calls[5].inputTokens, 22)
  assert.equal(result.trace.calls[5].outputTokens, 11)
})

test('rejects cross-origin requests, unconfirmed calls and injected private fields before sending', async t => {
  let sent = false
  const { post } = await setup(t, () => { sent = true })
  for (const headers of [{ origin: 'https://other.invalid' }, { origin: '' }, { 'X-Solver-Client': '' }])
    assert.equal((await post(body, headers)).status, 403)
  for (const change of [{ confirm: false }, { stage: 'arbitrary' }, { model: 'other' },
    { system: 'injected system' }, { content: JSON.stringify({ question: { ...question, rubric: 'private' } }) }])
    assert.equal((await post({ ...body, ...change })).status, 422)
  assert.equal(sent, false)
})

test('reports local fields without retrying and respects the selected recipe', async t => {
  let sent = 0
  const { post } = await setup(t, async () => {
    sent++
    const value = { requirements: 'Count items.', search_terms: '' }
    return Response.json({ model, choices: [
      { finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify(value) } },
    ] })
  })
  const res = await post({ ...body, version: '1.1.0' })
  assert.equal(res.status, 200)
  const received = await res.json()
  assert.deepEqual(received.fallback, ['search_terms'])
  assert.equal(received.value.search_terms, 'How, many, sample, items, are, in, both, boxes')
  assert.equal((await post({ ...body, version: '1.0.0' })).status, 502)
  assert.equal((await post({ ...body, version: '9.0.0' })).status, 422)
  assert.equal(sent, 2)
})

test('rejects insecure endpoints and redacts provider failures', async t => {
  for (const url of ['http://provider.invalid', 'https://user:password@provider.invalid', 'https://test.invalid/?key=secret'])
    assert.throws(() => createSolverServer({ env: { SOLVER_BASE_URL: url } }))
  const { post } = await setup(t, async () => { throw Error(key) })
  const reply = await post(body)
  assert.equal(reply.status, 502)
  assert.ok(!(await reply.text()).includes(key))
})
