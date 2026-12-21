// Optional local smoke for an assembled public collection. Never targets an existing Studio.
const assert = require('node:assert/strict')
const { spawn, execFileSync } = require('node:child_process')
const { once } = require('node:events')
const { mkdtempSync } = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const os = require('node:os')
const { chromium } = require('playwright')

async function run() {
  const upstream = process.env.TDB_PUBLIC_REPO
  const sources = process.env.TDB_PUBLIC_INPUTS
  assert(upstream && sources)
  const root = path.resolve(__dirname, '..')
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'tdb-public-test-'))
  const server = net.createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = String(server.address().port)
  await new Promise((resolve) => server.close(resolve))
  const base = 'http://127.0.0.1:' + port
  const env = { ...process.env, STUDIO_DATA_DIR: scratch, NO_COLOR: '1' }
  const child = spawn(env.STUDIO_PYTHON || 'python', ['-B', 'scripts/dev.py', '--port', port], {
    env,
    cwd: root,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  let browser
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Test server did not start')), 30000)
      child.once('exit', () => {
        clearTimeout(timer)
        reject(Error('Test server stopped'))
      })
      child.stderr.on('data', (chunk) => {
        if (chunk.toString().includes(base)) {
          clearTimeout(timer)
          resolve()
        }
      })
    })
    for (let i = 0; i < 2; i++) {
      assert.equal(child.exitCode, null)
      const log = execFileSync(
        process.execPath,
        [
          '--import',
          'tsx',
          'scripts/public_progress.ts',
          '--upstream',
          upstream,
          '--sources',
          sources,
          '--port',
          port,
          '--apply',
        ],
        { encoding: 'utf8', windowsHide: true, cwd: root, env },
      )
      assert.match(log, i === 0 ? /Installed into/ : /Already installed/)
    }
    browser = await chromium.launch({
      channel: env.STUDIO_BROWSER_CHANNEL || 'chrome',
      headless: true,
    })
    const page = await browser.newPage({ viewport: { width: 1440, height: 980 } })
    const errors = []
    page.setDefaultTimeout(18000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
    )
    const capture = async (name) => {
      if (env.QA_SHOTS)
        await page.screenshot({ path: path.join(env.QA_SHOTS, 'published-' + name + '.png') })
    }
    await page.goto(base + '/#public/critic?q=RATIONALE-302+P-007')
    const item = page.getByRole('article', { name: 'RATIONALE-302 P-007' })
    await item.getByText(/loss to follow-up, but no matching wording/).waitFor()
    assert.equal(await page.locator('.critic-row').count(), 1)
    await capture('critic')
    await item.getByRole('button', { name: 'Critic Agent' }).click()
    const critic = page.getByRole('dialog', { name: 'Critic Agent', exact: true })
    await critic.getByText('Choose source passages').click()
    await critic.getByRole('searchbox').fill('censor')
    await critic.locator('.ca-quote mark').first().waitFor()
    await critic.getByRole('searchbox').fill('Page 21')
    await critic.locator('.ca-quote summary').filter({hasText:'Page 21'}).first().waitFor()
    await critic.locator('.ca-quote').first().getByRole('button', { name: 'Use' }).click()
    await capture('critic-source')
    const check = page.waitForResponse((r) => r.url().endsWith('/api/ai/preview'))
    await critic.getByRole('button', { name: 'Ask Critic Agent' }).click()
    const previewResponse = await check
    assert.equal(previewResponse.status(), 200)
    const critique = previewResponse.request().postDataJSON()
    assert.equal(critique.operation, 'critic')
    assert.equal(critique.payload.evidence.length, 1)
    assert.match(critique.payload.evidence[0], /censor/i)
    assert.match(critique.payload.evidence[0], /new anticancer treatment/i)
    await page.locator('dialog .ai-preview').waitFor()
    await page.keyboard.press('Escape')
    await critic.waitFor()
    await page.keyboard.press('Escape')
    await critic.waitFor({ state: 'hidden' })
    await page.goto(base + '/#public/agent/tdb-rationale-302/interim')
    await page.locator('.ag-ask').waitFor()
    assert.equal(await page.locator('#ag-verdict').inputValue(), 'absent')
    await page
      .locator('.ag-quote')
      .filter({ hasText: /no planned interim/i })
      .first()
      .waitFor()
    await capture('agent')
    const direction = page.getByLabel('Your direction', { exact: true })
    const suggestPreview = page.waitForResponse((r) => r.url().endsWith('/api/ai/preview'))
    await page.getByRole('button', { name: 'Suggest options', exact: true }).click()
    const suggestion = await suggestPreview
    assert.equal(suggestion.status(), 200)
    assert.match(suggestion.request().postDataJSON().payload.message, /Ask me one question/)
    await page.locator('dialog .ai-preview').waitFor()
    await page.keyboard.press('Escape')
    await direction.fill('用简明中文给出两个出题方向')
    const preview = page.waitForResponse((r) => r.url().endsWith('/api/ai/preview'))
    await page.getByRole('button', { name: 'Ask agent', exact: true }).click()
    const result = await preview
    assert.equal(result.status(), 200)
    assert.equal(result.request().postDataJSON().operation, 'consult')
    assert.match((await result.json()).content, /用简明中文给出两个出题方向/)
    await page.locator('dialog .ai-preview').waitFor()
    await page.keyboard.press('Escape')
    await direction.fill('')
    await page.getByRole('button', { name: 'Review plan', exact: true }).click()
    await page.getByRole('button', { name: /Prepare local drafts/ }).click()
    const review = page
      .locator('.ag-slot')
      .getByRole('button', { name: 'Review draft', exact: true })
    await review.first().waitFor()
    await page.locator('.sync.saved').waitFor()
    await page.reload()
    await review.first().waitFor()
    await page.getByRole('button', { name: 'Reject & retry' }).click()
    const change = 'Focus on a single monitoring committee decision.'
    await page.getByLabel(/What should change/).fill(change)
    await page.getByRole('button', { name: 'Reject proposal' }).click()
    const reuse = page.getByRole('checkbox', { name: /Use my feedback/ })
    assert.equal(await reuse.isChecked(), false)
    for (const use of [false, true]) {
      await reuse.setChecked(use)
      const pending = page.waitForResponse((r) => r.url().endsWith('/api/ai/preview'))
      await page.getByRole('button', { name: 'Draft with AI', exact: true }).click()
      const compose = await pending
      assert.equal(compose.status(), 200)
      assert.equal(compose.request().postDataJSON().operation, 'compose')
      assert.equal((await compose.json()).content.includes(change), use)
      await page.locator('dialog .ai-preview').waitFor()
      await page.keyboard.press('Escape')
    }
    await page.goto(base + '/#public/map')
    const map = page.locator('.study-map')
    const cell = (id, topic) => map.locator('[data-trial="' + id + '"][data-topic="' + topic + '"]')
    await cell('tdb-rationale-302', 'sample-size').waitFor()
    assert.equal(await cell('tdb-rationale-302', 'sample-size').innerText(), '3')
    assert.deepEqual(await map.locator('tbody [data-trial=""]').allTextContents(), [
      '4',
      '3',
      '6',
      '2',
      '3',
    ])
    assert.deepEqual(await map.locator('.map-stages b').allTextContents(), ['18', '0', '0', '0'])
    assert.equal(await map.locator('.map-empty').count(), 2)
    const finding = cell('tdb-rationale-302', 'interim')
    assert.match(await finding.innerText(), /Finding/)
    await finding.click()
    await page
      .locator('dialog')
      .getByText(/Recorded finding.*Explicitly absent/)
      .waitFor()
    await page.keyboard.press('Escape')
    await capture('map')
    await cell('tdb-rationale-302', 'others').click()
    await page.locator('dialog .map-check').getByText('Needs classification').waitFor()
    await page.keyboard.press('Escape')
    await map.getByRole('link', { name: 'Browse source papers' }).click()
    const scope = page.getByLabel('Paper coverage')
    await scope.selectOption('with')
    assert.equal(await page.locator('.public-paper').count(), 3)
    await page.getByRole('link', { name: '8 questions · Map' }).click()
    await cell('tdb-rationale-302', 'all').waitFor()
    assert.equal(await cell('tdb-rationale-302', 'all').innerText(), '8')
    await map.getByRole('link', { name: 'Browse source papers' }).click()
    await scope.selectOption('without')
    await page.getByLabel('Search public catalog').fill('NCT03036124')
    assert.equal(await page.locator('.public-paper').count(), 2)
    await page.goto(base + '/#public')
    await page.locator('.donut-wrap b').waitFor()
    assert.equal(await page.locator('.donut-wrap b').innerText(), '18')
    assert.equal(await page.locator('.trial-group').count(), 3)
    assert.equal(await page.locator('.catalog-item').count(), 18)
    await capture('overview')
    await page.locator('.public-summary a[href="#trials"]').click()
    await page.locator('.public-catalog summary').click()
    const search = page.getByLabel('Search public catalog')
    await search.fill('10.1200/jco-24-01818')
    await page.getByRole('link', { name: 'Open study' }).waitFor()
    await capture('catalog')
    await search.fill('')
    await page.locator('.public-paper').getByRole('button', { name: 'Add trial' }).first().click()
    const form = page.getByRole('dialog', { name: 'Add trial' })
    assert((await form.getByLabel('DOI', { exact: true }).inputValue()).startsWith('10.'))
    await form.getByRole('button', { name: 'Close', exact: true }).click()
    for (const id of ['tdb-achieve-1', 'tdb-kd-3-01', 'tdb-rationale-302']) {
      await page.goto(base + '/#trial/' + id)
      await page.locator('.sources canvas').first().waitFor({ timeout: 45000 })
      await capture(id)
    }
    await page.goto(base + '/#trials')
    const state = async () => await (await fetch(base + '/api/state')).json()
    const before = await state()
    const original = before.data.projects.find((p) => p.id === 'tdb-public').submissions[0]
    const note = {
      submissionId: original.id,
      reviewer: 'Synthetic',
      at: '2026-12-17T00:00:00Z',
      status: 'needs_fix',
      note: 'Synthetic test feedback',
      question_id: original.questions[0].id,
    }
    await page.getByRole('button', { name: 'Import progress' }).click()
    const input = page.locator('dialog input[type=file]')
    await input.setInputFiles({
      name: 'synthetic-review.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(note)),
    })
    await page.getByText(/1 new review record\b/).waitFor()
    assert.equal((await state()).version, before.version)
    const put = page.waitForResponse(
      (r) => r.request().method() === 'PUT' && r.url().endsWith('/api/state'),
    )
    await page.getByRole('button', { name: 'Confirm import' }).click()
    assert((await put).ok())
    await page.reload()
    await page.locator('.imported-progress summary').click()
    await page.getByText('Synthetic test feedback').waitFor()
    const after = await state()
    assert.deepEqual(after.data.decisions, before.data.decisions)
    assert.deepEqual(after.data.reviews, before.data.reviews)
    assert.deepEqual(errors, [])
    console.log(
      'Verified public import twice, RATIONALE-302 finding, consult preview and local drafts across reload, 18 questions, 3 PDF readers, catalog, prefill and private review import.',
    )
  } finally {
    await browser?.close()
    if (child.pid && child.exitCode === null) child.kill()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
