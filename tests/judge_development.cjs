/* Called from judge_calibration_smoke.cjs with a disposable synthetic Studio. */
const assert = require('node:assert/strict')
module.exports = async function development(browser, origin, capture) {
  const context = await browser.newContext({ viewport: { width: 1380, height: 950 } })
  context.setDefaultTimeout(6500)
  const failures = []
  const sends = []
  context.on('page', (page) => page.on('pageerror', (e) => failures.push(e.message)))
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || url.pathname === '/api/ai/run') {
      sends.push(url.pathname)
      return route.abort()
    }
    return route.continue()
  })
  const studio = await context.newPage()
  await studio.goto(origin + '/#critic')
  const row = studio.locator('.critic-row').filter({ hasText: 'Visit eligibility' })
  await row.getByRole('button', { name: 'Critic Agent' }).click()
  const dialog = studio.getByRole('dialog', { name: 'Critic Agent' })
  await dialog.getByRole('button', { name: /Test answers/ }).click()
  const synthetic = 'Yes. Day 30 counts only when the visit was remote.'
  await dialog.getByPlaceholder('Enter a hypothetical response', { exact: false }).fill(synthetic)
  await dialog.getByRole('button', { name: 'Add test answer' }).click()
  await dialog.getByLabel('Review note').fill('PRIVATE_COORDINATOR_NOTE')
  const [saved] = await Promise.all([
    studio.waitForResponse((r) => r.url().endsWith('/api/state') && r.request().method() === 'PUT'),
    dialog.getByRole('button', { name: 'Save critique' }).click(),
  ])
  assert.equal(saved.status(), 200)
  const [page] = await Promise.all([
    context.waitForEvent('page'),
    dialog.getByRole('link', { name: 'Develop calibration' }).click(),
  ])
  await page.getByText(/Generating answers reserves/).waitFor()
  assert.equal(await page.locator('.jc-drafts button').count(), 0)
  await page.getByLabel('New question split').selectOption('holdout')
  await page.getByRole('button', { name: 'Generate answers' }).click()
  await page.getByText('Critic Agent · 1 suggestions').waitFor()
  assert(await page.getByLabel('New question split').isDisabled())
  assert(!page.url().includes('Day'))
  assert.equal(
    await page.getByLabel('Reference Answer', { exact: true }).inputValue(),
    'Yes. Day 30 is the last included day.',
  )
  assert.doesNotMatch(await page.locator('body').innerText(), /PRIVATE_COORDINATOR_NOTE/)
  assert((await page.locator('.jc-drafts button').count()) >= 3)
  const picker = page.getByLabel('Approved Studio question')
  await picker.selectOption('1')
  assert(await page.getByLabel('Candidate replacement').isDisabled())
  await picker.selectOption('0')
  assert(await page.getByLabel('Candidate replacement').isEnabled())
  await capture(page, 'from-critic')
  await page.getByText(/Your test answer ·/).click()
  await page.getByRole('button', { name: 'Add to variants' }).click()
  const editor = page.getByLabel('Candidate replacement')
  assert.equal(await editor.inputValue(), synthetic)
  const changed = 'Yes. All visits count, even on day 31.'
  await editor.fill(changed)
  await page.getByRole('button', { name: 'Regenerate local answers' }).click()
  await page.locator('.jc-drafts button').filter({ hasText: 'Your test answer' }).click()
  assert.equal(await editor.inputValue(), changed)
  const [preview] = await Promise.all([
    page.waitForRequest((r) => r.url().endsWith('/api/ai/preview')),
    page.getByRole('button', { name: 'Ask Critic Agent' }).click(),
  ])
  const body = preview.postDataJSON()
  assert.equal(body.operation, 'critic')
  assert.deepEqual(Object.keys(body.payload).sort(), [
    'criteria',
    'evidence',
    'kind',
    'prompt',
    'rule',
  ])
  assert.equal(body.payload.evidence.length, 1)
  assert(!JSON.stringify(body).includes('last included day.'))
  assert(!JSON.stringify(body).includes(changed))
  await page
    .getByRole('dialog', { name: /Preview/ })
    .getByLabel('Close', { exact: true })
    .click()
  await page.setViewportSize({ width: 390, height: 860 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await capture(page, 'from-critic-mobile')
  await page.getByLabel('Author ID').fill('test-author')
  await page.getByLabel('Reviewer 1 ID').fill('test-r1')
  await page.getByLabel('Reviewer 2 ID').fill('test-r2')
  await page.getByRole('checkbox').check()
  const [freeze] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/judge-calibration/create')),
    page.getByRole('button', { name: /Freeze \d+ answers/ }).click(),
  ])
  assert.equal(
    freeze.status(),
    200,
    freeze.status() === 200 ? '' : (await freeze.text()).slice(0, 300),
  )
  const record = (await freeze.json()).review.assignment.item
  assert.equal(record.origin.question, 'q-window')
  assert.equal(record.split, 'holdout')
  assert.equal(record.variants.filter((v) => v.replacement === changed).length, 1)
  const first = await page.getByLabel('Private link 1').inputValue()
  const blind = await browser.newPage()
  const requests = []
  blind.on('request', (r) => {
    const url = new URL(r.url())
    if (url.pathname.startsWith('/api/')) requests.push(url.pathname)
  })
  await blind.goto(first)
  await blind.getByText('Independent assessment').waitFor()
  assert.deepEqual(requests, ['/api/scoring-policy', '/api/judge-calibration/open'])
  assert.doesNotMatch(
    await blind.locator('body').innerText(),
    /PRIVATE_COORDINATOR_NOTE|Your test answer|Critic Agent|test-r2|test-author/,
  )
  await blind.close()
  assert.deepEqual(failures, [])
  assert.deepEqual(sends, [])
  await context.close()
  console.log(
    'PASS: saved Critic probe → approved question → local edits → preview only → frozen edition → blind view.',
  )
}
