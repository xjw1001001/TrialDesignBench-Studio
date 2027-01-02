// Start a fresh tests/serve_guided_fixture.py instance for each run.
// The fixture uses a mock AI transport and a disposable local TDB workspace.

const { chromium } = require('playwright')
const assert = require('node:assert/strict')
;(async () => {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
  const p = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  p.setDefaultTimeout(8000)
  const failures = []
  p.on('pageerror', (e) => failures.push(e.message))
  p.on('response', (r) => {
    if (r.url().includes('/api/') && !r.ok()) failures.push(r.status() + r.url())
  })
  const base = 'http://127.0.0.1:' + (process.env.STUDIO_TEST_PORT || '8789')
  await p.route('**/*', (r) =>
    r
      .request()
      .url()
      .startsWith(base + '/')
      ? r.continue()
      : r.abort(),
  )
  const state = async () => (await (await p.request.get(base + '/api/state')).json()).data
  const id = (x) => p.getByTestId(x)
  const btn = (x) => p.getByRole('button', { name: x, exact: true })
  const next = () => id('wf-next').click()
  const save = () => p.locator('.sync.saved').waitFor({ state: 'attached' })
  const model = async (name) => {
    await btn(name).click()
    await btn('Send 1 request').click()
    await p.locator('dialog[open]').waitFor({ state: 'detached' })
  }
  const score = async (i, total) =>
    id('stress-score-' + i)
      .filter({ hasText: total })
      .waitFor()
  const check = async (i, v0, v1, total) => {
    await id('stress-case-' + i).click()
    await p.getByText(/^Rate each Add( and Deduct)? criterion manually$/).click()
    await id('stress-vote-0').selectOption(v0)
    await id('stress-vote-1').selectOption(v1)
    await btn('Score manual ratings').click()
    await score(i, total)
  }
  const overflow = async () => {
    for (const width of [390, 1440]) {
      await p.setViewportSize({ width, height: 960 })
      const excess = await p.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      assert.ok(excess <= 1, 'Overflow ' + width + ' by ' + excess)
    }
  }
  try {
    const fixture = await state()
    const { scoringVersion } = await (await p.request.get(base + '/api/scoring-policy')).json()
    assert.ok(['1', '2'].includes(scoringVersion))
    const v2 = scoringVersion === '2'
    assert.ok(
      fixture.practice &&
        fixture.trials[0].doi === '10.1000/fictional' &&
        !fixture.projects[0].guided,
      'Use a fresh guided fixture',
    )
    await p.goto(base + '/#workflow?mode=review')
    await id('wf-question')
      .filter({ hasText: 'A participant has an observation' })
      .getByTestId('start-review')
      .click()
    await btn('Help me compare').click()
    await next()
    await id('protocol-pin').click()
    await id('protocol-add').first().click()
    await id('wf-verified').check()
    await next()
    await model('Preview AI critique')
    await id('qa-finding-0').getByRole('button', { name: 'Adopt' }).click()
    await next()
    await id('stress-suggest').click()
    await id('stress-answer-3').waitFor()
    await overflow()
    await id('stress-lock').click()
    await model('Preview judge request')
    await score(0, '1/4')
    await id('stress-case-0').getByText('Review unclear marks').waitFor()
    await p.getByText(/Rate again/).click()
    await check(0, 'pass', 'pass', '4/4')
    await check(1, 'pass', 'pass', '4/4')
    await check(2, 'fail', 'fail', '0/4')
    await check(3, 'pass', 'pass', '4/4')
    await overflow()
    await id('stress-case-2').click()
    await p.getByText('Is this synthetic answer invalid?', { exact: true }).click()
    await p.getByLabel('Why is this test invalid?').fill('Synthetic exercise in invalidation.')
    await btn('Retire answer C').click()
    await p.getByText(/3\/3 active cases scored/).waitFor()
    await btn('Copy results to my feedback').click()
    await save()
    await p.reload()
    await score(1, '4/4')
    await id('stress-case-2').getByText('Retired').waitFor()
    await next()
    await id('wf-note').waitFor()
    assert.match(await id('wf-note').inputValue(), /B omission · 4\/4 \(expected loss, mismatch/)
    await next()
    await id('wf-criterion')
      .last()
      .fill('Explicitly explains why the day 30 boundary is inclusive.')
    await p.getByText(/Retest these fixed answers/).waitFor()
    if (v2) await p.getByLabel('Scoring 2').selectOption('Deduct')
    await check(0, 'pass', 'pass', v2 ? '3/3' : '4/4')
    await check(1, 'pass', 'fail', v2 ? '2/3' : '3/4')
    await check(3, 'pass', 'pass', v2 ? '3/3' : '4/4')
    await overflow()
    await id('wf-ready').check()
    await next()
    await p.locator('[data-testid="wf-run"][data-step="3"]').waitFor()
    await save()
    assert.equal(await btn('Preview judge request').count(), 0)
    const stress = (await state()).projects[0].guided[0].stress
    assert.equal(stress.rounds.length, 2)
    assert.equal(stress.rounds[0].results.length, 5)
    assert.equal(stress.rounds[1].results.length, 3)
    if (v2) {
      const saved = stress.rounds[1].results.find(row => row.index === 1)
      assert.equal(saved.score.version, '2')
      assert.equal(saved.score.earned, 3)
      assert.equal(saved.score.penalty, 1)
      assert.equal(saved.score.score, 2 / 3)
    }
    assert.deepEqual(failures, [])
    console.log(
      'PASS locked synthetic answers, fixture Judge, manual rerating, explicit retirement, persisted feedback, retest and read-only peer handoff at 390/1440 px.',
    )
  } catch (e) {
    console.error(failures, (await p.locator('body').innerText()).slice(-1700))
    throw e
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
