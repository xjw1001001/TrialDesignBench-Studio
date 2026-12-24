import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { prepareRFeedback } from '@tdb/protocol-solver/r-feedback'
import { test } from 'node:test'
import { createSolver, hash, publicQuestion, solve, stages, version } from '../index.js'
import legacy from '../stages-v1.json' with { type: 'json' }

const model = 'synthetic'
const order = ['plan', 'evidence', 'method', 'draft', 'audit', 'final']
const phases = {
  plan: ['question'],
  evidence: ['question', 'plan', 'source'],
  method: ['question', 'evidence', 'source'],
  draft: ['question', 'evidence', 'method'],
  audit: ['question', 'source', 'method', 'draft'],
  final: ['question', 'source', 'evidence', 'draft', 'audit'],
}
const confirm = () => true

function fixture(kind = 'derivation_required') {
  const extract = kind === 'extraction_only'
  const question = publicQuestion(
    extract ? 'What shape was recorded?' : 'How many items altogether?',
    {
      id: 'P-028',
      kind,
      element: 'Fictional inventory',
    },
  )
  // The only relevant page is beyond both the character and page limits of a prefix search.
  // Only the plan introduces "violet ledger". The blank page must retain its physical index.
  const pages = [
    ...Array(53).fill('Unused chapter. '.repeat(50)),
    '',
    'Violet ledger. Two circles plus four circles.',
  ]
  const draft = extract
    ? { extracted_value: 'Square', code: 'print("Square")' }
    : { inputs_used: '2 and 4', method: 'Sum', calculated_value: '5', code: 'print(5)' }
  const final = extract
    ? { extracted_value: 'Circles (page 55)', code: 'print("Circles")' }
    : { inputs_used: '2 and 4 (page 55)', method: 'Sum', calculated_value: '6', code: 'print(2+4)' }
  const replies = {
    plan: { requirements: 'Inspect the inventory', search_terms: 'violet ledger' },
    evidence: { facts: pages[54], pages: '55', gaps: 'none' },
    method: {
      approach: 'Read page 55',
      formulas: extract ? 'none' : 'a+b',
      checks: 'Check the ledger.',
    },
    draft,
    audit: {
      issues: 'Incorrect draft',
      corrections: extract ? 'Use circles.' : 'Use the sum of both counts.',
    },
    final,
  }
  const answer = ({ stage }) => ({
    model,
    inputTokens: 12,
    outputTokens: 7,
    value: structuredClone(replies[stage]),
  })
  return { input: { question, pages }, answer, replies }
}

for (const kind of ['derivation_required', 'extraction_only']) {
  test(
    kind + ' uses six fixed, separately confirmed calls and returns only the final TDB artifact',
    async () => {
      const { input, answer, replies } = fixture(kind)
      const original = structuredClone(input)
      const events = []
      let preview
      const result = await solve(input, {
        model,
        confirm(req) {
          events.push('preview ' + req.stage)
          preview = structuredClone(req)
          req.content = 'mutate preview copy'
          return true
        },
        provider(req) {
          assert.deepEqual(req, preview)
          const { stage, schema } = req
          events.push('send ' + stage)
          const payload = JSON.parse(req.content)
          assert.deepEqual(Object.keys(payload).sort(), [...phases[stage]].sort())
          assert.deepEqual(payload.question, input.question)
          assert.equal(schema.additionalProperties, false)
          assert.deepEqual([...schema.required].sort(), Object.keys(replies[stage]).sort())
          assert.deepEqual(
            Object.keys(schema.properties).sort(),
            Object.keys(replies[stage]).sort(),
          )
          if (payload.source) {
            assert.deepEqual(payload.source[0], { page: 55, text: input.pages[54] })
            assert.ok(payload.source.length < 45)
            assert.ok(!payload.source.some((p) => p.page === 54))
          }
          for (const field of phases[stage]) {
            if (field !== 'source' && field !== 'question')
              assert.deepEqual(payload[field], replies[field])
          }
          return answer(req)
        },
        onCheckpoint(saved) {
          events.push('save ' + saved.calls.at(-1).stage)
          saved.values.plan.search_terms = 'mutate snapshot copy'
        },
      })
      assert.deepEqual(
        events,
        order.flatMap((s) => ['preview ' + s, 'send ' + s, 'save ' + s]),
      )
      assert.deepEqual(
        stages.map((s) => s.stage),
        order,
      )
      assert.deepEqual(input, original)
      const { code, ...fields } = replies.final
      const output = kind === 'extraction_only' ? fields : { dimensions: fields }
      assert.deepEqual(result.answer, { output: { output: [{ ...input.question, output }] }, code })
      assert.equal(result.trace.version, version)
      assert.equal(result.trace.protocolHash, await hash(input.pages))
      assert.deepEqual(
        result.trace.calls.map((c) => c.stage),
        order,
      )
      assert.ok(result.trace.sourcePages.includes(55))
      assert.ok(!result.trace.sourcePages.includes(54))
      for (const call of result.trace.calls) {
        assert.match(call.requestHash, /^[0-9a-f]{64}$/)
        assert.match(call.responseHash, /^[0-9a-f]{64}$/)
        assert.equal(call.model, model)
        assert.equal(call.inputTokens, 12)
        assert.equal(call.outputTokens, 7)
      }
    },
  )
}

test('resume validates the exact task and sends only pending calls, including zero after final', async () => {
  const { input, answer } = fixture()
  const full = await solve(input, { model, confirm, provider: answer })
  const sent = []
  const provider = (req) => {
    sent.push(req.stage)
    return answer(req)
  }
  let checkpoint
  await assert.rejects(
    solve(input, {
      model,
      provider,
      confirm: (req) => req.stage !== 'draft',
      onCheckpoint: (cp) => {
        checkpoint = cp
      },
    }),
    /confirm/i,
  )
  assert.deepEqual(sent, order.slice(0, 3))
  checkpoint = JSON.parse(JSON.stringify(checkpoint))
  const continued = await solve(input, {
    model,
    provider,
    confirm,
    checkpoint,
    onCheckpoint: (cp) => {
      checkpoint = cp
    },
  })
  assert.deepEqual(sent, order)
  assert.deepEqual(continued, full)
  const unexpected = () => assert.fail('A completed checkpoint cannot send another request.')
  assert.deepEqual(
    await solve(input, { model, checkpoint, provider: unexpected, confirm: unexpected }),
    full,
  )
  const done = await createSolver(input, { model, checkpoint })
  assert.equal(done.preview(), null)
  await assert.rejects(done.advance(unexpected, unexpected), /complete/i)
})

test('altered source, stage order, replies, receipt hashes and unknown checkpoint keys cannot resume', async () => {
  const { input, answer } = fixture()
  const session = await createSolver(input, { model })
  for (let i = 0; i < 3; i++) await session.advance(answer, confirm)
  const checkpoint = session.checkpoint()
  await assert.rejects(
    createSolver({ ...input, pages: ['changed', ...input.pages] }, { model, checkpoint }),
  )
  await assert.rejects(
    createSolver(
      { ...input, question: publicQuestion('A different item?') },
      { model, checkpoint },
    ),
  )
  await assert.rejects(createSolver(input, { model: 'alternate', checkpoint }))
  for (const change of [
    (cp) => (cp.binding = 'stale'),
    (cp) => cp.calls.reverse(),
    (cp) => (cp.calls[0].requestHash = '0'.repeat(64)),
    (cp) => (cp.calls[1].responseHash = '0'.repeat(64)),
    (cp) => (cp.values.evidence.facts = 'Different text.'),
    (cp) => (cp.values.plan.search_terms = 'Altered terms.'),
    (cp) => (cp.values.method.private = 'unexpected'),
    (cp) => (cp.values.final = 'extra'),
    (cp) => (cp.rubric = 'private'),
    (cp) => (cp.calls[0].private = 'hidden'),
    (cp) => (cp.calls[1].model = 'different'),
  ]) {
    const mutated = structuredClone(checkpoint)
    change(mutated)
    await assert.rejects(createSolver(input, { model, checkpoint: mutated }), String(change))
  }
  assert.deepEqual(session.checkpoint(), checkpoint)
})

test('refusals, invalid replies, provider errors and concurrent calls never advance a step', async () => {
  const { input, answer } = fixture()
  const session = await createSolver(input, { model })
  const original = session.checkpoint()
  let sent = 0
  const send = (req) => {
    sent++
    return answer(req)
  }
  for (const choice of [undefined, () => false, () => 1, async () => 'yes']) {
    await assert.rejects(session.advance(send, choice), /confirm/i)
  }
  assert.equal(sent, 0)
  const value = answer(session.preview()).value
  for (const invalid of [
    null,
    {},
    [],
    { ...value, private: 'extra' },
    { ...value, requirements: '\0' },
    { ...value, requirements: 'a'.repeat(5001) },
    { ...value, search_terms: null },
  ]) {
    await assert.rejects(session.advance(() => ({ model, value: invalid }), confirm))
    assert.deepEqual(session.checkpoint(), original)
  }
  await assert.rejects(
    session.advance(async () => {
      throw Error('offline')
    }, confirm),
    /offline/,
  )
  assert.deepEqual(session.checkpoint(), original)
  let release
  const pending = session.advance(
    send,
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
  )
  await assert.rejects(session.advance(send, confirm), /busy/i)
  release(true)
  await pending
  assert.equal(sent, 1)
  const first = session.checkpoint()
  await assert.rejects(
    session.advance((req) => ({ ...answer(req), model: 'changed' }), confirm),
    /model/i,
  )
  assert.deepEqual(session.checkpoint(), first)
  assert.equal(session.preview().stage, 'evidence')
})

test('local fields are deterministic, verified and carried through restore and replay', async () => {
  const { input, answer, replies } = fixture('extraction_only')
  input.question.question = '  Counts/visits? Counts, Ω？ week one.  '
  replies.plan = { requirements: '', search_terms: '\t\ufeff' }
  replies.method.formulas = ' '
  const plan = {
    requirements: input.question.question.trim(),
    search_terms: 'Counts, visits, Ω, week, one',
  }
  const session = await createSolver(input, { model })
  const sent = []
  const provider = (req) => {
    sent.push(req.stage)
    assert.equal(req.version, '1.1.0')
    if (req.stage === 'evidence') assert.deepEqual(JSON.parse(req.content).plan, plan)
    for (const field of Object.values(req.schema.properties))
      assert.deepEqual(Object.keys(field).sort(), ['description', 'type'])
    return answer(req)
  }
  while (session.preview()) await session.advance(provider, confirm)
  assert.deepEqual(sent, order)
  const checkpoint = session.checkpoint()
  assert.deepEqual(checkpoint.values.plan, plan)
  assert.deepEqual(checkpoint.calls[0].fallback, ['requirements', 'search_terms'])
  assert.equal(checkpoint.values.method.formulas, 'Not applicable for extraction.')
  assert.deepEqual(checkpoint.calls[2].fallback, ['formulas'])
  assert.equal(checkpoint.calls[5].responseHash, await hash(replies.final))
  assert.deepEqual((await createSolver(input, { model, checkpoint })).result(), session.result())
  // A transport can normalize the same fields first. Independently validate each marker.
  const viaServer = await createSolver(input, { model })
  const prefixed = { model, value: plan, fallback: ['requirements', 'search_terms'] }
  for (const invalid of [
    { ...prefixed, value: { ...plan, requirements: 'unrelated text' } },
    { ...prefixed, fallback: ['requirements', 'requirements'] },
    { ...prefixed, fallback: ['other'] },
  ])
    await assert.rejects(viaServer.advance(() => invalid, confirm))
  await viaServer.advance(() => prefixed, confirm)
  assert.equal(viaServer.trace().calls[0].responseHash, checkpoint.calls[0].responseHash)
  for (const change of [
    (cp) => delete cp.calls[0].fallback,
    (cp) => cp.calls[0].fallback.reverse(),
    (cp) => (cp.values.method.formulas = ''),
    (cp) => (cp.calls[5].fallback = ['code']),
  ]) {
    const mutated = structuredClone(checkpoint)
    change(mutated)
    await assert.rejects(createSolver(input, { model, checkpoint: mutated }))
  }
})

test('malformed evidence, derivation, answer and code fields remain at the last checkpoint', async () => {
  const { input, answer } = fixture()
  const session = await createSolver(input, { model })
  const invalid = {
    evidence: { facts: '' },
    method: { formulas: '\n' },
    draft: { method: '', code: '# placeholder\n invisible(NULL) # no output' },
    audit: { corrections: '  ' },
    final: { code: '# comment only', calculated_value: '' },
  }
  while (session.preview()) {
    const { stage } = session.preview()
    const before = session.checkpoint()
    for (const [field, value] of Object.entries(invalid[stage] || {})) {
      const bad = answer({ stage })
      bad.value[field] = value
      await assert.rejects(
        session.advance(() => bad, confirm),
        new RegExp(stage + '\\.' + field),
      )
      assert.deepEqual(session.checkpoint(), before)
    }
    await session.advance(answer, confirm)
  }
})

test('a 1.0.0 binding restores the exact legacy recipe, hash order and pending calls', async () => {
  const { input, answer } = fixture()
  assert.equal(
    await hash(legacy),
    '067eef0a6a683d6f930eecebffdb1181ec061ae96e43e15430c70ab3047d9bc9',
  )
  const binding = await hash([
    legacy.version,
    model,
    input.question,
    await hash(input.pages),
    legacy,
  ])
  const before = { binding, calls: [], values: {} }
  const session = await createSolver(input, { model, checkpoint: before })
  const { version: selected, ...oldRequest } = session.preview()
  assert.equal(selected, '1.0.0')
  assert.deepEqual(oldRequest.schema.properties.search_terms, { type: 'string' })
  const blank = answer(oldRequest)
  blank.value.requirements = ''
  await assert.rejects(session.advance(() => blank, confirm))
  let checkpoint = await session.advance(answer, confirm)
  assert.equal(checkpoint.calls[0].requestHash, await hash([model, oldRequest]))
  const sent = []
  const result = await solve(input, {
    model,
    checkpoint,
    confirm,
    provider(req) {
      assert.equal(req.version, '1.0.0')
      sent.push(req.stage)
      return answer(req)
    },
    onCheckpoint(cp) {
      checkpoint = cp
    },
  })
  assert.deepEqual(sent, order.slice(1))
  assert.equal(result.trace.version, '1.0.0')
  assert.deepEqual((await createSolver(input, { model, checkpoint })).result(), result)
})

test('private metadata, prefilled answers and malformed inputs fail before preview or provider access', async () => {
  let contacts = 0
  const touch = () => {
    contacts++
    return true
  }
  for (const change of [
    (input) => (input.rubrics = ['private']),
    (input) => (input.skillText = 'private'),
    (input) => (input.feedback = 'private'),
    (input) => (input.question.referenceAnswer = 'answer'),
    (input) => (input.question.output.dimensions.method = 'answer'),
    (input) => (input.question.output.dimensions.score = 1),
    (input) => (input.question.id = ['P-000']),
    (input) => (input.pages = ['   ']),
    (input) => (input.pages = ['A\0B']),
    (input) => (input.pages = [{ text: 'sample', key: 'private' }]),
  ]) {
    const { input } = fixture()
    change(input)
    await assert.rejects(solve(input, { model, provider: touch, confirm: touch }), String(change))
  }
  assert.equal(contacts, 0)
})

async function feedbackFixture(requestedModel = model) {
  const { input, answer, replies } = fixture()
  replies.final.calculated_value = '5'
  const s = await createSolver(input, { model: requestedModel })
  let excerpts
  for (const { stage } of stages) {
    if (stage === 'final') excerpts = JSON.parse(s.preview().content).source
    await s.advance(answer, confirm)
  }
  const submitted = s.result().answer
  const sha = text => createHash('sha256').update(text).digest('hex')
  const sorted = v => Array.isArray(v) ? v.map(sorted) :
    v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v
  const receipt = {
    promptId: input.question.id, status: 'passed', stdout: '[1] 6\n',
    codeHash: sha(submitted.code), answerHash: sha(JSON.stringify(sorted(submitted.output))),
    privateVerdict: 'grade-canary',
  }
  const options = { model: requestedModel, checkpoint: s.checkpoint(), execute: async () => receipt }
  return { input, options, replies, submitted, excerpts, receipt }
}

test('R revision uses the same excerpts and never replaces the executed script', async () => {
  const { input, options, replies, submitted, excerpts, receipt } = await feedbackFixture()
  const saved = structuredClone(options.checkpoint)
  let runs = 0
  const session = await prepareRFeedback(input, { ...options, execute: async a => {
    runs++
    assert.deepEqual(a, submitted)
    a.code = 'print(999)'
    return receipt
  } })
  const req = session.preview()
  assert(!req.content.includes('grade-canary'))
  const { instruction } = JSON.parse(req.content)
  const doc = JSON.parse(instruction.split('\n\n## Input document\n')[1])
  assert.deepEqual(doc, {
    protocol_excerpts: excerpts, evidence_notes: replies.evidence,
    previous_submission: replies.final, r_stdout: receipt.stdout,
  })
  const updated = await session.revise(async q => {
    assert.deepEqual(req, q)
    return { model, value: { ...replies.final, code: 'print(99)', calculated_value: '6' } }
  }, confirm)
  assert.equal(updated.answer.code, submitted.code)
  assert.equal(updated.answer.output.output[0].output.dimensions.calculated_value, '6')
  assert.equal(updated.trace.echoedCodeIdentical, false)
  assert.deepEqual(options.checkpoint, saved)
  assert.equal(runs, 1)
  await assert.rejects(session.revise(assert.fail, confirm), /already/)
})

test('R revision rejects failed, mismatched, empty or oversized outputs', async () => {
  const { input, options, receipt } = await feedbackFixture()
  for (const change of [{ status: 'failed' }, { promptId: 'P-002' }, { answerHash: 'bad' },
    { codeHash: 'bad' }, { stdout: ' ' }, { stdout: '0'.repeat(64_001) }]) {
    await assert.rejects(prepareRFeedback(input, {
      ...options, execute: async () => ({ ...receipt, ...change }),
    }), /sandbox|output/)
  }
})

test('R revision rejects model drift, unconfirmed sends and changed checkpoints', async () => {
  const { input, options, replies } = await feedbackFixture()
  const s = await prepareRFeedback(input, options)
  await assert.rejects(s.revise(async () => ({ model: 'other', value: replies.final }), confirm), /model/)
  const t = await prepareRFeedback(input, options)
  await assert.rejects(t.revise(assert.fail, () => false), /confirmed/)
  options.checkpoint.values.final.calculated_value = '9'
  await assert.rejects(prepareRFeedback(input, { ...options, execute: assert.fail }), /Checkpoint/)
})

test('R revision binds to the returned model ID when the original request used an alias', async () => {
  const { input, options, replies } = await feedbackFixture('fixture-alias')
  const reply = model => ({ model, value: replies.final })
  const drift = await prepareRFeedback(input, options)
  await assert.rejects(drift.revise(async () => reply(options.model), confirm), /model/)
  const matched = await prepareRFeedback(input, options)
  const { trace } = await matched.revise(async () => reply(model), confirm)
  assert.equal(trace.model, model)
  assert.equal(trace.requestedModel, options.model)
})
