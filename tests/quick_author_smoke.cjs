/* Offline, disposable browser test. Pass the DAPA-HF SAP v3.0 PDF as argument.
   Requires Playwright, built dist, and the Python test environment on PYTHONPATH. */
const { chromium } = require('playwright')
const { spawn } = require('node:child_process')
const path = require('node:path')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const pdf = fs.readFileSync(process.argv[2])
const child = spawn(
  process.env.STUDIO_PYTHON || 'python',
  ['-B', path.join(__dirname, 'serve_ai_fixture.py')],
  {
    env: { ...process.env, STUDIO_TEST_PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  },
)
const ready = new Promise((resolve, reject) => {
  child.once('error', reject)
  child.once('exit', (code) => reject(new Error('Fixture stopped ' + code)))
  child.stderr.on('data', (d) => {
    const url = d.toString().match(/http:\/\/127.0.0.1:\d+/)
    if (url) resolve(url[0])
    else process.stderr.write(d)
  })
})
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function run() {
  const base = await ready
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1460, height: 950 } })
  page.setDefaultTimeout(9000)
  const errors = []
  const requests = []
  const btn = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
  const shot = async (name) => {
    if (process.env.QA_SHOTS)
      await page.screenshot({ path: path.join(process.env.QA_SHOTS, name + '.png') })
  }
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.on('request', (r) => {
    if (r.url().includes('/api/ai/run')) requests.push(r.url())
  })
  await page.route('**/*', (r) => {
    if (
      r
        .request()
        .url()
        .startsWith(base + '/')
    )
      return r.continue()
    if (r.request().url().endsWith('/NCT03036124/SAP_001.pdf'))
      return r.fulfill({
        contentType: 'application/pdf',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: pdf,
      })
    return r.abort()
  })
  try {
    await page.goto(base + '/#trials')
    await btn('Add trial').first().click()
    await btn(/First time/).click()
    await btn('Use example values').click()
    await shot('guide')
    await btn(/Import SAP/).click()
    await page
      .getByText(/52 pages/)
      .last()
      .waitFor()
    await page.getByRole('checkbox', { name: /Remember original/ }).check()
    await page.getByRole('dialog').getByRole('button', { name: 'Add trial' }).click()
    await btn('Link both sections').waitFor()
    const trialUrl = page.url()
    await page.locator('.pdf-scroll canvas').first().waitFor()
    await btn('Link both sections').click()
    await page.locator('.quick-quote').first().waitFor()
    assert.equal(await page.locator('.quick-quote').count(), 3)
    await wait(850)
    await shot('reader')
    await btn('View worked example').click()
    await page.getByText('14 points').waitFor()
    await page.getByLabel('Safety row 2').fill('Updated')
    assert.match(await page.getByLabel('Criterion 4', { exact: true }).inputValue(), /Updated/)
    await page.getByLabel('Safety row 2').fill('Dapagliflozin')
    await shot('worked')
    const folds = page.locator('.draft-review > details.fold-section > summary')
    assert.equal(await folds.count(), 3)
    for (const header of await folds.all()) await header.click()
    await page.locator('.draft-review .draft-grid').waitFor({ state: 'hidden' })
    await shot('worked-folded')
    await btn('Reading view').click()
    await page.locator('.question-reading .read-answer-grid').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.question-reading').waitFor({ state: 'hidden' })
    for (const header of await folds.all()) await header.click()
    assert.equal(await page.getByLabel('Safety row 2').inputValue(), 'Dapagliflozin')
    await btn('Back').click()
    await page.getByLabel('Question idea').fill('fixture:missing')
    await btn('Draft with AI').click()
    assert.equal(requests.length, 0)
    await btn(/Send 1 request/).click()
    await page.locator('.quick-panel [role=alert]').waitFor()
    await page
      .getByLabel('Question idea')
      .fill('Compare the treatment groups after a dosing error.')
    await btn('Draft with AI').click()
    await btn(/Send 1 request/).click()
    await page.getByText(/AI draft · offline-fixture/).waitFor()
    assert.ok((await page.getByLabel('Reference answer', { exact: true }).inputValue()).trim())
    await btn('Save draft').click()
    await page.locator('.question-head').waitFor()
    await page.locator('.sync.saved').waitFor()
    assert.equal(requests.length, 2)
    console.log('AI preview, missing evidence and save passed')
    await page.goto(trialUrl)
    await btn('Paste').click()
    await btn('Link both sections').click()
    await page
      .getByLabel('Pasted material')
      .fill(
        'Question: Assign each patient to an analysis group for both outcomes.\nAnswer:\n| Patient | Treatment history | Efficacy | Safety |\n|---|---|---|---|\n|001|Placebo only|Dapagliflozin|Placebo|\n|002|Both|Dapagliflozin|Dapagliflozin|',
      )
    await btn('Structure locally').click()
    await page.getByText('12 points').waitFor()
    await page.getByLabel('Safety row 1').fill('Test group')
    assert.match(await page.getByLabel('Criterion 2', { exact: true }).inputValue(), /Test group/)
    await page.getByLabel('Safety row 1').fill('Placebo')
    await shot('table')
    assert.equal(requests.length, 2)
    await page.getByLabel('Set all weights').selectOption('Medium')
    await page.getByText('8 points').waitFor()
    await page.getByLabel('Weight 1', { exact: true }).selectOption('High')
    await page.getByText('9 points').waitFor()
    await btn('Submit for review').click()
    await btn('Confirm submission').click()
    await page.locator('.sync.saved').waitFor()
    await page.reload()
    await page.locator('.editor-top').waitFor()
    const snapshot = await (await page.request.get(base + '/api/state')).json()
    const created = snapshot.data.decisions.filter((d) => d.trialId === trialUrl.split('/').at(-1))
    console.log(
      'Saved items',
      created.map((d) => [d.status, d.questions[0].criteria.length, d.evidence.length]),
    )
    assert.equal(created.length, 2)
    const review = created.find((d) => d.status === 'review')
    assert.equal(review.questions[0].criteria.length, 4)
    assert.equal(review.evidence.length, 3)
    assert.equal(review.history.length, 1)
    await page.goto(trialUrl)
    // Exercise an explicit rule extension from the question-first manual path.
    const draftOwner = created.find((d) => d.status === 'draft')
    await btn('Link both sections').click()
    await btn('Manual').click()
    await btn('Write question').click()
    const manualPrompt = 'Which group should be reported for synthetic case Q3?'
    await page.getByLabel('Question shown to the agent', { exact: true }).fill(manualPrompt)
    await page.locator('.match-card').getByRole('button', { name: 'Change', exact: true }).click()
    await page.getByLabel('Placement type').selectOption('extend')
    await page.getByLabel('Primary decision', { exact: true }).selectOption(draftOwner.id)
    const addition = 'For this synthetic example, both assignments are known.'
    await page.getByLabel('Additional condition').fill(addition)
    await btn('Save draft').click()
    await btn('Confirm extension').click()
    await page.locator('.questions-grid').waitFor()
    await page.locator('.sync.saved').waitFor()
    const extended = (
      await (await page.request.get(base + '/api/state')).json()
    ).data.decisions.find((d) => d.id === draftOwner.id)
    assert.equal(extended.exceptions, addition)
    assert.equal(extended.questions.length, 2)
    assert.equal(extended.questions[1].prompt, manualPrompt)
    assert.equal(extended.questions[1].placement.kind, 'extend')
    assert.deepEqual(extended.questions[0], draftOwner.questions[0])
    assert.equal(requests.length, 2)
    await page.goto(trialUrl)
    await page.locator('.pdf-scroll canvas').first().waitFor()
    await btn('Remove saved copy').click()
    await page.getByText(/Browser copy removed/).waitFor()
    await page.reload()
    await btn('Link original PDF').click()
    await btn('Restore from ClinicalTrials.gov').click()
    await page.locator('.pdf-scroll canvas').first().waitFor()
    await btn('Text').click()
    await page.getByLabel('Search source').fill('safety analysis set')
    await page.getByLabel('Source section').selectOption('p17')
    await page.getByLabel('Search source').clear()
    assert.equal(await page.getByLabel('Source section').inputValue(), 'p17')
    await page.locator('.extracted').evaluate((el) => {
      const r = document.createRange()
      const sel = window.getSelection()
      r.selectNodeContents(el)
      sel.removeAllRanges()
      sel.addRange(r)
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
    await page.locator('.quick-quote').first().waitFor()
    await btn('Manual').click()
    await btn('Open full editor').click()
    await page.getByText('Linked evidence (1)').waitFor()
    await page.locator('.sync.saved').waitFor()
    await page.goto(trialUrl)
    await page.setViewportSize({ width: 393, height: 852 })
    await btn('Paste').click()
    await shot('mobile')
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      true,
    )
    assert.deepEqual(errors, [])
    console.log(
      'DAPA-HF offline paste, submission, reload, source navigation and manual flow passed.',
    )
  } catch (e) {
    console.error((await page.locator('body').innerText()).slice(-1600))
    await shot('failed')
    throw e
  } finally {
    await browser.close()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => child.kill())
