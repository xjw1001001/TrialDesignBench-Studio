// Run against a fresh tests/serve_paper_fixture.py --mixed with the same STUDIO_TEST_PORT.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')

const port = Number(process.env.STUDIO_TEST_PORT)
assert(Number.isInteger(port) && port > 0 && port <= 65535 && port !== 8765, 'Set a disposable test port.')
const base = 'http://127.0.0.1:' + port
const trial = 'synthetic-visit'

async function read(path) {
  const res = await fetch(base + path, { redirect: 'error' })
  assert.equal(res.status, 200)
  return res.json()
}

async function run() {
  assert.deepEqual(await read('/api/paper-fixture'), { offline: true, mixed: true, trial })
  assert.equal((await read('/api/state')).data.practice, true)
  assert.equal((await read('/api/scoring-policy')).scoringVersion, '2')
  const status = await read('/api/ai/status')
  for (const role of ['author', 'answer', 'judge']) assert.equal(status.models[role], 'offline-fixture')
  assert.equal(status.count, 0, 'Start a fresh mixed fixture.')
  const browser = await chromium.launch({ channel: process.env.STUDIO_BROWSER_CHANNEL || 'chrome' })
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 930 }, serviceWorkers: 'block' })
    const errors = []
    page.setDefaultTimeout(8000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => {
      if (r.status() >= 400 && r.url().startsWith(base + '/api/')) errors.push([r.status(), r.url()])
    })
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin === base || ['blob:', 'data:'].includes(url.protocol)) return route.continue()
      errors.push('Attempted external request')
      return route.abort()
    })
    const by = name => page.getByRole('button', { name, exact: typeof name === 'string' }).first().click()
    const shown = text => page.getByText(text).first().waitFor()
    const preview = async label => {
      await by(label)
      await page.locator('dialog details summary').click()
      return JSON.parse(await page.locator('dialog pre').nth(1).innerText())
    }
    const confirm = async () => {
      const result = page.waitForResponse(r =>
        r.request().method() === 'GET' && /\/api\/papers\/[a-f0-9]+$/.test(r.url()))
      await page.getByTestId('paper-confirm').click()
      await result
      await page.locator('dialog').waitFor({ state: 'hidden' })
    }
    const version = () => new URLSearchParams(page.url().split('?')[1]).get('edition')
    const item = page.getByTestId('paper-item-L-001')
    await page.goto(base + '/#workflow?mode=paper&trial=' + trial)
    await shown('preserve every Add and Deduct')
    await page.getByTestId('paper-import').click()
    await item.waitFor()
    const originalURL = page.url()
    const original = '/api/papers/' + version()
    const { edition } = await read(original)
    assert.equal(edition.scoreAdapter, 'paper.mixed.v2')
    assert.deepEqual(edition.origins['L-001'].criterionIds, ['window-Low', 'window-High'])
    await by('Test questions')
    const blind = await preview('Preview blind answers')
    assert.deepEqual(Object.keys(blind.questions[0]).sort(), ['id', 'prompt'])
    assert.doesNotMatch(JSON.stringify(blind), /criteria|scoring|Deduct|every other study|window-Low/)
    await confirm()
    await by('Grade answers')
    const judge = await preview('Preview grading')
    assert.deepEqual(judge.questions[0].criteria.map(c => c.scoring), ['Deduct', 'Add'])
    assert(judge.questions[0].criteria.every(c => !('importance' in c)))
    await confirm()
    await by('Review findings')
    await shown('Gross 3 / 3 · Raw penalty 1 · Net 66.7%')
    await shown('Deduct · Low')
    await shown('FAIL · Penalty applied')
    await page.locator('dialog textarea').fill('One unsupported generalization. Retain this deduction.')
    await by('Record decision')
    await page.locator('dialog').waitFor({ state: 'hidden' })
    await page.getByRole('navigation', { name: 'Study workflow' }).getByRole('button', { name: 'Finalize' }).click()
    await by('Freeze candidate')
    await by('Confirm freeze')
    await shown('Frozen candidate')
    const frozen = await read(original)
    const history = frozen.scoreHistory
    assert.equal(history.original.policy.scoringVersion, '2')
    assert.equal(history.original.policy.adapter, 'paper.mixed.v2')
    assert.equal(history.original.items[0].penalty, 1)
    assert.equal(history.original.items[0].score, 2 / 3)
    assert(Math.abs(history.original.rubricPenalty - 1 / 6) < 1e-12)
    const calls = (await read('/api/ai/status')).count
    assert.equal(calls, 4)
    await page.reload()
    await by('Recompute separately')
    await by('Confirm local calculation')
    await shown('Separate calculation ·')
    const saved = await read(original)
    assert.deepEqual(saved.scoreHistory.original, history.original)
    assert.equal(saved.scoreHistory.recomputations.length, 1)
    assert.equal(saved.scoreHistory.recomputations[0].items[0].penalty, 1)
    assert.equal((await read('/api/ai/status')).count, calls)
    const scores = page.getByRole('region', { name: 'Score history' })
    await scores.locator('summary').first().click()
    await shown('Mean score lost to deductions · 16.7%')
    await page.setViewportSize({ width: 390, height: 844 })
    assert(await scores.evaluate(n => n.scrollWidth <= n.clientWidth + 1))
    await page.setViewportSize({ width: 1360, height: 930 })
    await by('Export files')
    const [file] = await Promise.all([page.waitForEvent('download'), by('Public question manifest')])
    const manifest = JSON.parse(readFileSync(await file.path(), 'utf8'))
    assert.doesNotMatch(JSON.stringify(manifest), /criteria|scoring|Deduct|penalty|window-Low|every other study/)
    await by('Close')

    // Change weights and split only the Add parent. The answer can be reused, the grade cannot.
    await item.click()
    await by('Edit in new version')
    await by(/^Scoring ·/)
    const scoring = n => page.getByLabel('Scoring ' + n, { exact: true })
    assert.equal(await scoring(1).inputValue(), 'Deduct')
    assert.equal(await page.getByRole('button', { name: 'Split into diagnostic checks' }).count(), 1)
    await scoring(2).selectOption('Deduct')
    await by('Save question')
    await shown('Include at least one Add criterion')
    await scoring(2).selectOption('Add')
    await page.getByLabel('Importance 1').selectOption('High')
    await page.getByLabel('Importance 2').selectOption('Low')
    await by('Split into diagnostic checks')
    assert(await scoring(2).locator('option[value="Deduct"]').isDisabled())
    await page.getByLabel('Check 2.1').fill('Identifies day 30.')
    await page.getByLabel('Check 2.2').fill('Includes the endpoint.')
    await by('Save question')
    await page.waitForURL(u => u.hash.includes('edition=') && !u.hash.includes(edition.id))
    await item.waitFor()
    const revised = '/api/papers/' + version()
    const ungraded = await read(revised)
    assert.deepEqual(ungraded.reviews['L-001'].answer, frozen.reviews['L-001'].answer)
    assert(!ungraded.reviews['L-001'].grade)
    await by('Test questions')
    const regrade = await preview('Preview grading')
    assert.deepEqual(regrade.questions[0].criteria.map(c => c.scoring), ['Deduct', 'Add', 'Add'])
    await confirm()
    await by('Review findings')
    await shown('Gross 1 / 1 · Raw penalty 3 · Net 0%')
    const row = (await read(revised)).reviews['L-001']
    assert.equal(row.counts.pass, 1)
    assert.equal(row.counts.fail, 1)
    await by('Close')
    await by('Compare models')
    await page.getByTestId('model-comparison').locator('select').first().selectOption('L-001')
    await shown('This rubric has no High Add criteria')
    await by('Close')
    assert.deepEqual((await read(original)).scoreHistory, saved.scoreHistory)
    assert.equal((await read('/api/ai/status')).count, calls + 1)

    await page.goto(originalURL + '&tab=finalize')
    await shown('Frozen candidate')
    await item.click()
    const [handoff] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'PUT' && r.url() === base + '/api/state'),
      page.waitForURL(/#workflow\//),
      by('Open guided review'),
    ])
    assert.equal(handoff.status(), 200)
    await handoff.finished()
    const session = (await read('/api/state')).data.projects[0].guided[0]
    assert.deepEqual(session.heldDraft.questions[0].criteria.map(c => [c.id, c.scoring]),
      [['window-Low', 'Deduct'], ['window-High', 'Add']])
    assert.deepEqual(errors, [])
    console.log('Passed mixed paper import, blind grading, freeze, recompute, revision, zero floor and Guided handoff.')
  } finally {
    await browser.close()
  }
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
