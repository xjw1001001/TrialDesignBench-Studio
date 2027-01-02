// A disposable copy of the public Studio seed. No submissions or model calls.
const assert = require('node:assert/strict')
module.exports = async function checkVariants(browser, origin, capture) {
  const context = await browser.newContext()
  context.setDefaultTimeout(7500)
  const errors = []
  context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)))
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (
      u.origin !== origin ||
      ['/api/ai/run', '/api/judge-calibration/create'].includes(u.pathname)
    ) {
      errors.push(u.pathname)
      return route.abort()
    }
    return route.continue()
  })
  const page = await context.newPage()
  await page.goto(origin + '/#critic')
  const row = page.locator('.critic-row').filter({ hasText: 'Non-immune SAE' })
  await row.getByRole('button', { name: 'Critic Agent' }).click()
  const dialog = page.getByRole('dialog', { name: 'Critic Agent' })
  await dialog.getByRole('button', { name: /Test answers/ }).click()
  await dialog.getByText('Generate local variants', { exact: false }).click()
  const selector = dialog.getByLabel('Local variant', { exact: true })
  await selector.waitFor()
  assert.match(await selector.innerText(), /Later cutoff in R, same result/)
  assert.match(await selector.innerText(), /Equivalent R window/)
  assert.match(await selector.innerText(), /R and explanation disagree/)
  await dialog.getByRole('button', { name: 'Edit as test answer' }).click()
  const editor = dialog.getByPlaceholder('Enter a hypothetical response', { exact: false })
  const candidate = await editor.inputValue()
  assert.match(candidate, /max\(stop_day/)
  assert.match(candidate, /60 days elapsed/)
  assert.doesNotMatch(candidate, /same result|reference cutoff|day 116|Local rule|reject/)
  const add = dialog.getByRole('button', { name: 'Add test answer' })
  assert(await add.isDisabled())
  await editor.fill(candidate.replace('max(stop_day', 'max( stop_day'))
  await dialog.getByLabel('Expected result').selectOption('reject')
  await add.click()
  const [saved] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/state') && r.request().method() === 'PUT'),
    dialog.getByRole('button', { name: 'Save critique' }).click(),
  ])
  assert.equal(saved.status(), 200)
  const [author] = await Promise.all([
    context.waitForEvent('page'),
    dialog.getByRole('link', { name: 'Develop calibration' }).click(),
  ])
  await author.getByRole('button', { name: 'Generate answers' }).click()
  await author.getByText('Critic Agent · 1 suggestions').waitFor()
  const drafts = author.locator('.jc-drafts')
  assert.match(await drafts.innerText(), /Equivalent R window/)
  assert.match(await author.getByLabel('Candidate replacement').inputValue(), /max\(stop_day/)
  await capture(author, 'rationale-development')
  await author.getByText(/Your test answer ·/).click()
  await author.getByText('One changed field', { exact: false }).waitFor()
  await author.getByRole('button', { name: 'Add to variants' }).click()
  const field = author.getByLabel('Candidate replacement')
  assert.match(await field.inputValue(), /max\( stop_day/)
  assert.doesNotMatch(await field.inputValue(), /Inputs used|Reported value|R code:/)
  assert.equal(await author.getByLabel('Changed field').inputValue(), 'code')
  await author.getByRole('button', { name: 'Regenerate local answers' }).click()
  await drafts.getByText('Your test answer', { exact: false }).click()
  assert.match(await field.inputValue(), /max\( stop_day/)
  assert.deepEqual(errors, [])
  await context.close()
  console.log(
    'PASS: public TEAE variants → editable Critic answer → saved one-field R change → calibration. No freeze.',
  )
}
