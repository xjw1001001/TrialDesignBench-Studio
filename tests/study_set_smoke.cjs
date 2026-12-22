// npm run build && node tests/study_set_smoke.cjs
// Runs the real preview, validation, persistence and workflow UI against an
// isolated fixture. The Python transport supplies two synthetic drafts offline.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { stripVTControlCharacters } = require('node:util')
const { chromium } = require('playwright')

const port = Number(process.env.STUDIO_TEST_PORT || 8808)
const base = 'http://127.0.0.1:' + port
const pages = [
  'Example protocol',
  'The score is measured\nat day 5.',
  'Group A has two places. Group B has four.',
]
const study = 'SET-01'
const response = 'The assessment is on day five.'

// Wait for this specific server to bind. Never use an already-running workspace.
function ready(child) {
  return new Promise((resolve, reject) => {
    let log = ''
    const timer = setTimeout(() => reject(Error('Fixture startup timed out. ' + log)), 30000)
    function done(error) {
      clearTimeout(timer)
      if (error) reject(error)
      else resolve()
    }
    child.once('error', done)
    child.once('exit', () => done(Error('Fixture exited before binding. ' + log)))
    child.stderr.on('data', (chunk) => {
      log += chunk
      const url = stripVTControlCharacters(log).match(/Uvicorn running on (http:\/\/\S+)\s/)
      if (url) done(url[1] === base ? undefined : Error('Unexpected fixture port'))
    })
  })
}

async function exercise(browser, child) {
  const page = await browser.newPage({
    serviceWorkers: 'block',
    viewport: { width: 1440, height: 960 },
  })
  page.setDefaultTimeout(9000)
  const id = (key) => page.getByTestId(key)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const step = (n) => page.locator('[data-testid="wf-run"][data-step="' + n + '"]').waitFor()
  const snapshot = async () => (await (await page.request.get(base + '/api/state')).json()).data
  const saved = async () => {
    await page.locator('.sync.saved').waitFor({ state: 'attached' })
    assert.deepEqual(errors, [])
    return snapshot()
  }
  async function responsive(stage) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 960 })
      const extra = await page.evaluate(async () => {
        await document.fonts.ready
        return document.documentElement.scrollWidth - innerWidth
      })
      assert.ok(extra <= 1, stage + ' overflows at width ' + width + ' by ' + extra + 'px')
      if (process.env.QA_SHOTS) {
        fs.mkdirSync(process.env.QA_SHOTS, { recursive: true })
        await page.screenshot({
          path: path.join(process.env.QA_SHOTS, 'study-set-' + stage + '-' + width + '.png'),
          fullPage: true,
          animations: 'disabled',
        })
      }
    }
  }
  const errors = []
  const previews = []
  const sends = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (r) => {
    if (!r.ok() && r.url().includes('/api/')) errors.push([r.status(), r.url()])
  })
  await page.route('**/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === base && child.exitCode === null) {
      if (
        request.method() === 'GET' ||
        (url.pathname === '/api/state' && request.method() === 'PUT')
      )
        return route.continue()
      if (
        ['/api/ai/preview', '/api/ai/run'].includes(url.pathname) &&
        request.method() === 'POST'
      ) {
        const body = request.postDataJSON()
        if (body.operation === 'study_set') {
          const calls = url.pathname.endsWith('/run') ? sends : previews
          calls.push(body)
          return route.continue()
        }
      }
    }
    errors.push('Unexpected request to ' + url.pathname)
    return route.abort()
  })
  const initial = await snapshot()
  assert.ok(initial.practice && initial.trials[0].doi === '10.1000/fictional')
  assert.ok(!initial.projects[0].questionSets?.length)
  try {
    await page.goto(base + '/#workflow?mode=set')
    await id('set-add-trial').click()
    const form = page.getByRole('dialog')
    const generate = form.getByRole('checkbox', {
      name: 'Generate a question set after adding this trial',
    })
    const plan = form.getByRole('checkbox', { name: 'Plan questions with Agent' })
    assert.ok(await generate.isChecked())
    await plan.check()
    assert.ok(!(await generate.isChecked()))
    await generate.check()
    assert.ok(!(await plan.isChecked()))
    await form.getByPlaceholder('Study name or ID').fill(study)
    await form.locator('input[type=file][accept*=".txt"]').setInputFiles({
      name: 'Protocol.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from(pages.join('\f')),
    })
    await form.getByText('Protocol.txt · 3 pages').waitFor()
    await responsive('add')
    await form.getByRole('button', { name: 'Add trial', exact: true }).click()
    await page.waitForURL(/#workflow\?mode=set&trial=/)
    await id('protocol-pin').click()
    const counts = [0, 1, 2, 3, 4].map((i) => id('set-count-' + i))
    assert.deepEqual(await Promise.all(counts.map((c) => c.inputValue())), [
      '1',
      '1',
      '1',
      '1',
      '0',
    ])
    for (const field of counts.slice(0, 4)) await field.fill('0')
    assert.ok(await button('Preview question set').isDisabled())
    await counts[0].fill('1')
    await counts[3].fill('1')
    await counts[4].fill('2')
    const difficulty = page.getByLabel('Question difficulty')
    assert.equal(await difficulty.inputValue(), 'hard')
    await responsive('scope')
    await button('Preview question set').click()
    await button('Send 1 request').waitFor()
    assert.equal(sends.length, 0)
    assert.equal(previews.length, 1)
    const { payload } = previews[0]
    assert.deepEqual(Object.keys(payload).sort(), ['difficulty', 'evidence', 'existing', 'quotas'])
    assert.equal(payload.difficulty, 'hard')
    assert.deepEqual(payload.evidence, pages)
    assert.deepEqual(payload.existing, [])
    assert.deepEqual(payload.quotas, [
      { element: 'Hypotheses/Endpoints', count: 1 },
      { element: 'Sample size and power', count: 1 },
      { element: 'Others', count: 2 },
    ])
    await button('Send 1 request').click()
    await id('set-queue').waitFor()
    const report = await id('set-coverage').innerText()
    assert.match(report, /Others\s+0 \/ 2\s+No other prespecified rule\./)
    assert.equal(report.match(/Skipped/g)?.length, 2)
    assert.equal(await button('Preview next batch').count(), 0)
    assert.equal(await id('set-review').count(), 2)
    assert.equal(sends.length, 1)
    assert.equal(sends[0].confirm, true)
    assert.ok(sends[0].ticket)
    assert.deepEqual(sends[0].payload, payload)

    const created = await saved()
    const trial = created.trials.find((t) => t.name === study)
    const project = created.projects[0]
    const group = project.questionSets[0]
    const members = (data) =>
      group.sessions.map((sid) => data.projects[0].guided.find((s) => s.id === sid))
    assert.equal(project.questionSets.length, 1)
    assert.equal(group.trialId, trial.id)
    assert.equal(group.difficulty, 'hard')
    assert.equal(group.protocolHash, trial.workflowProtocol.hash)
    assert.deepEqual(group.counts, [1, 0, 0, 1, 2])
    assert.equal(group.batches.length, 1)
    assert.equal(group.batches[0].model, 'offline-fixture')
    assert.deepEqual(
      group.batches[0].report,
      payload.quotas.map((q) => ({
        ...q,
        saved: q.element === 'Others' ? 0 : 1,
        reason: q.element === 'Others' ? 'No other prespecified rule.' : '',
      })),
    )
    assert.equal(group.sessions.length, 2)
    assert.equal(new Set(group.sessions).size, 2)
    assert.deepEqual(created.decisions, initial.decisions)
    const drafts = members(created)
    for (const [i, d] of drafts.entries()) {
      assert.equal(d.questionSetId, group.id)
      assert.equal(d.difficulty, 'hard')
      assert.equal(d.checkpoints[0].difficulty, 'hard')
      assert.equal(d.step, 1)
      assert.equal(d.verified, false)
      assert.equal(d.checkpoints.length, 1)
      assert.equal(d.draft.evidence[0].sectionId, trial.workflowProtocol.sections[i + 1].id)
      assert.equal(d.draft.evidence[0].quote, pages[i + 1])
    }
    assert.deepEqual(
      drafts.map((d) => d.draft.questions[0].kind),
      ['extraction_only', 'derivation_required'],
    )
    await responsive('queue')
    await id('set-aside').first().click()
    await id('set-restore').waitFor()
    assert.ok(members(await saved())[0].setAside)
    await page.reload()
    await id('set-restore').click()
    await id('set-restore').waitFor({ state: 'hidden' })
    assert.ok(!members(await saved())[0].setAside)
    await id('set-review').first().click()
    await step(1)
    assert.equal(await id('wf-verified').isChecked(), false)
    await page.getByText(response, { exact: true }).first().waitFor()
    await responsive('verify')
    await id('wf-next').click()
    await page
      .getByText('Confirm the linked text and its context.', { exact: true })
      .first()
      .waitFor()
    await step(1)
    await id('wf-verified').check()
    await id('wf-next').click()
    await step(2)
    assert.equal(await id('wf-answer').inputValue(), response)
    const edit = 'When is the score measured? Give the protocol page.'
    await id('wf-prompt').fill(edit)
    await responsive('write')
    await saved()
    await page.reload()
    await step(2)
    assert.equal(await id('wf-prompt').inputValue(), edit)
    await page.getByRole('link', { name: 'Back to question set' }).click()
    await id('set-queue').waitFor()
    assert.match(await id('set-queue').innerText(), /No other prespecified rule\./)
    // A follow-up preview must omit private answers and criteria, including
    // when the author opts in to sharing the two public prompts.
    await page.getByRole('link', { name: 'Generate another set' }).click()
    const include = page.getByRole('checkbox', { name: /Include 2 existing prompt/ })
    assert.ok(!(await include.isChecked()))
    await include.check()
    await counts[0].fill('10')
    await difficulty.selectOption('standard')
    await page.getByLabel('First page').fill('2')
    await button('Preview question set').click()
    await button('Send 1 request').waitFor()
    assert.equal(previews.length, 2)
    const followUp = previews[1].payload
    assert.deepEqual(Object.keys(followUp).sort(), ['difficulty', 'evidence', 'existing', 'quotas'])
    assert.equal(followUp.difficulty, 'standard')
    assert.deepEqual(followUp.evidence, pages.slice(1))
    assert.deepEqual(followUp.quotas, [{ element: 'Hypotheses/Endpoints', count: 6 }])
    assert.deepEqual(followUp.existing.sort(), [edit, drafts[1].intent].sort())
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    const latest = await saved()
    const [first, other] = members(latest)
    assert.equal(first.step, 2)
    assert.equal(first.verified, true)
    assert.equal(first.checkpoints.length, 2)
    assert.equal(first.draft.questions[0].prompt, edit)
    assert.deepEqual(other, drafts[1])
    assert.deepEqual(latest.decisions, initial.decisions)
    assert.equal(latest.projects[0].questionSets.length, 1)
    assert.equal(sends.length, 1)
    assert.deepEqual(errors, [])
    console.log(
      'PASS: new trial, category quotas with a shortfall, two synthetic drafts, one mock request, restore, evidence gate, edit, reload and private follow-up preview at 390/1440 px.',
    )
  } catch (error) {
    console.error(errors, (await page.locator('body').innerText()).slice(-1400))
    throw error
  }
}

async function run() {
  const root = path.resolve(__dirname, '..')
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-set-'))
  const env = {
    ...process.env,
    STUDIO_DATA_DIR: scratch,
    TMPDIR: scratch,
    TMP: scratch,
    TEMP: scratch,
    STUDIO_TEST_PORT: String(port),
  }
  for (const k of Object.keys(env)) if (/^(OPENAI_|STUDIO_AI_|STUDIO_HF_)/i.test(k)) delete env[k]
  const child = spawn(env.STUDIO_PYTHON || 'python', ['-B', 'tests/serve_guided_fixture.py'], {
    cwd: root,
    env,
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  })
  let browser
  try {
    await ready(child)
    browser = await chromium.launch({
      channel:
        process.env.STUDIO_BROWSER_CHANNEL ||
        (fs.existsSync(chromium.executablePath()) ? undefined : 'chrome'),
      headless: true,
    })
    await exercise(browser, child)
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit')
      child.kill()
      await stopped
    }
    await browser?.close()
    assert.equal(path.dirname(scratch), path.resolve(os.tmpdir()))
    assert.ok(path.basename(scratch).startsWith('studio-set-'))
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 })
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
