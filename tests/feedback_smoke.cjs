/* After npm run build, run node tests/feedback_smoke.cjs with Playwright and the
   Studio Python environment. STUDIO_PYTHON and STUDIO_BROWSER_CHANNEL are optional. */
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const { stripVTControlCharacters } = require('node:util')
const { chromium } = require('playwright')

const host = '127.0.0.1'
const root = path.resolve(__dirname, '..')
const revised = 'Explains that day 30 qualifies because the visit window includes its last day.'
const note = 'Require an explicit explanation that the last day counts.'
const resolution = 'The second answer states the inclusive boundary.'
const reviewer = 'Demo Reviewer'
const decision = (data) => data.decisions.find((d) => d.id === 'window')

async function testPort() {
  const server = net.createServer()
  server.listen(0, host)
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  assert.ok(port > 1024 && port !== 8765 && port !== 8766)
  return port
}

// The demo prints its address before binding. Only the child server's own
// successful bind is a readiness signal. Never fall back to an existing server.
function ready(child, base) {
  return new Promise((resolve, reject) => {
    let log = ''
    const timer = setTimeout(() => reject(Error('Demo startup timed out. ' + log)), 30000)
    const done = (error) => {
      clearTimeout(timer)
      if (error) reject(error)
      else resolve()
    }
    child.once('error', done)
    child.once('exit', () => done(Error('Demo exited before binding. ' + log)))
    child.stderr.on('data', (chunk) => {
      log += chunk
      const url = stripVTControlCharacters(log).match(/Uvicorn running on (http:\/\/\S+)\s/)
      if (url) done(url[1] === base ? undefined : Error('Unexpected demo port'))
    })
  })
}

async function exercise(browser, child, base) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    serviceWorkers: 'block',
  })
  context.setDefaultTimeout(12000)
  const page = await context.newPage()
  const errors = []
  const scoringVersion = process.env.STUDIO_SCORING_V2 === '0' ? '1' : '2'
  const endpoint = scoringVersion === '2' ? '/api/score-compiled' : '/api/score'
  let preview, confirmed
  page.on('pageerror', (error) => errors.push(error.message))
  await page.context().route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    // Exercise the real preview validator but intercept the paid step in the browser.
    // The test service never receives a model call or any account credentials.
    if (url.origin === base && req.method() === 'POST' && child.exitCode === null) {
      if (url.pathname === '/api/ai/preview') {
        const res = await route.fetch({ maxRedirects: 0 })
        if (!res.ok()) return route.fulfill({ response: res })
        preview = await res.json()
        preview.status = {
          ...preview.status,
          ready: true,
          kind: 'compatible',
          host: 'fixture.test',
          busy: false,
          count: 0,
          ceiling: 1,
        }
        preview.model = 'example-author'
        return route.fulfill({ json: preview })
      }
      if (url.pathname === '/api/ai/run') {
        confirmed = req.postDataJSON()
        const item = {
          quotes: [{ sourceIndex: 0, quote: confirmed.payload.evidence[0] }],
          question: {
            evidenceIndex: 0,
            criteria: [{ text: revised, dimension: '', importance: 'Low' }],
          },
        }
        return route.fulfill({
          json: {
            value: { drafts: [item] },
            receipt: { model: 'example-author', id: 'demo', time: new Date().toISOString() },
          },
        })
      }
    }
    const allowed =
      req.method() === 'GET' ||
      (req.method() === 'PUT' && url.pathname === '/api/state') ||
      (req.method() === 'POST' && ['/api/compile', endpoint].includes(url.pathname))
    if (child.exitCode !== null || url.origin !== base || !allowed) {
      errors.push('Blocked unexpected request ' + req.method() + ' ' + url.pathname)
      return route.abort()
    }
    return route.continue()
  })
  await page.context().routeWebSocket('**/*', (socket) => socket.close())
  const state = async () => {
    assert.equal(child.exitCode, null)
    const res = await page.request.get(base + '/api/state', { maxRedirects: 0 })
    assert.equal(res.status(), 200)
    return res.json()
  }
  const initial = await state()
  assert.equal(initial.version, 1)
  assert.deepEqual(
    initial.data.projects.map((p) => p.id),
    ['synthetic-workshop'],
  )
  assert.deepEqual(
    initial.data.trials.map((t) => [t.id, t.name]),
    [['synthetic-visit', 'VISIT-01']],
  )
  assert.deepEqual(
    initial.data.decisions.map((d) => d.id),
    ['window', 'tie'],
  )
  assert.equal(initial.data.calibrations?.length || 0, 0)
  const original = decision(initial.data)
  const criterion = original.questions[0].criteria.find((c) => c.importance === 'Low')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const link = (name) => page.getByRole('link', { name, exact: true })
  async function save(name) {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === base + '/api/state' && r.request().method() === 'PUT',
      ),
      button(name).click(),
    ])
    if (!response.ok()) throw Error(name + ' failed. ' + (await response.text()))
    await page.locator('.sync.saved').waitFor()
    return (await response.json()).data
  }

  async function score(version) {
    await button('Build & test task').click()
    const instruction = await page.locator('.instruction').innerText()
    for (const privateText of [note, criterion.text, revised])
      assert.ok(!instruction.includes(privateText), 'Private feedback leaked into the public task')
    await button('Test rubric').click()
    const answer = page.getByLabel('Answer or reviewer notes (optional)')
    const mark = (importance) =>
      page.locator('.verdict').filter({ hasText: importance }).getByRole('combobox')
    await page.getByText('P-001 · v' + version, { exact: true }).waitFor()
    await answer.fill(version === 1 ? 'Yes.' : 'Yes. Day 30 is the last included day.')
    await mark('High').selectOption('pass')
    await mark('Low').selectOption(version === 1 ? 'fail' : 'pass')
    await button('Next unrated question').click()
    await answer.fill('Keep day 29. Both are one day from day 28 and ties go to the later day.')
    await mark('High').selectOption('pass')
    await mark('Low').selectOption('pass')
    const data = await save('Score & save')
    assert.equal(data.calibrations.length, version)
    const report = data.calibrations[0]
    assert.equal(report.mode, 'manual')
    assert.equal(report.scores.version, scoringVersion)
    assert.equal(report.links[0].revision, version)
    assert.equal(report.scores.mean, version === 1 ? 0.875 : 1)
    return report
  }

  try {
    await page.goto(base + '/#exports/synthetic-visit')
    const first = await score(1)
    await link('Review feedback').click()
    const feedbackUrl = base + '/#feedback/' + first.id
    await page.waitForURL(feedbackUrl)
    await page.locator('.loop-source').getByText(original.evidence[0].quote).waitFor()
    await page.locator('.loop-qa').getByText('Recorded answer').waitFor()
    assert.equal(await page.locator('.loop-rating strong').innerText(), 'Human reviewer')
    await page.locator('.loop-ruling').getByText(criterion.text, { exact: true }).waitFor()
    const item = page.locator('.loop-item')
    assert.equal(await item.locator('.loop-log, .loop-retest').count(), 0)
    assert.equal(await item.getByText('Build and retest', { exact: true }).count(), 0)
    await page.getByLabel('What needs attention?').selectOption('rubric')
    const field = page.getByLabel('Review note')
    await field.fill(note)
    const [reader] = await Promise.all([
      page.context().waitForEvent('page', { timeout: 8000 }),
      link('Open source').click(),
    ])
    await reader.locator('.reader-layout.reading-wide').waitFor({ timeout: 8000 })
    assert.equal(await reader.getByLabel('Source section').inputValue(), 'window')
    assert.equal(
      await reader.locator('.reading mark').first().innerText(),
      original.evidence[0].quote,
    )
    await reader.close()
    assert.equal(await field.inputValue(), note)
    const noted = await save('Save note')
    assert.equal(noted.feedback[0].note, note)
    await item.getByText(/Review history/i).waitFor()
    await item.locator('.loop-log').getByText(note, { exact: true }).waitFor()
    assert.equal(await item.locator('.loop-retest').count(), 0)
    await button('Revise criterion').click()
    assert.equal(await field.inputValue(), note)
    await button('Ask AI for a revision').click()
    await button('Send 1 request').waitFor()
    assert.equal(confirmed, undefined)
    const payload = JSON.parse(preview.content)
    assert.ok(payload.text.includes(note))
    assert.ok(!payload.text.includes(original.questions[0].referenceAnswer))
    assert.deepEqual(
      payload.evidence,
      original.evidence.map((e) => e.quote),
    )
    await button('Send 1 request').click()
    const candidate = page.getByRole('button', { name: /Use wording/ })
    await candidate.waitFor()
    assert.equal(confirmed.operation, 'compose')
    assert.equal(confirmed.ticket, preview.ticket)
    assert.deepEqual(confirmed.payload, payload)
    assert.equal(confirmed.confirm, true)
    assert.equal(await page.getByLabel('Revised criterion').inputValue(), criterion.text)
    await candidate.click()
    assert.equal(await page.getByLabel('Revised criterion').inputValue(), revised)
    assert.equal(decision((await state()).data).status, 'approved')
    const draft = await save('Create revision')
    const edited = decision(draft)
    await page.waitForURL(base + '/#decision/window/questions/q-window')
    assert.equal(edited.status, 'draft')
    assert.equal(edited.revision, 2)
    assert.deepEqual(edited.history, original.history)
    assert.deepEqual(
      edited.questions[0].criteria,
      original.questions[0].criteria.map((c) =>
        c.id === criterion.id ? { ...c, text: revised } : c,
      ),
    )
    assert.equal(draft.feedback[1].before, criterion.text)
    assert.equal(draft.feedback[1].after, revised)
    assert.equal(draft.feedback[1].agent, 'example-author')
    // A new draft alone should not offer a comparison with an empty result set.
    const pending = await context.newPage()
    await pending.goto(feedbackUrl)
    await pending.locator('.loop-log').getByText(/Revision drafted/).waitFor()
    assert.equal(await pending.locator('.loop-retest').count(), 0)
    await pending.close()
    await button('Submit for review').click()
    assert.equal(decision(await save('Confirm submission')).status, 'review')
    await button('Switch profile').waitFor()
    assert.equal(await button('Approve').count(), 0, 'Author cannot approve their own submission')
    await button('Switch profile').click()
    await button(reviewer).click()
    await button('Save profile').click()
    await button('Approve').click()
    const approved = await save('Confirm approval')
    assert.equal(decision(approved).status, 'approved')
    assert.ok(
      approved.reviews.some(
        (r) =>
          r.decisionId === edited.id &&
          r.revision === 2 &&
          r.reviewer === reviewer &&
          r.action === 'approved',
      ),
    )
    await link('Build or export this trial').click()
    const second = await score(2)
    assert.equal(second.instructionHash, first.instructionHash)
    assert.notEqual(second.rubricHash, first.rubricHash)
    await page.goto(feedbackUrl)
    await field.fill(resolution)
    await item.locator('.loop-retest').getByText('Compare retest results', { exact: true }).waitFor()
    assert.ok(await button('Resolve').isDisabled(), 'A revised criterion needs a follow-up')
    await page.getByLabel('Follow-up scorecard').selectOption(second.id)
    await page
      .locator('.loop-retest')
      .getByText('Revised criterion · ' + revised)
      .waitFor()
    await save('Resolve')
    await page.reload()
    await button('Resolved · 1').click()
    await page.locator('.loop-log').getByText(resolution, { exact: true }).waitFor()
    assert.equal(await page.locator('.loop-log a').getAttribute('href'), '#feedback/' + second.id)
    const final = (await state()).data
    assert.deepEqual(final.calibrations, [second, first])
    assert.deepEqual(
      final.feedback.map((e) => e.kind),
      ['note', 'revision', 'resolve'],
    )
    for (const event of final.feedback) {
      assert.equal(event.reportId, first.id)
      assert.equal(event.criterionId, criterion.id)
      assert.equal(event.questionId, original.questions[0].id)
    }
    assert.equal(final.feedback[2].retestId, second.id)
    assert.equal(final.feedback[2].author, reviewer)
    assert.equal(final.feedback[2].note, resolution)
    assert.deepEqual(errors, [])
    console.log(
      'VISIT-01 passed. Manual 87.5%, draft, independent approval, 100% retest, linked resolution and reload.',
    )
  } catch (error) {
    console.error(page.url(), errors, (await page.locator('body').innerText()).slice(-1600))
    throw error
  }
}

async function run() {
  const port = await testPort()
  const base = 'http://' + host + ':' + port
  // Windows may terminate Uvicorn before Python can clean up TemporaryDirectory.
  const scratch = fs.mkdtempSync(path.resolve(os.tmpdir(), 'studio-feedback-'))
  const env = {
    ...process.env,
    STUDIO_DATA_DIR: scratch,
    TMPDIR: scratch,
    TMP: scratch,
    TEMP: scratch,
  }
  const child = spawn(
    process.env.STUDIO_PYTHON || 'python',
    ['-B', 'scripts/dev.py', '--demo', '--port', String(port)],
    { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
  )
  let browser
  try {
    await ready(child, base)
    const channel =
      process.env.STUDIO_BROWSER_CHANNEL ||
      (fs.existsSync(chromium.executablePath()) ? undefined : 'chrome')
    browser = await chromium.launch({ channel, headless: true })
    await exercise(browser, child, base)
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit')
      child.kill()
      await stopped
    }
    await browser?.close()
    assert.equal(path.dirname(scratch), path.resolve(os.tmpdir()))
    assert.ok(path.basename(scratch).startsWith('studio-feedback-'))
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 4 })
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
