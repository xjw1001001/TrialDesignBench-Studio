// Pure browser/Node ESM. No environment, disk, skill, tool or model SDK access.
import recipe from './stages.json' with { type: 'json' }

export const version = recipe.version
export const stages = Object.freeze(
  recipe.steps.map(({ stage, label }) => Object.freeze({ stage, label })),
)
const requireThat = (ok, message) => {
  if (!ok) throw new Error(message)
}
const isText = (x) => typeof x === 'string' && !!x.trim() && !x.includes('\0')
function keys(value, names) {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === names.length &&
    names.every((n) => Object.hasOwn(value, n))
  )
}

export async function hash(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value))
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (n) =>
    n.toString(16).padStart(2, '0'),
  ).join('')
}

export function publicQuestion(
  text,
  { id = 'P-001', kind = 'derivation_required', element = 'Others' } = {},
) {
  requireThat(
    typeof id === 'string' &&
      /^P-\d{3}$/.test(id) &&
      id !== 'P-000' &&
      ['derivation_required', 'extraction_only'].includes(kind) &&
      isText(text) &&
      text.length <= 16000 &&
      isText(element) &&
      element.length <= 200,
    'Check the public question, type and identifier.',
  )
  return {
    id,
    design_element: element,
    question: text,
    question_type: kind,
    output:
      kind === 'extraction_only'
        ? { extracted_value: null }
        : { dimensions: { inputs_used: null, method: null, calculated_value: null } },
  }
}

function validateInput(input) {
  requireThat(
    keys(input, ['question', 'pages']),
    'Supply only a public question and physical pages.',
  )
  const { question: q, pages } = input
  requireThat(
    keys(q, ['id', 'design_element', 'question', 'question_type', 'output']),
    'Use the empty public question skeleton. Remove private fields.',
  )
  const safe = publicQuestion(q.question, {
    id: q.id,
    kind: q.question_type,
    element: q.design_element,
  })
  function empty(x, y) {
    return y === null
      ? x === null
      : keys(x, Object.keys(y)) && Object.keys(y).every((k) => empty(x[k], y[k]))
  }
  requireThat(empty(q.output, safe.output), 'The public answer fields must be empty.')
  requireThat(
    Array.isArray(pages) &&
      pages.length <= 800 &&
      pages.some(isText) &&
      pages.every((p) => typeof p === 'string' && !p.includes('\0')) &&
      pages.reduce((n, p) => n + p.length, 0) <= 4e6,
    'Choose a text protocol with up to 800 pages and four million characters.',
  )
  return { question: safe, pages: [...pages] }
}

// Local term ranking over every physical page, independent of editor-selected evidence.
const skip = new Set(
  'and are the for from with were what that not this which how any use was state all report per its will who both their your results planned study trial'.split(
    ' ',
  ),
)
function terms(text) {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter((t) => t.length > 1 && !skip.has(t))
    .map((t) => t.replace(/(ing|ed|s)$/u, ''))
}
function rankedPages(pages, query) {
  const vocab = [...new Set(terms(query))].slice(0, 160)
  const weights = new Map(vocab.map((k) => [k, 0]))
  const docs = pages.map((text, i) => {
    const words = terms(text),
      hits = new Map()
    for (const t of words) if (weights.has(t)) hits.set(t, (hits.get(t) || 0) + 1)
    for (const t of hits.keys()) weights.set(t, weights.get(t) + 1)
    return { page: i + 1, text, hits, length: words.length }
  })
  const avg = docs.reduce((sum, p) => sum + p.length, 0) / docs.length || 1
  for (const d of docs) {
    d.score = 0
    for (const [t, tf] of d.hits) {
      const idf = Math.log(1 + (docs.length - weights.get(t) + 0.5) / (weights.get(t) + 0.5))
      d.score += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * d.length) / avg))
    }
  }
  return docs.filter((d) => isText(d.text)).sort((a, b) => b.score - a.score || a.page - b.page)
}
function pack(ranking, limit) {
  const out = []
  for (const p of ranking) {
    if (limit < 280 || out.length >= 45) break
    const text = p.text.slice(0, Math.min(6400, limit))
    out.push({ page: p.page, text })
    limit -= text.length
  }
  return out
}
const evidencePages = (ranking, value) => {
  const cited = new Set((value.pages.match(/\d+/g) || []).map(Number))
  return [...ranking.filter((p) => cited.has(p.page)), ...ranking.filter((p) => !cited.has(p.page))]
}
function fieldsFor(step, q) {
  return step.fields.length
    ? step.fields
    : recipe[q.question_type === 'extraction_only' ? 'extraction' : 'derivation']
}
function response(value, fields) {
  requireThat(
    keys(value, fields) &&
      fields.every((k) => isText(value[k]) && value[k].length <= (k === 'code' ? 16000 : 5000)),
    'The response does not match the required nonempty text fields. No checkpoint was advanced.',
  )
  return Object.fromEntries(fields.map((k) => [k, value[k]]))
}

export function formatRequest(stage, input) {
  const step = recipe.steps.find((r) => r.stage === stage)
  requireThat(step && keys(input, step.input), 'Invalid public stage data.')
  const fields = fieldsFor(step, input.question)
  const schema = {
    type: 'object',
    properties: Object.fromEntries(fields.map((k) => [k, { type: 'string' }])),
    required: [...fields],
    additionalProperties: false,
  }
  const system = [
    recipe.system,
    step.prompt,
    ...(step.fields.length ? [] : [recipe.solution]),
  ].join('\n')
  return { stage, system, content: JSON.stringify(input), schema }
}

function buildAnswer(q, value) {
  const { code, ...fields } = value
  const output = q.question_type === 'extraction_only' ? fields : { dimensions: fields }
  return { output: { output: [{ ...q, output }] }, code }
}

// The only way to advance is to validate a reply to the current immutable request.
export async function createSolver(input, { model, checkpoint } = {}) {
  requireThat(isText(model) && model.length <= 200, 'Select one API model for all six requests.')
  const { question, pages } = validateInput(input)
  const protocolHash = await hash(pages)
  const binding = await hash([version, model, question, protocolHash, recipe])
  const values = {},
    calls = [],
    seen = new Set()
  let ranking,
    active = false
  function request() {
    const step = recipe.steps[calls.length]
    if (!step) return null
    const data = { question }
    if (step.input.includes('source')) {
      ranking ??= pack(
        rankedPages(pages, question.question + ' ' + values.plan.search_terms),
        32000,
      )
      data.source = values.evidence ? pack(evidencePages(ranking, values.evidence), 13500) : ranking
    }
    const body = Object.fromEntries(step.input.map((k) => [k, data[k] ?? values[k]]))
    return formatRequest(step.stage, body)
  }
  const save = () => structuredClone({ binding, values, calls })
  const trace = () =>
    structuredClone({
      version,
      protocolHash,
      model,
      calls,
      sourcePages: [...seen].sort((a, b) => a - b),
    })
  async function accept(req, reply, previous) {
    const step = recipe.steps[calls.length]
    const value = response(reply?.value, fieldsFor(step, question))
    const actual = reply.model || model
    requireThat(
      isText(actual) && actual.length <= 200 && (!calls.length || calls[0].model === actual),
      'The API model changed during this attempt.',
    )
    const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null)
    const rec = {
      stage: step.stage,
      model: actual,
      requestHash: await hash([model, req]),
      responseHash: await hash(value),
      inputTokens: count(reply.inputTokens),
      outputTokens: count(reply.outputTokens),
    }
    if (previous)
      requireThat(
        keys(previous, Object.keys(rec)) && Object.keys(rec).every((k) => rec[k] === previous[k]),
        'Checkpoint does not match its inputs or response.',
      )
    for (const item of JSON.parse(req.content).source || []) seen.add(item.page)
    values[step.stage] = value
    calls.push(rec)
  }
  if (checkpoint) {
    requireThat(
      keys(checkpoint, ['binding', 'values', 'calls']) &&
        checkpoint.binding === binding &&
        Array.isArray(checkpoint.calls) &&
        checkpoint.calls.length <= 6 &&
        keys(
          checkpoint.values,
          stages.slice(0, checkpoint.calls.length).map((s) => s.stage),
        ),
      'Wrong question, protocol, workflow version or model for this checkpoint.',
    )
    for (const call of checkpoint.calls)
      await accept(request(), { ...call, value: checkpoint.values[call.stage] }, call)
  }
  return Object.freeze({
    preview: request,
    checkpoint: save,
    trace,
    result: () =>
      values.final ? { answer: buildAnswer({ ...question }, values.final), trace: trace() } : null,
    async advance(provider, confirm) {
      requireThat(!active && calls.length < 6, 'This attempt is busy or complete.')
      active = true
      try {
        const req = request()
        requireThat(
          typeof confirm === 'function' && (await confirm(structuredClone(req))) === true,
          'Request not confirmed.',
        )
        const reply = await provider(structuredClone(req))
        await accept(req, reply)
        return save()
      } finally {
        active = false
      }
    },
  })
}

export async function solve(input, { model, provider, confirm, onCheckpoint, checkpoint }) {
  const session = await createSolver(input, { model, checkpoint })
  while (session.preview()) {
    await session.advance(provider, confirm)
    await onCheckpoint?.(session.checkpoint())
  }
  return session.result()
}
