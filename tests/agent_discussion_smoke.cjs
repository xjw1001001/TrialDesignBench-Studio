/* Uses only a synthetic local workspace and a mocked AI preview/run pair. */
const assert = require('node:assert/strict')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { chromium } = require('playwright')

const dist = path.resolve(process.env.STUDIO_TEST_DIST || path.join(__dirname, '../dist'))
const origin = 'https://studio.test'
const quote = 'No interim analysis is planned for this study.'
const fixture = JSON.parse(
  execFileSync(
    process.env.STUDIO_PYTHON || 'python',
    ['-B', path.join(__dirname, 'lab_fixture.py')],
    { encoding: 'utf8', windowsHide: true },
  ),
)
fixture.data.trials[0].sections.push({
  id: 'ia',
  section: '7',
  title: 'Interim analysis',
  page: '33',
  text: 'Section 7. ' + quote,
})
fixture.data.decisions[0].questions[0].referenceAnswer = 'Private answer must stay local'

async function check(browser, supported) {
  const page = await browser.newPage({
    serviceWorkers: 'block',
    viewport: { width: 1440, height: 940 },
  })
  page.setDefaultTimeout(7500)
  let snapshot = structuredClone(fixture)
  const status = {
    ...(supported ? { supportsConsult: true } : {}),
    ready: true,
    busy: false,
    count: 0,
    ceiling: 5,
    kind: 'openai',
    host: 'mock.test',
  }
  const errors = []
  let runCount = 0,
    previewCount = 0,
    request
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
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
    if (host === origin && req.method() === 'POST' && supported) {
      const body = req.postDataJSON()
      if (pathname === '/api/ai/preview' && body.operation === 'consult') {
        request = body.payload
        previewCount++
        return route.fulfill({
          json: {
            ticket: 'local-ticket',
            operation: body.operation,
            status,
            schema: {},
            model: 'Synthetic planner',
            system: 'Mock preview',
            content: JSON.stringify(request),
            characters: 100,
            maxTokens: 2000,
          },
        })
      }
      if (
        pathname === '/api/ai/run' &&
        body.operation === 'consult' &&
        body.confirm &&
        body.ticket === 'local-ticket' &&
        JSON.stringify(body.payload) === JSON.stringify(request)
      ) {
        runCount++
        return route.fulfill({
          json: {
            receipt: { operation: 'consult', status: 'completed', model: 'Synthetic planner' },
            value: {
              reply: 'The study has no scheduled look.',
              question: 'Which direction would you prefer?',
              choices: ['Ask about monitoring', 'Test eligibility'],
              recommended: 0,
              citations: [
                {
                  sourceIndex: request.evidence.findIndex((s) => s.includes(quote)),
                  quote: runCount === 1 ? quote : 'An unsupported quotation.',
                },
              ],
            },
          },
        })
      }
    }
    errors.push(req.method() + ' ' + pathname)
    return route.abort()
  })
  try {
    await page.goto(origin + '/#agent/synthetic-visit/interim')
    const panel = page.locator('.agent-discussion')
    const notes = panel.locator('.ad-note')
    const input = panel.getByLabel('Your direction', { exact: true })
    const button = (name) => panel.getByRole('button', { name, exact: true })
    await input.fill('关注期中分析')
    await button('Add direction').click()
    await notes.getByText('关注期中分析').waitFor()
    await button('Edit direction').click()
    await panel
      .locator('textarea[aria-label="Edit direction"]')
      .fill('Ask about a monitoring committee')
    await button('Save change').click()
    await notes.getByText('Ask about a monitoring committee').waitFor()
    await panel.locator(':scope > summary').click()
    await input.waitFor({ state: 'hidden' })
    await panel.locator(':scope > summary').click()
    if (!supported) {
      assert.equal(await button('Ask agent').count(), 0)
      await button('Remove direction').click()
      await notes.waitFor({ state: 'hidden' })
      assert.equal(previewCount + runCount, 0)
    } else {
      await input.fill('我可以怎样避免出重复的题？')
      await button('Ask agent').click()
      const dialog = page.getByRole('dialog', { name: 'Discuss the plan · Preview' })
      const send = dialog.getByRole('button', { name: 'Send 1 request' })
      await send.waitFor()
      assert.equal(previewCount, 1)
      assert.equal(request.difficulty, 'hard')
      assert.equal(runCount, 0)
      assert.equal(request.message, '我可以怎样避免出重复的题？')
      assert(request.history.some((x) => x.includes('Ask about a monitoring committee')))
      assert(request.evidence.some((x) => x.includes(quote)))
      assert(!JSON.stringify(request).includes('Private answer must stay local'))
      await send.click()
      await panel.getByText('Which direction would you prefer?').waitFor()
      assert.equal(runCount, 1)
      await panel.getByLabel('Question difficulty').selectOption('standard')
      assert.equal(await notes.count(), 1)
      assert.equal(await panel.getByRole('radio', { checked: true }).count(), 0)
      await panel.locator('.ad-quote').filter({ hasText: 'Page 33' }).waitFor()
      await panel.locator('.ad-quote').filter({ hasText: quote }).waitFor()
      await panel.locator('.ad-quote').click()
      const source = page.getByRole('dialog', { name: /Source evidence/ })
      await source
        .getByText('No interim analysis is planned for this study.', { exact: false })
        .first()
        .waitFor()
      await source.getByRole('button', { name: 'Done' }).click()
      for (const width of [390, 1440]) {
        await page.setViewportSize({ width, height: 940 })
        await panel.scrollIntoViewIfNeeded()
        assert(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1))
        if (process.env.QA_SHOTS)
          await panel.screenshot({
            path: path.join(process.env.QA_SHOTS, 'discussion-' + width + '.png'),
          })
      }
      await panel.getByRole('radio', { name: /Ask about monitoring.*Recommended/ }).check()
      await button('Add direction').click()
      await notes.getByText('Ask about monitoring').waitFor()
      assert.equal(await notes.count(), 2)
      assert.equal(runCount, 1)
      await input.fill('Look for another passage')
      await button('Ask agent').click()
      await send.click()
      await panel
        .getByRole('alert')
        .filter({ hasText: /Could not verify/ })
        .waitFor()
      assert.equal(runCount, 2)
      assert.equal(request.difficulty, 'standard')
      assert.equal(await notes.count(), 2)
      assert.equal(await input.inputValue(), 'Look for another passage')
      assert.doesNotMatch(await panel.innerText(), /unsupported quotation/)
    }
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    await check(browser, false)
    await check(browser, true)
    console.log('Offline discussion checks passed for local-only and AI-assisted planning.')
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
