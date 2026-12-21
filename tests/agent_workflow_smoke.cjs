// Exercise the planning flow against a private, synthetic in-memory workspace.
// Every browser request is intercepted. Any unexpected write or model request fails the test.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdirSync } = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright')

const origin = 'https://studio.test'
const dist = path.resolve(process.env.STUDIO_TEST_DIST || path.join(__dirname, '../dist'))
const python = process.env.STUDIO_PYTHON || 'python'
const monitoring =
  'Safety monitoring will be performed by an independent data monitoring committee (IDMC).'
const absence = 'There is no planned interim analysis for this study.'

function example() {
  const snapshot = JSON.parse(
    execFileSync(python, ['-B', path.join(__dirname, 'lab_fixture.py')], {
      encoding: 'utf8',
      windowsHide: true,
    }),
  )
  const { trials, projects } = snapshot.data
  const sections = [
    { id: 'safety', section: '3', title: 'Page 3', page: '3', text: monitoring },
    { id: 'interim', section: '7', title: 'Page 7', page: '7', text: absence },
  ]
  trials[0].sections.push(...sections)
  trials.push({
    ...trials[0],
    name: 'PLAN-02',
    id: 'new-study',
    sections,
    title: 'A synthetic study without questions',
  })
  projects[0].trialIds.push('new-study')
  return snapshot
}

async function layout(page, name) {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 940 })
    const excess = await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      const modal = document.querySelector('dialog[open] .modalbody')
      return Math.max(
        document.documentElement.scrollWidth - innerWidth,
        modal ? modal.scrollWidth - modal.clientWidth : 0,
      )
    })
    assert.ok(excess <= 1, name + ' overflow at ' + width + ' by ' + excess + 'px')
    if (process.env.QA_SHOTS) {
      mkdirSync(process.env.QA_SHOTS, { recursive: true })
      await page.screenshot({
        path: path.join(process.env.QA_SHOTS, 'agentflow-' + name + '-' + width + '.png'),
        fullPage: !(await page.getByRole('dialog').isVisible()),
        animations: 'disabled',
      })
    }
  }
}

async function run() {
  let snapshot = example()
  const initial = structuredClone(snapshot.data)
  const session = (id) => snapshot.data.projects[0].agentSessions.find((x) => x.trialId === id)
  const browser = await chromium.launch({
    channel: process.env.STUDIO_BROWSER_CHANNEL || 'chrome',
    headless: true,
  })
  try {
    const page = await browser.newPage({
      serviceWorkers: 'block',
      viewport: { width: 1440, height: 940 },
    })
    page.setDefaultTimeout(6500)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) => {
      const request = route.request()
      const { origin: host, pathname } = new URL(request.url())
      if (host === origin && request.method() === 'GET') {
        if (pathname === '/api/state') return route.fulfill({ json: snapshot })
        if (pathname === '/api/ai/status')
          return route.fulfill({
            json: { supportsConsult: true, supportsMatch: true, ready: false },
          })
        if (pathname === '/') return route.fulfill({ path: path.join(dist, 'index.html') })
        if (/^\/(?:studio\.svg|assets\/[\w.-]+)$/.test(pathname))
          return route.fulfill({ path: path.join(dist, pathname) })
      }
      if (host === origin && pathname === '/api/state' && request.method() === 'PUT') {
        const body = request.postDataJSON()
        if (body.version !== snapshot.version) return route.fulfill({ status: 409, json: {} })
        snapshot = { ...body, version: body.version + 1 }
        return route.fulfill({ json: snapshot })
      }
      errors.push('Unexpected request ' + request.method() + ' ' + pathname)
      return route.abort()
    })
    const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
    const box = (name) => page.getByRole('checkbox', { name })
    const saved = () => page.locator('.sync.saved').waitFor({ state: 'attached' })
    const interim = page.getByLabel('Your finding')
    const choice = box(/Distinguish two concepts/)
    const scenario = box(/Apply the rule to a scenario/)
    const work = page.locator('.agent-workspace')

    // Existing study. A gap does not mean the finding must become a new question.
    await page.goto(origin + '/#map')
    const cell = page.locator('[data-trial="synthetic-visit"][data-topic="interim"]')
    await cell.click()
    await page.getByRole('dialog').getByRole('link', { name: 'Work with Agent' }).click()
    await page.waitForURL('**/#agent/synthetic-visit/interim')
    assert.equal(await interim.inputValue(), 'absent')
    assert.equal(await choice.isChecked(), true)
    assert.match(await work.innerText(), /committee monitoring/i)
    await box(/Record finding only/).check()
    assert.equal(await choice.isChecked(), false)
    await button('Record finding').click()
    await page.waitForURL('**/#agent/synthetic-visit/plan')
    await saved()
    await page.reload()
    await work.waitFor()
    const recorded = session('synthetic-visit')
    assert.equal(recorded.plans.length, 1)
    assert.equal(recorded.plans[0].recordOnly, true)
    assert.equal(recorded.candidates.length, 0)
    assert.deepEqual(snapshot.data.decisions, initial.decisions)
    await page.goto(origin + '/#map')
    await cell.click()
    await page
      .getByRole('dialog')
      .getByText(/Recorded finding.*Explicitly absent/)
      .waitFor()
    await page.keyboard.press('Escape')

    // New study. Select only one topic, remove its decisive quote and restore it.
    await page.goto(origin + '/#agent/new-study')
    await work.getByRole('heading', { name: /Which topics/ }).waitFor()
    await layout(page, 'scope')
    await button('Clear selection').click()
    assert.equal(await button('Check selected topics').isDisabled(), true)
    await box(/Interim analyses/).check()
    await button('Check selected topics').click()
    await page.waitForURL('**/#agent/new-study/interim')
    assert.equal(await interim.inputValue(), 'absent')
    await choice.waitFor()
    assert.equal(await choice.isChecked(), true)
    await interim.selectOption('uncertain')
    assert.equal(await box(/Record finding only/).isChecked(), true)
    assert.equal(await choice.count(), 0)
    await interim.selectOption('present')
    assert.equal(await button('Review plan').isDisabled(), true)
    await interim.selectOption('absent')
    const decisive = page.locator('.ag-quote').filter({ hasText: absence }).getByRole('checkbox')
    await decisive.uncheck()
    assert.equal(await button('Review plan').isDisabled(), true)
    await decisive.check()
    assert.equal(await button('Review plan').isEnabled(), true)
    await scenario.check()
    await saved()
    await page.reload()
    assert.equal(await choice.isChecked(), true)
    assert.equal(await scenario.isChecked(), true)
    await layout(page, 'topics')
    await button('Review plan').click()
    await page.waitForURL('**/#agent/new-study/plan')
    await saved()
    const current = () => session('new-study')
    assert.deepEqual(current().scope, ['interim'])
    assert.equal(current().plans.length, 1)
    assert.equal(current().plans[0].status, 'absent')
    assert.deepEqual(current().plans[0].directions, ['distinguish', 'scenario'])
    assert.deepEqual(
      current()
        .plans[0].evidence.map((e) => e.quote)
        .sort(),
      [monitoring, absence].sort(),
    )
    assert.equal(current().candidates.length, 0)
    assert.deepEqual(snapshot.data.decisions, initial.decisions)
    await layout(page, 'plan')
    await button('Prepare local drafts (2)').click()
    await saved()
    assert.equal(current().candidates.length, 2)
    assert.deepEqual(snapshot.data.decisions, initial.decisions)
    await page.reload()
    await work.waitFor()
    assert.match(await work.innerText(), /safety monitoring role/)
    const rejected = current().candidates.find((c) => c.direction === 'scenario')
    const slot = work.locator('.ag-slot').filter({ hasText: 'Apply the rule to a scenario' })
    await slot.getByRole('button', { name: 'Reject & retry' }).click()
    const reason = 'Test whether the team knows the prespecified timing.'
    await page.getByLabel(/What should change/).fill(reason)
    await button('Reject proposal').click()
    await saved()
    assert.equal(current().candidates.find((c) => c.direction === 'scenario').rejected, reason)
    await slot.getByRole('button', { name: 'Use local template' }).click()
    await saved()
    assert.equal(current().candidates.length, 3)
    assert.equal(current().candidates.filter((c) => !c.rejected).length, 2)
    assert.notEqual(
      current().candidates.find((c) => c.direction === 'scenario' && !c.rejected).stage.draft
        .questions[0].id,
      rejected.stage.draft.questions[0].id,
    )
    await layout(page, 'proposals')
    await button(/review draft/i)
      .first()
      .click()
    const dialog = page.getByRole('dialog', { name: 'Review question and rubric' })
    await dialog.waitFor()
    await layout(page, 'review')
    assert.deepEqual(snapshot.data.decisions, initial.decisions)
    await dialog.getByRole('button', { name: 'Save draft', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    await saved()
    const additions = snapshot.data.decisions.filter((d) => d.trialId === 'new-study')
    assert.equal(additions.length, 1)
    const [draft] = additions
    assert.equal(draft.status, 'draft')
    assert.deepEqual(draft.history, [])
    assert.equal(draft.questions.length, 1)
    assert.equal(draft.questions[0].element, 'Interim analyses')
    assert.ok(draft.questions[0].criteria.length > 0)
    assert.deepEqual(draft.evidence.map((e) => e.quote).sort(), [monitoring, absence].sort())
    assert.deepEqual(snapshot.data.reviews, initial.reviews)
    assert.deepEqual(
      snapshot.data.decisions.filter((d) => d.trialId !== 'new-study'),
      initial.decisions,
    )
    assert.equal(current().candidates.filter((c) => c.decisionId === draft.id).length, 1)
    await page.getByRole('link', { name: 'Back to agent plan' }).click()
    await page.waitForURL('**/#agent/new-study/plan')
    await page.reload()
    await work.waitFor()
    await work.getByRole('link', { name: 'Revise choices' }).click()
    await button('Review plan').click()
    await page.waitForURL('**/#agent/new-study/plan')
    await saved()
    assert.equal(current().plans.length, 1)
    await work.getByRole('link', { name: 'Open saved question' }).waitFor()
    assert.equal(current().candidates.length, 3)
    assert.equal(await button('Review draft').count(), 1)
    assert.equal(await button(/Prepare local drafts/).count(), 0)
    assert.equal(snapshot.data.decisions.length, initial.decisions.length + 1)
    assert.deepEqual(session('synthetic-visit'), recorded)
    assert.deepEqual(errors, [])
    execFileSync(
      python,
      [
        '-B',
        '-c',
        'import sys; from backend.models import Snapshot; Snapshot.model_validate_json(sys.stdin.buffer.read())',
      ],
      {
        cwd: path.join(__dirname, '..'),
        input: JSON.stringify(snapshot),
        windowsHide: true,
      },
    )
    console.log(
      'Offline agent workflow passed. Recording, steering, evidence checks and draft placement preserved existing reviews.',
    )
  } finally {
    await browser.close()
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
