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

async function checkQuestionStatus(page) {
  const example = structuredClone(snapshot)
  const [draft, approved] = example.data.decisions
  draft.status = 'draft'
  const { id, revision, title, rule, scope, exceptions } = approved
  draft.questions.push({
    ...draft.questions[0],
    id: 'q-linked',
    label: 'Linked question',
    linkedDecisions: [{ id, revision, title, rule, scope, exceptions }],
  })
  // Each secondary rule is context only. The primary rule supplies the question status.
  const loadOverview = async () => {
    await page.route(origin + '/api/state', (route) => route.fulfill({ json: example }), {
      times: 1,
    })
    await page.goto(origin)
    await page.getByRole('heading', { name: 'Question status' }).waitFor()
  }
  await loadOverview()
  const total = page.locator('.donut-wrap b')
  const legend = page.locator('.legend button')
  assert.equal(await total.textContent(), '3')
  assert.deepEqual(await legend.locator('b').allTextContents(), ['2', '0', '0', '1'])
  await page.getByRole('heading', { name: 'Questions by trial' }).waitFor()
  assert.equal(await page.locator('.catalog-item').count(), 3)
  await checkLayout(page, 'question-overview')
  const linkedQuestion = page.getByRole('link', { name: /Linked question/ })
  assert.equal(
    await linkedQuestion.getAttribute('href'),
    '#decision/' + draft.id + '/questions/q-linked',
  )
  assert.equal(await page.locator('.continue h2').textContent(), draft.questions[0].label)
  for (const [name, count] of [
    ['Draft', 2],
    ['Approved', 1],
    ['In review', 0],
  ]) {
    await legend.filter({ hasText: name }).click()
    await page.getByRole('button', { name: new RegExp(name), pressed: true }).waitFor()
    assert.equal(await page.locator('.catalog-item').count(), count)
    if (name === 'Draft') {
      const search = page.getByRole('searchbox', { name: 'Search questions' })
      await search.fill('Linked question')
      await page.locator('.list-tabs button').filter({ hasText: 'All' }).click()
      await page.waitForURL('**/#questions')
      assert.equal(await search.inputValue(), 'Linked question')
      assert.equal(await page.locator('.catalog-item').count(), 1)
    }
    if (name === 'In review') {
      await page.getByRole('button', { name: 'Clear filters' }).click()
      await page.waitForURL('**/#questions')
      await page.locator('.catalog-item').nth(2).waitFor()
    }
    await page.locator('nav a[href="#home"]').click()
    await total.waitFor()
  }
  // A rule without any questions contributes zero to both the total and its status.
  example.data.decisions = [{ ...draft, questions: [] }]
  await page.goto('about:blank')
  await loadOverview()
  assert.equal(await total.textContent(), '0')
  assert.deepEqual(await legend.locator('b').allTextContents(), ['0', '0', '0', '0'])
}

async function checkListViews(page) {
  const example = structuredClone(snapshot)
  const { projects, trials, decisions } = example.data
  const trial = { ...trials[0], id: 'second-trial', name: 'VISIT-02' }
  trials.push(trial)
  projects[0].trialIds.push(trial.id)
  const second = structuredClone(decisions[0])
  Object.assign(second, {
    trialId: trial.id,
    id: 'second-window',
    status: 'review',
    updated: '2026-02-12T12:00:00Z',
  })
  second.questions[0].id = 'q-start'
  second.questions.push({ ...second.questions[0], id: 'q-end', label: 'Last eligible visit' })
  decisions.push(second)
  await page.route(origin + '/api/state', (route) => route.fulfill({ json: example }), { times: 1 })
  await page.reload()
  const view = page.getByLabel('List view')
  const filter = page.getByLabel('Filter by trial')
  const groups = page.locator('.trial-group')
  const rows = page.locator('.catalog-item')
  const navigate = async (id) => {
    await page.locator('nav[aria-label="Workspace"] a[href^="#' + id + '"]').click()
    await page.locator('nav a[aria-current][href^="#' + id + '"]').waitFor()
  }
  assert.equal(await view.inputValue(), 'trial')
  assert.equal(await groups.count(), 2)
  await filter.selectOption(trial.id)
  await groups.filter({ hasText: 'VISIT-01' }).waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.donut-wrap b').textContent(), '2')
  await view.selectOption('latest')
  assert.equal(await filter.inputValue(), trial.id)
  assert.equal(await groups.count(), 0)
  assert.equal(await rows.count(), 2)
  await filter.selectOption('')
  await rows.nth(3).waitFor()
  assert.match(await rows.first().innerText(), /VISIT-02/)
  await checkLayout(page, 'overview-latest')

  await navigate('questions')
  assert.equal(await view.inputValue(), 'latest')
  await view.selectOption('status')
  assert.equal(await page.locator('.status-group .catalog-item').count(), 4)
  await checkLayout(page, 'questions-status')
  await view.selectOption('trial')
  const group = groups.filter({ hasText: trial.name })
  const decision = group.locator('.decision-group')
  const expand = async (toggle) => {
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click()
  }
  const trialToggle = group.locator('.trial-toggle')
  const decisionToggle = decision.locator('.decision-toggle')
  await expand(trialToggle)
  await expand(decisionToggle)
  const question = decision.locator('.catalog-item').filter({ hasText: 'Last eligible visit' })
  await question.waitFor()
  await checkLayout(page, 'questions-trial')
  await decisionToggle.click()
  await question.waitFor({ state: 'hidden' })
  await trialToggle.click()
  await decisionToggle.waitFor({ state: 'hidden' })

  await navigate('reviews')
  assert.equal(await view.inputValue(), 'trial')
  await view.selectOption('latest')
  await page.locator('.review-entry').first().waitFor()
  await checkLayout(page, 'reviews-latest')
  await view.selectOption('status')
  await page.locator('.status-group').first().waitFor()
  await checkLayout(page, 'reviews-status')
  await view.selectOption('trial')
  await expand(trialToggle)
  await expand(decisionToggle)
  await checkLayout(page, 'reviews-trial')
  await decision.locator('a[href^="#decision/second-window/review/q-end"]').click()
  const opened = page.locator('details.questionDetail[open] summary')
  await opened.waitFor()
  assert.match(await opened.innerText(), /Last eligible visit/)
  await page.goto('about:blank')
  await page.goto(origin)
}

async function checkWorkspaceNavigation(page) {
  const sidebar = page.locator('#studio-navigation')
  const workspace = sidebar.getByRole('navigation', { name: 'Workspace' })
  await workspace.waitFor()
  assert.deepEqual(await workspace.locator('a').allTextContents(), [
    'Overview',
    'Guided workflows',
    'Questions',
    'Review queue',
    'Evaluation lab',
    'Feedback loop',
  ])
  assert.ok(await sidebar.getByRole('button', { name: 'Add trial' }).isVisible())
  assert.equal(await sidebar.getByRole('link', { name: 'AI settings' }).getAttribute('href'), '#ai')
  await sidebar.getByRole('link', { name: 'Trial library' }).click()
  await page.getByRole('heading', { name: 'Trial library' }).waitFor()
  await workspace.getByRole('link', { name: 'Questions' }).click()
  await page.getByRole('link', { name: 'Decision library' }).click()
  await page.getByRole('heading', { name: 'Decision library' }).waitFor()
  assert.equal(await workspace.locator('a[aria-current]').textContent(), 'Questions')
  await page.locator('.crumb a[href="#questions"]').click()
  await page.getByRole('heading', { name: 'Questions', exact: true }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  const menu = page.getByRole('button', { name: 'Menu', exact: true })
  await menu.click()
  await workspace.getByRole('link', { name: 'Evaluation lab' }).click()
  await sidebar.waitFor({ state: 'hidden' })
  await page.getByRole('link', { name: 'Coverage', exact: true }).click()
  await page.waitForURL('**/#coverage')
  await page.setViewportSize({ width: 1460, height: 940 })
  assert.equal(await workspace.locator('a[aria-current]').textContent(), 'Evaluation lab')
}

async function checkReviewPanes(page) {
  const list = page.locator('.loop-list')
  const toggle = page.locator('.loop-toggle')
  const nav = page.locator('.bar .desk-toggle')
  const note = page.getByLabel('Review note')
  const width = () => page.locator('.loop-item').evaluate((node) => node.clientWidth)
  const checkList = async (open) => {
    await page.locator(`.loop-toggle[aria-expanded="${open}"]`).waitFor()
    assert.equal(await list.isVisible(), open)
  }

  await checkList(true)
  const originalWidth = await width()
  await note.fill('Unsubmitted review')
  await toggle.click()
  await checkList(false)
  assert.ok((await width()) > originalWidth, 'Collapsing the queue should widen the review')
  assert.equal(await nav.getAttribute('aria-expanded'), 'true')
  await nav.click()
  assert.equal(await nav.getAttribute('aria-expanded'), 'false')
  await checkList(false)
  await toggle.click()
  await checkList(true)
  assert.equal(await nav.getAttribute('aria-expanded'), 'false')
  await nav.click()
  await toggle.click()
  assert.equal(await note.inputValue(), 'Unsubmitted review')

  const criterion = page.locator('.loop-ruling > p')
  const last = await criterion.innerText()
  await page.getByRole('button', { name: 'Previous item', exact: true }).click()
  assert.notEqual(await criterion.innerText(), last)
  assert.equal(await note.inputValue(), '')
  await page.getByRole('button', { name: 'Next item', exact: true }).click()
  assert.equal(await criterion.innerText(), last)
  assert.equal(await note.inputValue(), 'Unsubmitted review')
  await note.fill('')
  await checkList(false)
  await nav.click()
  await page.reload()
  await checkList(false)
  assert.equal(await nav.getAttribute('aria-expanded'), 'false')
  await nav.click()
  await toggle.click()
  await checkList(true)

  // Mobile choices never replace the desktop preference.
  await page.setViewportSize({ width: 390, height: 844 })
  await checkList(false)
  await toggle.click()
  await checkList(true)
  await list.locator('button').last().click()
  await checkList(false)
  assert.equal(await criterion.innerText(), last)
  await page.setViewportSize({ width: 1460, height: 940 })
  await checkList(true)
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
    await checkQuestionStatus(page)
    await checkListViews(page)
    await checkWorkspaceNavigation(page)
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
    await page.locator('.crumb a[href="#exports"]').waitFor()
    assert.equal(await page.locator('nav a[aria-current]').textContent(), 'Evaluation lab')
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
    assert.equal(await page.locator('.loop-list').isVisible(), false)
    const item = page.locator('.loop-item')
    const source = item.locator('.loop-source')
    await source.getByText(/Protocol A accepts observations/).waitFor()
    // Later example ratings already exist, but no feedback has been recorded yet.
    assert.equal(await item.locator('.loop-log, .loop-retest').count(), 0)
    assert.equal(await item.getByText('Build and retest', { exact: true }).count(), 0)
    assert.ok(await source.getByText('Fictional protocol', { exact: false }).isVisible())
    assert.match(
      await source.getByRole('link', { name: 'Open source' }).getAttribute('href'),
      /^#trial\/synthetic-visit\/source\/window\/ai-1\/q-window\/0$/,
    )
    const flow = await item
      .locator('.loop-source, .loop-qa, .loop-ruling')
      .evaluateAll((nodes) => nodes.map((node) => node.className))
    assert.deepEqual(flow, ['loop-source', 'loop-qa', 'loop-ruling'])
    const answer = item.locator('.loop-qa')
    await answer.getByText(/A participant has an observation/).waitFor()
    await answer.getByText('Synthetic answer 1 for P-001').waitFor()
    const ratings = item.locator('.loop-rating')
    assert.deepEqual(await ratings.locator('strong').allTextContents(), [
      'AI judge',
      'Human reviewer',
    ])
    assert.deepEqual(await ratings.locator('.loop-verdict').allTextContents(), ['unclear', 'fail'])
    assert.ok(await ratings.last().getByText('No explanation recorded.').isVisible())
    assert.ok(!(await item.locator('.loop-meta button').isVisible()))
    await checkLayout(page, 'feedback-disagreement')
    await page.getByRole('button', { name: 'All · 4' }).click()
    await page.locator('.loop-meta').scrollIntoViewIfNeeded()
    await page.locator('.loop-list button').last().click()
    await source
      .getByRole('link', { name: 'Open source' })
      .and(page.locator('[href*="/source/tie/"]'))
      .waitFor()
    await page.waitForFunction(() => {
      const box = document.querySelector('.loop-source').getBoundingClientRect()
      return box.top > 60 && box.bottom < window.innerHeight
    })
    await checkReviewPanes(page)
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
