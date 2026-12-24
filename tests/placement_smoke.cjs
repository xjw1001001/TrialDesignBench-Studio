/* Run after building Studio, with Playwright and the Python test environment.
   The disposable backend mocks AI locally. All external browser requests are blocked. */
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const os = require('node:os')
const path = require('node:path')
const { chromium } = require('playwright')

const fixture = spawn(
  process.env.STUDIO_PYTHON || 'python',
  [
    '-B',
    '-c',
    'import os, runpy, sys, tempfile\n' +
      'with tempfile.TemporaryDirectory() as isolated:\n' +
      '    os.environ["STUDIO_DATA_DIR"] = isolated\n' +
      '    runpy.run_path(sys.argv[1], run_name="__main__")',
    path.join(__dirname, 'serve_ai_fixture.py'),
  ],
  {
    env: { ...process.env, STUDIO_TEST_PORT: '0' },
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  },
)
const ready = new Promise((resolve, reject) => {
  fixture.once('error', reject)
  fixture.once('exit', (code) => reject(new Error('Fixture stopped ' + code)))
  fixture.stderr.on('data', (data) => {
    const url = data.toString().match(/http:\/\/127\.0\.0\.1:\d+/)
    if (url) resolve(url[0])
    else process.stderr.write(data)
  })
})

const prompt =
  'In synthetic case PX17, new therapy starts after an adequate scan and before progression. ' +
  'Which date censors primary PFS, and does a related immune-mediated SAE on day 60 after the last dose enter TEAE summaries?'
const answer = 'Use the last eligible scan. Include the immune-mediated event in the summary.'
const material = [
  'Title: New therapy and late immune-mediated events',
  'Category: Endpoints',
  'Scope: Synthetic case PX17 in the primary analysis and safety follow-up.',
  'Rule: Apply the PFS censoring rule and the immune-mediated safety window independently.',
  'Question: ' + prompt,
  'Answer: ' + answer,
  'Rubric:',
  'High: Identifies the last eligible scan.',
  'Medium: Applies the immune-mediated safety window.',
].join('\n')

async function run() {
  const base = await ready
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({
    viewport: { width: 1460, height: 950 },
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(10000)
  const errors = []
  const requests = []
  let legacy = false
  page.on('pageerror', (error) => errors.push(error.message))
  await page.context().route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== base) return route.abort()
    if (legacy && url.pathname === '/api/ai/status') {
      const response = await route.fetch()
      const status = await response.json()
      delete status.supportsMatch
      return route.fulfill({ response, json: status })
    }
    if (url.pathname === '/api/ai/run') requests.push(request.postDataJSON())
    return route.continue()
  })
  const state = async () => (await page.request.get(base + '/api/state')).json()
  const btn = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
  const card = page.locator('.match-card')
  const primaryId = 'new-therapy'
  const trial = 'bgb'
  const trialUrl = base + '/#trial/' + trial
  async function structure() {
    await btn('Paste').click()
    await page.getByLabel('Pasted material').fill(material)
    await btn('Structure locally').click()
    await card.waitFor()
    assert.equal(await page.getByLabel('Question shown to the agent').inputValue(), prompt)
  }
  try {
    const before = await state()
    const original = before.data.decisions
    const primary = original.find((d) => d.id === primaryId && d.trialId === trial)
    const secondary = original.find((d) => d.id === 'teae' && d.trialId === trial)
    assert.equal(primary.status, 'draft')
    assert.equal(secondary.status, 'approved')
    await page.goto(trialUrl)
    await structure()
    await card.getByRole('button', { name: 'Compare with AI' }).click()
    const confirm = btn(/Send 1 request/)
    await confirm.waitFor()
    assert.equal(requests.length, 0, 'Preview must not send a model request')
    await confirm.click()
    await card
      .getByText(/same statistical rule applies/i)
      .first()
      .waitFor()
    assert.equal(requests.length, 1)
    assert.equal(requests[0].operation, 'match')
    assert.equal(requests[0].confirm, true)
    assert.equal(requests[0].payload.draft.prompt, prompt)
    assert.ok(!JSON.stringify(requests[0].payload).includes(answer))
    assert.equal((await state()).version, before.version, 'Matching must not commit a draft')

    await card.getByRole('button', { name: 'Change', exact: true }).click()
    const placement = page.getByLabel('Placement type', { exact: true })
    await placement.selectOption('multiple')
    await page.getByLabel('Primary decision', { exact: true }).selectOption(primaryId)
    const others = page.locator('.match-secondary')
    for (const checkbox of await others.getByRole('checkbox').all()) {
      if (await checkbox.isChecked()) await checkbox.uncheck()
    }
    await others.getByRole('checkbox', { name: new RegExp(secondary.title, 'i') }).check()
    if (process.env.QA_SHOTS) {
      await card.scrollIntoViewIfNeeded()
      await page.screenshot({ path: path.join(process.env.QA_SHOTS, 'match-card.png') })
    }
    const [saved] = await Promise.all([
      page.waitForResponse(
        (res) => res.url() === base + '/api/state' && res.request().method() === 'PUT',
      ),
      btn('Save draft').click(),
    ])
    assert.ok(saved.ok(), 'The saved draft should pass backend validation')
    await page.locator('.questions-grid').waitFor()
    await page.locator('.sync.saved').waitFor()
    const after = await state()
    const decisions = after.data.decisions
    assert.equal(decisions.length, original.length, 'Reusing decisions must not add one')
    const owner = decisions.find((d) => d.id === primaryId)
    assert.equal(owner.questions.length, primary.questions.length + 1)
    assert.deepEqual(owner.questions.slice(0, -1), primary.questions)
    assert.equal(owner.rule, primary.rule)
    assert.equal(owner.revision, primary.revision)
    assert.deepEqual(
      decisions.find((d) => d.id === secondary.id),
      secondary,
    )
    const q = owner.questions.at(-1)
    assert.equal(q.prompt, prompt)
    assert.equal(q.referenceAnswer, answer)
    assert.equal(q.criteria.length, 2)
    assert.equal(q.placement.kind, 'multiple')
    assert.equal(q.placement.source, 'manual')
    const { id, title, revision, rule, scope, exceptions } = secondary
    assert.deepEqual(q.linkedDecisions, [{ id, title, revision, rule, scope, exceptions }])
    const all = decisions.flatMap((d) => d.questions)
    assert.equal(all.length, original.flatMap((d) => d.questions).length + 1)
    assert.equal(all.filter((item) => item.prompt === prompt).length, 1)

    const hash = '#decision/' + primaryId + '/questions/' + q.id
    const editor = page.getByRole('textbox', { name: 'Prompt shown to the agent', exact: true })
    for (const reload of [false, true]) {
      if (reload) await page.reload()
      await editor.waitFor()
      assert.equal(new URL(page.url()).hash, hash)
      assert.equal(await editor.inputValue(), prompt, 'Deep link must select the appended question')
    }
    const sidebar = page.locator('#studio-navigation')
    const catalog = sidebar.getByRole('link', { name: 'Questions', exact: true })
    if (await catalog.isVisible()) {
      await catalog.click()
    } else {
      assert.equal(await sidebar.getByRole('button', { name: 'More tools' }).count(), 0)
      await page.keyboard.press('Control+k')
      const search = page.getByRole('dialog', { name: 'Search this project' })
      const library = search.getByRole('button', { name: /Question library · All studies/ })
      assert.equal(await library.count(), 0)
      await search.getByRole('searchbox').fill('Question library')
      await library.click()
    }
    await page.locator('.question-catalog').waitFor()
    if (process.env.QA_SHOTS)
      await page.screenshot({ path: path.join(process.env.QA_SHOTS, 'catalog.png') })
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    if (process.env.QA_SHOTS)
      await page.screenshot({ path: path.join(process.env.QA_SHOTS, 'catalog-mobile.png') })
    await page.setViewportSize({ width: 1460, height: 950 })
    const result = page.locator('.catalog-item').filter({ hasText: prompt })
    assert.equal(await result.count(), 1, 'A shared question appears once in the catalog')
    assert.equal(await result.locator('.catalog-question').getAttribute('href'), hash)
    assert.equal(await result.locator('.catalog-links a').count(), 2)
    await btn('New question').click()
    const dialog = page.getByRole('dialog', { name: 'New question' })
    await dialog.getByRole('combobox').selectOption(trial)
    await dialog.getByRole('button', { name: 'Start question' }).click()
    await page.waitForURL(trialUrl)
    await structure()
    await card
      .getByText(/Duplicate question/i)
      .first()
      .waitFor()
    assert.ok(
      await btn('Save draft').isDisabled(),
      'An identical same-trial prompt cannot be saved',
    )
    assert.equal(await card.locator('.match-duplicates a').first().getAttribute('href'), hash)
    assert.equal((await state()).version, after.version)
    assert.equal(requests.length, 1, 'Duplicate detection must work locally')
    // An older running server still supports a confirmed coverage check. No need to interrupt a sign-in.
    await btn('Back').click()
    legacy = true
    await page
      .getByLabel('Pasted material')
      .fill(material.replace('PX17', 'PX18').replace('PX17', 'PX18'))
    await btn('Structure locally').click()
    await card.getByText(/Rule coverage/).waitFor()
    await card.getByRole('button', { name: 'Compare with AI' }).click()
    await page.getByText('Decision coverage · Preview').waitFor()
    assert.equal(requests.length, 1)
    await confirm.click()
    await card.getByText(/AI comparison/).waitFor()
    assert.equal(requests[1].operation, 'judge')
    assert.ok(!JSON.stringify(requests[1].payload).includes(answer))
    await card.getByRole('button', { name: 'Change', exact: true }).click()
    await placement.selectOption('existing')
    await page.getByLabel('Primary decision', { exact: true }).selectOption(secondary.id)
    await page.setViewportSize({ width: 390, height: 844 })
    const modal = page.getByRole('dialog', { name: 'Review question and rubric' })
    assert.ok(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.QA_SHOTS)
      await page.screenshot({ path: path.join(process.env.QA_SHOTS, 'placement-mobile.png') })
    await btn('Save draft').click()
    const revisionDialog = page.getByRole('dialog', { name: 'Start a new revision?' })
    await revisionDialog.getByRole('button', { name: 'Cancel' }).click()
    assert.equal((await state()).version, after.version)
    await btn('Save draft').click()
    await revisionDialog.getByRole('button', { name: 'Create revision' }).click()
    await page.locator('.questions-grid').waitFor()
    await page.locator('.sync.saved').waitFor()
    const revised = (await state()).data.decisions.find((item) => item.id === secondary.id)
    assert.equal(revised.revision, secondary.revision + 1)
    assert.equal(revised.status, 'draft')
    assert.deepEqual(revised.history, secondary.history)
    assert.equal(revised.questions.length, secondary.questions.length + 1)
    assert.deepEqual(revised.questions.slice(0, -1), secondary.questions)
    assert.deepEqual(errors, [])
    console.log(
      'Offline comparison, placement, snapshots, deep links, catalog and duplicate checks passed',
    )
  } catch (error) {
    const file = path.join(process.env.QA_SHOTS || os.tmpdir(), 'placement-failed.png')
    await page.screenshot({ path: file }).catch(() => {})
    console.error(file, (await page.locator('body').innerText()).slice(-1800))
    throw error
  } finally {
    await browser.close()
  }
}

run()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => fixture.kill())
