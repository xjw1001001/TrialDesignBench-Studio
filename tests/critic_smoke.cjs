/* Exercise a real Studio build with a fictional workspace and no live model or server. */
const assert = require('node:assert/strict')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { chromium } = require('playwright')

const dist = path.resolve(process.env.STUDIO_TEST_DIST || path.join(__dirname, '../dist'))
const origin = 'https://studio.test'
const fixture = JSON.parse(
  execFileSync(
    process.env.STUDIO_PYTHON || 'python',
    ['-B', path.join(__dirname, 'lab_fixture.py')],
    { encoding: 'utf8', windowsHide: true },
  ),
)
const decision = fixture.data.decisions[0]
const question = decision.questions[0]
const quote = decision.evidence[0].quote
question.referenceAnswer = 'PRIVATE reference must stay local.'
fixture.data.trials[0].sections[0].text = 'Outside the selected passage. ' + quote
const finding = {
  category: 'coverage',
  severity: 'medium',
  issue: 'A response could name the boundary without applying it to the observation.',
  suggestion: 'Check whether the explanation connects day 30 to the inclusive endpoint.',
  criterionIndex: 0,
  sourceIndex: 0,
  quote,
}
const challenges = [
  ['correct', 'Yes, day 30 qualifies because the final day is included.'],
  ['alternative', 'Eligible. Both endpoints count, including day 30.'],
  ['omission', 'Yes.'],
  ['mistake', 'No. The final day is excluded.'],
].map(([kind, answer], i) => ({
  kind,
  answer,
  reason: 'Synthetic expectation for ' + kind,
  expected: i < 2 ? 'accept' : 'reject',
  criterionIndex: 0,
}))
const status = {
  supportsCritic: true,
  ready: true,
  busy: false,
  count: 0,
  ceiling: 5,
  kind: 'openai',
  host: 'mock.test',
}
const rationale = 'Synthetic judge found explicit support.'

async function check(page) {
  let snapshot = structuredClone(fixture)
  const errors = []
  const previews = []
  const runs = []
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', async (route) => {
    const req = route.request()
    const { origin: host, pathname } = new URL(req.url())
    if (host === origin && req.method() === 'GET') {
      if (pathname === '/api/state') return route.fulfill({ json: snapshot })
      if (pathname === '/api/ai/status') return route.fulfill({ json: status })
      if (pathname === '/') return route.fulfill({ path: path.join(dist, 'index.html') })
      if (/^\/(?:studio\.svg|assets\/[\w.-]+)$/.test(pathname))
        return route.fulfill({ path: path.join(dist, pathname) })
    }
    if (host === origin && req.method() === 'PUT' && pathname === '/api/state') {
      snapshot = req.postDataJSON()
      snapshot.version++
      return route.fulfill({ json: snapshot })
    }
    if (host === origin && req.method() === 'POST') {
      const { operation, payload, confirm, ticket } = req.postDataJSON()
      const model = 'Synthetic ' + operation
      if (pathname === '/api/ai/preview' && ['critic', 'judge'].includes(operation)) {
        previews.push({ operation, payload })
        return route.fulfill({
          json: {
            ticket: 'local-' + previews.length,
            operation,
            status,
            schema: {},
            model,
            system: 'Offline preview',
            content: JSON.stringify(payload),
            characters: JSON.stringify(payload).length,
            maxTokens: 2000,
          },
        })
      }
      if (
        pathname === '/api/ai/run' &&
        confirm === true &&
        ticket === 'local-' + (runs.length + 1) &&
        JSON.stringify({ operation, payload }) === JSON.stringify(previews[runs.length])
      ) {
        runs.push(operation)
        const value =
          operation === 'critic'
            ? { findings: [finding], challenges }
            : {
                verdicts: payload.questions[0].criteria.map(({ id }) => ({
                  id,
                  verdict: 'pass',
                  rationale,
                })),
              }
        return route.fulfill({
          json: {
            receipt: {
              operation,
              status: 'completed',
              model,
              requestedModel: model,
              id: 'mock-' + operation,
              time: '2026-01-04T00:00:00Z',
              host: status.host,
              requestHash: String(runs.length).repeat(64),
              inputTokens: null,
              outputTokens: null,
              elapsedMs: 1,
            },
            value,
          },
        })
      }
    }
    errors.push(req.method() + ' ' + pathname)
    return route.abort()
  })

  await page.goto(origin + '/#decision/' + decision.id + '/questions/' + question.id)
  const open = page.getByRole('button', { name: 'Critic Agent', exact: true })
  const panel = page.getByRole('dialog', { name: 'Critic Agent', exact: true })
  const button = (name) => panel.getByRole('button', { name, exact: true })
  const preview = page.getByRole('dialog', { name: /Preview/ })
  const send = preview.getByRole('button', { name: 'Send 1 request' })
  await open.click()
  await button('Ask Critic Agent').click()
  await send.waitFor()
  assert.deepEqual(runs, [])
  assert.deepEqual(previews, [
    {
      operation: 'critic',
      payload: {
        prompt: question.prompt,
        kind: question.kind,
        rule: decision.rule,
        evidence: [quote],
        criteria: question.criteria.map(({ text, importance, dimension, scoring }) => ({
          text,
          importance,
          dimension,
          scoring,
        })),
      },
    },
  ])
  await send.click()
  await preview.waitFor({ state: 'hidden' })
  await panel.getByText(finding.issue, { exact: false }).first().waitFor()
  await panel.getByRole('button', { name: /^Test answers/ }).click()
  await button('Grade answer').first().click()
  await send.waitFor()
  assert.deepEqual(runs, ['critic'])
  assert.equal(previews.length, 2)
  const answer = previews[1].payload.questions[0].answer
  assert(challenges.some((test) => test.answer === answer))
  // The judge gets the public prompt, a single anonymous answer and scorable checks.
  // Exclude the critic's conclusions, answer key, expectation, rule and source.
  assert.deepEqual(previews[1], {
    operation: 'judge',
    payload: {
      questions: [
        {
          id: 'P-001',
          prompt: question.prompt,
          answer,
          code: '',
          criteria: question.criteria.map(({ text, dimension }, i) => ({
            id: 'P-001/C-' + String(i + 1).padStart(3, '0'),
            text,
            dimension,
          })),
        },
      ],
    },
  })
  await send.click()
  await preview.waitFor({ state: 'hidden' })
  assert.deepEqual(runs, ['critic', 'judge'])
  assert.deepEqual(snapshot, fixture)
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 940 })
    assert(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1))
    if (process.env.QA_SHOTS)
      await panel.screenshot({ path: path.join(process.env.QA_SHOTS, 'critic-' + width + '.png') })
  }
  await Promise.all([
    page.waitForResponse(
      (r) => r.url() === origin + '/api/state' && r.request().method() === 'PUT',
    ),
    button('Save critique').click(),
  ])
  const { criticReports, ...project } = snapshot.data.projects[0]
  assert.equal(criticReports.length, 1)
  const saved = JSON.stringify(criticReports[0])
  for (const text of [finding.issue, answer, rationale]) assert(saved.includes(text), text)
  assert.deepEqual({ ...snapshot.data, projects: [project] }, fixture.data)
  await page.reload()
  await open.click()
  await panel.getByRole('button', { name: /^History/ }).click()
  assert((await panel.textContent()).includes(finding.issue))
  // A revised rubric can be probed again, with old ratings cleared and its history retained.
  const next = snapshot.data.decisions[0]
  next.questions[0].criteria[0].text = 'Requires an explicit conclusion that day 30 is eligible.'
  next.revision++
  await page.reload()
  await open.click()
  await panel.getByRole('button', { name: /^History/ }).click()
  await panel
    .getByText(/Earlier version/)
    .first()
    .waitFor()
  await button('Retest these answers with the current rubric').click()
  assert(!(await panel.textContent()).includes(rationale))
  const omission = panel.locator('details.ca-case').filter({ hasText: 'Omission' })
  await omission.locator('summary').first().click()
  for (const select of await omission.locator('select').all()) {
    assert.equal(await select.inputValue(), '')
    await select.selectOption('pass')
  }
  await omission
    .getByText(/Possible gap/)
    .first()
    .waitFor()
  await panel.getByLabel('Review note').fill('Check whether this answer should earn full credit.')
  await Promise.all([
    page.waitForResponse(
      (r) => r.url() === origin + '/api/state' && r.request().method() === 'PUT',
    ),
    button('Save critique').click(),
  ])
  const [retest, original] = snapshot.data.projects[0].criticReports
  assert.equal(JSON.stringify(original), saved)
  assert(retest.probes.every((p) => p.fromReport === original.id && !p.graded))
  assert.equal(retest.probes[2].votes.length, question.criteria.length)
  // A change to the public prompt rules out reusing any earlier answer.
  snapshot.data.decisions[0].questions[0].prompt += ' Also assess an observation on day 31.'
  await page.reload()
  await open.click()
  await panel.getByRole('button', { name: /^History/ }).click()
  await panel
    .getByText(/question or source changed/)
    .first()
    .waitFor()
  assert.equal(await button('Retest these answers with the current rubric').count(), 0)
  assert.equal(previews.length, 2)
  assert.deepEqual(runs, ['critic', 'judge'])
  assert.deepEqual(errors, [])
}

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({
      serviceWorkers: 'block',
      viewport: { width: 1440, height: 940 },
    })
    await check(page)
    console.log('Offline critic, blind grading and local history checks passed.')
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
