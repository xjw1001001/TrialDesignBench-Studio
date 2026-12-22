/* Run after npm run build. Intercept every browser request and use fictional trials only. */
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdirSync } = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright')

// The authoring flow uses crypto.randomUUID and needs a secure browser context.
const origin = 'https://studio.test'
const dist = path.resolve(process.env.STUDIO_TEST_DIST || path.join(__dirname, '../dist'))

function example() {
  const snapshot = JSON.parse(
    execFileSync(
      process.env.STUDIO_PYTHON || 'python',
      ['-B', path.join(__dirname, 'lab_fixture.py')],
      {
        encoding: 'utf8',
        windowsHide: true,
      },
    ),
  )
  const { projects, trials, decisions } = snapshot.data
  for (const n of [2, 3]) {
    const trial = { ...trials[0], id: 'trial-' + n, name: 'VISIT-0' + n }
    trials.push(trial)
    projects[0].trialIds.push(trial.id)
  }
  // Two prompts share a decision in trial 2. Trial 3 has no questions at all.
  const review = structuredClone(decisions[0])
  Object.assign(review, { id: 'timing', trialId: 'trial-2', status: 'review' })
  review.questions = ['First visit', 'Last visit'].map((label, i) => ({
    ...review.questions[0],
    id: 'q-' + i,
    label,
    prompt: 'Which observation is eligible for ' + label.toLowerCase() + '?',
    element: 'Hypotheses/Endpoints',
  }))
  review.history[0].content.questions = review.questions
  decisions.push(review)
  // This extra approval has no agent run, unlike the two in the first trial.
  const approved = structuredClone(decisions[1])
  Object.assign(approved, { id: 'power', trialId: 'trial-2' })
  const q = approved.questions[0]
  Object.assign(q, { id: 'q-power', label: 'Power', element: 'Sample size and power' })
  approved.history[0].content.questions = [q]
  decisions.push(approved)
  return snapshot
}

async function layout(page, name) {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 920 })
    await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    const overflow = await page.evaluate(() => {
      const root = document.documentElement
      const dialog = document.querySelector('dialog[open] .modalbody')
      return Math.max(
        root.scrollWidth - innerWidth,
        dialog ? dialog.scrollWidth - dialog.clientWidth : 0,
      )
    })
    assert.ok(overflow <= 1, name + ' overflows by ' + overflow + 'px at ' + width + 'px')
    if (process.env.QA_SHOTS) {
      mkdirSync(process.env.QA_SHOTS, { recursive: true })
      await page.screenshot({
        path: path.join(process.env.QA_SHOTS, name + '-' + width + '.png'),
        animations: 'disabled',
      })
    }
  }
}

async function run() {
  const snapshot = example()
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({
      serviceWorkers: 'block',
      viewport: { width: 1440, height: 920 },
    })
    page.setDefaultTimeout(7000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => {
      const request = route.request()
      const { origin: host, pathname } = new URL(request.url())
      if (host === origin && request.method() === 'GET') {
        if (pathname === '/api/state') return route.fulfill({ json: snapshot })
        if (pathname === '/') return route.fulfill({ path: path.join(dist, 'index.html') })
        if (/^\/(?:studio\.svg|assets\/[\w.-]+)$/.test(pathname))
          return route.fulfill({ path: path.join(dist, pathname) })
      }
      errors.push('Unexpected request ' + request.method() + ' ' + pathname)
      return route.abort()
    })
    const panel = page.locator('section.study-map')
    const stage = (key) => panel.locator('button[data-stage="' + key + '"]')
    const cell = (id, key) =>
      panel.locator('button[data-trial="' + id + '"][data-topic="' + key + '"]')
    const modal = page.locator('dialog[open]')
    const items = modal.locator('.map-item')
    const close = async () => {
      await page.keyboard.press('Escape')
      await modal.waitFor({ state: 'hidden' })
    }
    const map = async () => {
      await page.goto(origin + '/#map')
      await panel.locator('table').waitFor()
      await stage('all').click()
    }

    await page.goto(origin + '/#home')
    const fold = panel.locator('.map-fold')
    await fold.click()
    await panel.locator('table').waitFor({ state: 'hidden' })
    await page.reload()
    assert.equal(await fold.getAttribute('aria-expanded'), 'false')
    await fold.click()
    await panel.locator('table').waitFor()
    await panel.locator('a[href="#map"]').click()
    await panel.locator('table').waitFor()
    for (const [key, total] of Object.entries({ all: 5, review: 2, approved: 3, tested: 2 })) {
      assert.match(await stage(key).innerText(), new RegExp('\\b' + total + '\\b'), key)
    }
    await layout(page, 'coverage-map')
    await page.setViewportSize({ width: 390, height: 920 })
    await panel.getByRole('button', { name: 'Next trials' }).click()
    await cell('trial-3', 'interim').waitFor()
    assert.equal(await cell('trial-3', 'all').innerText(), '0')
    await panel.getByRole('button', { name: 'Previous trials' }).click()
    await cell('synthetic-visit', 'others').waitFor()
    await page.setViewportSize({ width: 1440, height: 920 })
    const todo = page.locator('.map-todo')
    await todo.getByRole('button', { name: /Ready for agent testing/ }).click()
    await items.locator('a[href="#exports/trial-2"]').waitFor()
    assert.equal(await items.count(), 1)
    await close()
    assert.ok(await todo.locator('a[href="#trial/trial-3"]').isVisible())
    const filter = page.getByLabel('Filter by trial')
    await filter.selectOption('trial-2')
    await cell('synthetic-visit', 'others').waitFor({ state: 'detached' })
    assert.match(await stage('all').innerText(), /\b3\b/)
    assert.match(await stage('tested').innerText(), /\b0\b/)
    await cell('trial-2', 'endpoints').click()
    await items.nth(1).waitFor()
    assert.equal(await items.count(), 2)
    await layout(page, 'coverage-questions')
    await items.locator('a[href="#decision/timing/questions/q-1"]').first().click()
    await page.locator('.chosen').filter({ hasText: 'Last visit' }).waitFor()

    await map()
    await stage('review').click()
    await cell('trial-2', 'endpoints').click()
    await items.locator('a[href="#decision/timing/review/q-1"]').first().click()
    await page
      .locator('details.questionDetail[open] summary')
      .filter({ hasText: 'Last visit' })
      .waitFor()

    await map()
    await stage('approved').click()
    await cell('trial-2', 'sample-size').click()
    await modal.locator('a[href="#exports/trial-2"]').first().waitFor()
    await close()

    // A filtered-out prompt must not look like an unrepresented design topic.
    await cell('trial-2', 'endpoints').click()
    await modal.getByText(/None match this filter/).waitFor()
    assert.equal(await items.count(), 0)
    await modal.getByRole('button', { name: 'Show all 2' }).click()
    await items.nth(1).waitFor()
    await close()

    // Two valid runs and a second rating of the first run still cover only two prompts.
    await stage('tested').click()
    await cell('synthetic-visit', 'others').click()
    await items.nth(1).waitFor()
    assert.equal(await items.count(), 2)
    await items.locator('a[href^="#feedback/"][href$="?question=q-tie"]').click()
    await page.locator('.loop-qa').getByText(/Synthetic answer \d+ for P-002/).waitFor()
    assert.doesNotMatch(await page.locator('.loop-qa').innerText(), /for P-001/)

    await map()
    await cell('trial-3', 'interim').click()
    await modal.waitFor()
    assert.equal(await items.count(), 0)
    await layout(page, 'coverage-gap')
    await modal.locator('a[href="#trial/trial-3/topic/interim"]').first().click()
    const draft = page.locator('.quick-panel')
    assert.match(await draft.innerText(), /interim/i)
    await draft.getByRole('button', { name: 'Use as idea' }).click()
    const difficulty = draft.getByLabel('Question difficulty')
    assert.equal(await difficulty.inputValue(), 'hard')
    await difficulty.selectOption('standard')
    await page.reload()
    assert.equal(await difficulty.inputValue(), 'standard')
    assert.match(await draft.getByLabel('Question idea').inputValue(), /interim/i)
    await draft.getByRole('button', { name: 'Manual', exact: true }).click()
    assert.equal(await difficulty.count(), 0)
    await draft.getByRole('button', { name: 'Write question' }).click()
    assert.deepEqual(errors, [])
    const settings = modal.locator('details.draft-disclosure').filter({ hasText: 'Design element' })
    const heading = settings.locator(':scope > summary')
    assert.match(await heading.innerText(), /Interim analyses/)
    if (!(await settings.evaluate((d) => d.open))) await heading.click()
    const element = settings.getByRole('combobox', { name: 'Design element' })
    assert.equal(await element.inputValue(), 'Interim analyses')
    assert.deepEqual(errors, [])
    console.log('Coverage map passed offline for filters, review, approved, tested and empty cells.')
  } finally {
    await browser.close()
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
