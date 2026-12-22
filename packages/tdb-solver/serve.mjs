// Standalone loopback client. Only this server sees provider credentials.
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { isDeepStrictEqual } from 'node:util'
import { pathToFileURL } from 'node:url'
import { checkedReply, formatRequest, publicQuestion } from './index.js'
import recipe from './stages.json' with { type: 'json' }

const assets = new Map([
  ...[
    'index.html',
    'app.js',
    'web.js',
    'index.js',
    'figures.js',
    'stages.json',
    'stages-v1.json',
  ].map((name) => ['/' + name, new URL(name, import.meta.url)]),
  ...['pdf.mjs', 'pdf.worker.mjs'].map((name) => [
    '/' + name,
    new URL(import.meta.resolve('pdfjs-dist/build/' + name)),
  ]),
])
assets.set('/', assets.get('/index.html'))

async function readJSON(stream) {
  let size = 0
  const chunks = []
  for await (const part of stream) {
    if ((size += part.length) > 1024 * 1024) throw Error('Oversized body')
    chunks.push(part)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

const keys = (x, fields) =>
  x &&
  typeof x === 'object' &&
  !Array.isArray(x) &&
  Object.keys(x).length === fields.length &&
  fields.every((k) => Object.hasOwn(x, k))
const text = (x) => typeof x === 'string' && x.trim() && !x.includes('\0')

function prepare(body, model) {
  if (
    !(
      keys(body, ['stage', 'content', 'confirm', 'model']) ||
      keys(body, ['stage', 'content', 'confirm', 'model', 'version'])
    ) ||
    body.confirm !== true ||
    body.model !== model ||
    !text(body.content)
  )
    throw Error('Unconfirmed request')
  const input = JSON.parse(body.content)
  const request = formatRequest(body.stage, input, body.version)
  const q = input.question
  const empty = publicQuestion(q.question, {
    id: q.id,
    element: q.design_element,
    kind: q.question_type,
  })
  if (!isDeepStrictEqual(q, empty)) throw Error('Public skeleton required')
  // Reject nested extras as well as unexpected stage inputs.
  for (const [k, value] of Object.entries(input)) {
    if (k === 'question') continue
    if (k === 'source') {
      if (
        !Array.isArray(value) ||
        !value.length ||
        value.length > 45 ||
        !value.every(
          (p) =>
            keys(p, ['page', 'text']) &&
            Number.isInteger(p.page) &&
            p.page > 0 &&
            p.page <= 800 &&
            typeof p.text === 'string' &&
            p.text.length <= 6400,
        )
      )
        throw Error('Invalid source')
    } else {
      const fields = recipe.steps.find((step) => step.stage === k).fields
      const expected = fields.length
        ? fields
        : recipe[q.question_type === 'extraction_only' ? 'extraction' : 'derivation']
      if (!keys(value, expected) || !expected.every((f) => text(value[f])))
        throw Error('Invalid checkpoint')
    }
  }
  return request
}

export function createSolverServer({ env = process.env, request = fetch } = {}) {
  const model = env.SOLVER_MODEL || 'Qwen3-8B-Q4_K_M'
  const key = env.SOLVER_API_KEY || ''
  let url
  try {
    url = new URL(env.SOLVER_BASE_URL || 'http://127.0.0.1:18944/v1')
  } catch {
    throw Error('Invalid SOLVER_BASE_URL')
  }
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !text(model) ||
    (key && (model.includes(key) || url.host.includes(key)))
  )
    throw Error('Invalid provider configuration')
  url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions'

  async function complete(task) {
    const { stage, system, content, schema } = task
    const reply = await request(url.href, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(120000),
      headers: {
        'Content-Type': 'application/json',
        ...(key ? { Authorization: 'Bearer ' + key } : {}),
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content },
        ],
        stream: false,
        max_tokens: 4096,
        response_format: {
          type: 'json_schema',
          json_schema: { name: stage, strict: true, schema },
        },
      }),
    })
    if (!reply.ok) throw Error('Provider rejected the request')
    const result = await readJSON(reply.body)
    const choice = result.choices[0]
    const message = choice.message
    if (
      result.error ||
      result.choices.length !== 1 ||
      choice.finish_reason !== 'stop' ||
      message.role !== 'assistant' ||
      message.refusal ||
      message.tool_calls ||
      message.function_call
    )
      throw Error('Incomplete answer')
    const checked = checkedReply(task, { value: JSON.parse(message.content) })
    const actual = result.model || model
    if (
      !text(actual) ||
      (key && [actual, ...Object.values(checked.value)].some((x) => x.includes(key)))
    )
      throw Error('Invalid answer')
    const tokens = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null)
    return {
      ...checked,
      model: actual,
      inputTokens: tokens(result.usage?.prompt_tokens),
      outputTokens: tokens(result.usage?.completion_tokens),
    }
  }

  return createServer(async (req, res) => {
    const send = (status, data, type = 'application/json') => {
      res.writeHead(status, {
        'Content-Type': type + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-origin',
      })
      res.end(Buffer.isBuffer(data) ? data : JSON.stringify(data))
    }
    const host = req.headers.host
    if (
      !['127.0.0.1', 'localhost'].some((name) => host === name + ':' + req.socket.localPort) ||
      (req.headers.origin && req.headers.origin !== 'http://' + host)
    )
      return send(403, { detail: 'Open the local solver in this browser.' })
    if (req.method === 'GET' && req.url === '/api/config')
      return send(200, { model, host: url.host })
    if (req.method === 'GET' && assets.has(req.url)) {
      const file = assets.get(req.url)
      const mime = file.href.endsWith('.html')
        ? 'text/html'
        : file.href.endsWith('.json')
          ? 'application/json'
          : 'text/javascript'
      try {
        return send(200, await readFile(file), mime)
      } catch {
        /* missing static asset */
      }
    }
    if (req.method !== 'POST' || req.url !== '/api/complete')
      return send(404, { detail: 'Not found.' })
    if (
      req.headers.origin !== 'http://' + host ||
      req.headers['x-solver-client'] !== 'local' ||
      req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json'
    )
      return send(403, { detail: 'Confirm this request from the local solver.' })
    let task
    try {
      task = prepare(await readJSON(req), model)
    } catch {
      return send(422, { detail: 'Check the public question, step, model and confirmation.' })
    }
    try {
      return send(200, await complete(task))
    } catch {
      return send(502, {
        detail:
          'The model request failed or returned an invalid answer. Check the provider before retrying.',
      })
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createSolverServer().listen(18945, '127.0.0.1', () =>
    console.log('Protocol solver · http://127.0.0.1:18945/'),
  )
}
