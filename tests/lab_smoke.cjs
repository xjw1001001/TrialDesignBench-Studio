/* Run after building Studio with Playwright and the native Python test environment.
   No Studio service, provider or database is used. Every browser request is intercepted. */
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const { chromium } = require('playwright')

const origin = 'http://studio.test'
const dist = path.resolve(process.env.STUDIO_TEST_DIST || path.join(__dirname, '../dist'))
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

async function downloadJson(page, container) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    container.getByRole('button', { name: 'Private comparison' }).click(),
  ])
  assert.match(download.suggestedFilename(), /^private_.*\.json$/)
  const chunks = []
  for await (const chunk of await download.createReadStream()) chunks.push(chunk)
  await download.delete()
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function checkLayout(page, name, focus) {
  for (const width of [390, 1460]) {
    await page.setViewportSize({ width, height: 940 })
    if (focus) await focus.scrollIntoViewIfNeeded()
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(extra <= 1, name + ' overflows by ' + extra + 'px at ' + width + 'px')
    // A mobile card layout must never separate a verdict from its column label.
    for (const table of await page.locator('.lab-matrix table, .judge-stats table').all()) {
      const aligned = await table.evaluate((node) => {
        const headings = Array.from(node.tHead.rows[0].cells, (c) => c.getBoundingClientRect())
        return Array.from(node.tBodies[0].rows).every((row) =>
          headings.every((h, i) => {
            const cell = row.cells[i].getBoundingClientRect()
            return Math.abs(cell.left - h.left) < 1 && Math.abs(cell.right - h.right) < 1
          }),
        )
      })
      assert.ok(aligned, name + ' has misaligned column labels at ' + width + 'px')
    }
    if (process.env.QA_SHOTS) {
      await page.screenshot({
        path: path.join(process.env.QA_SHOTS, name + '-' + width + '.png'),
        animations: 'disabled',
        fullPage: !focus,
      })
    }
  }
}

async function run() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({
      serviceWorkers: 'block',
      viewport: { width: 1460, height: 940 },
    })
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const file = url.pathname
      if (url.origin === origin && request.method() === 'GET') {
        if (file === '/api/state') return route.fulfill({ json: snapshot })
        if (file === '/') return route.fulfill({ path: path.join(dist, 'index.html') })
        if (/^\/(?:studio\.svg|assets\/[\w.-]+)$/.test(file))
          return route.fulfill({ path: path.join(dist, file) })
      }
      errors.push('Unexpected request ' + request.method() + ' ' + file)
      return route.abort()
    })
    await page.goto(origin)
    await page.locator('nav a[href="#coverage"]').click()
    await page.getByLabel('Filter by trial').selectOption('synthetic-visit')
    const metrics = page.locator('.cov-metrics b')
    assert.deepEqual(await metrics.allTextContents(), ['2', '2 / 2', '2', '2 / 2'])
    const category = page.getByRole('button', {
      name: 'Other, 2 of 2 decisions with questions, 2 scored',
    })
    await category.click()
    assert.equal(await category.getAttribute('aria-pressed'), 'true')
    assert.equal(await page.locator('.cov-row').count(), 2)
    await checkLayout(page, 'coverage')
    await page.getByRole('button', { name: /Awaiting scores/ }).click()
    await page.getByText('No decisions match this filter.').waitFor()
    await page.getByRole('button', { name: /All decisions/ }).click()
    await page.locator('.cov-questions[href="#questions/window"]').click()
    await page.waitForURL('**/#questions/window')

    await page.locator('nav a[href="#lab"]').click()
    const lab = page.locator('.evaluation-lab')
    await lab.getByRole('heading', { name: 'Saved responses' }).waitFor()
    assert.deepEqual(await lab.locator('.lab-run strong').allTextContents(), ['62.5%', '100.0%'])
    assert.deepEqual(await lab.locator('.lab-delta').allTextContents(), ['Reference', '+37.5 pp'])
    const rows = lab.locator('.lab-matrix tbody tr')
    assert.equal(await rows.count(), 2)
    await lab.getByRole('checkbox', { name: 'Different verdicts (1)' }).check()
    assert.equal(await rows.count(), 1)
    await rows.getByRole('button', { name: /P-001/ }).click()
    const details = lab.locator('.lab-inspect')
    assert.match(await details.innerText(), /Synthetic answer 2 for P-001/)
    assert.deepEqual(await details.locator('.lab-mark strong').allTextContents(), [
      'unclear',
      'pass',
      'pass',
      'pass',
    ])
    await checkLayout(page, 'evaluation-lab')
    await lab.getByRole('button', { name: 'Decisions', exact: true }).click()
    assert.equal(await rows.count(), 2)
    assert.deepEqual(await rows.first().locator('td').allTextContents(), ['25.0%', '100.0%'])
    const comparison = await downloadJson(page, lab)
    assert.deepEqual(
      comparison.runs.map((r) => r.score),
      [0.625, 1],
    )
    assert.deepEqual(
      comparison.questions.map((q) => q.differs),
      [true, false],
    )
    await lab.getByLabel('Comparison set').selectOption('manual-1')
    assert.equal(await lab.locator('.lab-run').count(), 1)

    await lab.getByRole('link', { name: 'Open evaluation' }).click()
    await page.waitForURL('**/#exports/synthetic-visit')
    await page.locator('.score-history .action-row').filter({ hasText: 'Report ai-1' }).click()
    const pair = page.locator('.rating-pair')
    await pair.getByRole('heading', { name: 'Human and model ratings' }).waitFor()
    assert.deepEqual(await pair.locator('.ai-metrics b').allTextContents(), [
      '62.5%',
      '62.5%',
      '75.0%',
    ])
    await pair.getByText(/Verdict counts .*κ 0\.43/).click()
    assert.equal(await pair.locator('.judge-stats td.matched').innerText(), '3')
    assert.equal(await pair.locator('.judge-stats td.different').innerText(), '1')
    await checkLayout(page, 'rating-comparison', pair.locator('.judge-stats'))
    const rating = await downloadJson(page, pair)
    assert.equal(rating.attempt.id, 'run-1')
    assert.equal(rating.agreement.same, 3)
    assert.equal(rating.judgeStats.matrix.fail.unclear, 1)
    assert.ok(Math.abs(rating.judgeStats.kappa - 3 / 7) < 1e-8)
    await pair.getByRole('link', { name: 'Review disagreements' }).click()
    await page.waitForURL('**/#feedback/ai-1')
    await page.getByRole('button', { name: 'Disagreements · 1' }).click()
    assert.equal(await page.locator('.loop-list button').count(), 1)
    await page.getByText(/Disagrees on this answer/).waitFor()
    await page.getByText(/Source evidence · 1/).click()
    await page
      .getByText(/Protocol A accepts observations/)
      .first()
      .waitFor()
    await checkLayout(page, 'feedback-disagreement')
    assert.deepEqual(errors, [])
    console.log('Coverage, evaluation lab, paired ratings and feedback navigation passed offline.')
  } finally {
    await browser.close()
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
