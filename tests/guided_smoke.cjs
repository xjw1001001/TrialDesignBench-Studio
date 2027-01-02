// Run tests/serve_guided_fixture.py first. Never write to a non-fixture workspace.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const base = 'http://127.0.0.1:' + (process.env.STUDIO_TEST_PORT || '8789')
async function test() {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
  const p = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  p.setDefaultTimeout(6500)
  const errors = []
  const calls = []
  const requests = []
  p.on('request', (request) => {
    if (request.url().endsWith('/ai/run')) requests.push(request.postDataJSON())
  })
  const panels = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('response', async (r) => {
    if (r.url().endsWith('/ai/run')) calls.push(r.status())
    if (r.url().endsWith('/ai/panel-run')) panels.push(r.status())
    if (!r.ok() && r.url().includes('/api/')) errors.push([r.status(), r.url(), await r.text()])
  })
  await p.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(base + '/')
      ? route.continue()
      : route.abort(),
  )
  const id = (x) => p.getByTestId(x)
  const btn = (name) => p.getByRole('button', { name, exact: true })
  const screen = id('wf-screen')
  const decision = 'Private screen note — review the unclear efficacy mark against the protocol.'
  const deferral = 'Private deferral — neither solver has tested the revised wording yet.'
  const aiStatus = async () => (await p.request.get(base + '/api/ai/status')).json()
  const next = () => id('wf-next').click()
  const step = (n) => p.locator('[data-testid="wf-run"][data-step="' + n + '"]').waitFor()
  const save = async () => {
    await p.locator('.sync.saved').waitFor({ state: 'attached' })
    assert.deepEqual(errors, [])
  }
  const reload = async (n) => {
    await save()
    await p.reload()
    await step(n)
  }
  const shot = async (name) => {
    for (const width of [390, 1440]) {
      await p.setViewportSize({ width, height: 960 })
      const overflow = await p.evaluate(async () => {
        await document.fonts.ready
        return document.documentElement.scrollWidth - window.innerWidth
      })
      assert.ok(overflow <= 1, name + ' overflow at ' + width + ' by ' + overflow)
      if (process.env.QA_SHOTS) {
        fs.mkdirSync(process.env.QA_SHOTS, { recursive: true })
        await p.screenshot({
          path: process.env.QA_SHOTS + '/' + name + width + '.png',
          fullPage: true,
        })
      }
    }
  }
  async function model(name) {
    const before = calls.length
    await btn(name).click()
    await btn('Send 1 request').waitFor()
    assert.equal(calls.length, before)
    await btn('Send 1 request').click()
    await p.locator('dialog[open]').waitFor({ state: 'detached' })
    assert.equal(calls.length, before + 1)
  }
  async function screenedTrial() {
    await model('Preview model answer')
    assert.ok(await btn('Preview model answer').isDisabled())
    await model('Preview grading')
    await id('key-score').first().waitFor()
    assert.match(
      await id('key-score').first().innerText(),
      /unclear · 0\/1 correct\. Unresolved P-001\/C-001/,
    )
    assert.ok(await btn('Preview grading').isDisabled())
  }
  async function profile(name) {
    await p.getByRole('dialog').getByRole('textbox').fill(name)
    await btn('Save profile').click()
  }
  async function reviewPanel(roles) {
    const before = panels.length
    await id('panel-preview').click()
    for (const role of roles) {
      assert.ok(await id('panel-send').isDisabled())
      await id('panel-allow-' + role).check()
    }
    assert.equal(panels.length, before)
    await id('panel-send').click()
    await id('panel-results').waitFor()
    assert.match(await id('panel-results').innerText(), new RegExp(roles.length + ' reviews'))
    assert.equal(panels.length, before + 1)
  }
  async function approve(name, repeat = false) {
    await step(3)
    assert.ok(await id('check-source').isDisabled())
    await next()
    await profile(name)
    if (repeat) await reviewPanel(['AF', 'BE', 'CD'])
    for (const key of ['source', 'coverage', 'fair']) await id('check-' + key).check()
    await id('wf-approve').check()
    await next()
    await step(4)
    await reload(4)
  }
  async function download(count) {
    await id('contribute-confirm').check()
    const [dl] = await Promise.all([p.waitForEvent('download'), id('contribute-download').click()])
    const raw = fs.readFileSync(await dl.path(), 'utf8')
    assert.equal(JSON.parse(raw).prompts.length, count)
    assert.ok(!/referenceAnswer|aiSource|suggestion|reviewer|guidedId|difficulty|secret feedback/.test(raw))
    assert.doesNotMatch(
      raw,
      /"(screens?|screenId|draftRuns|keys|keyIds|conclusion|resolution|receipts)"\s*:|offline-fixture|fixture-two|check_judging/,
    )
    assert.ok(!raw.includes(decision) && !raw.includes(deferral))
    await id('contribute-finish').click()
    await reload(5)
    assert.match(await id('wf-receipt').innerText(), /HF submission pending/)
  }
  const snapshot = async () => (await (await p.request.get(base + '/api/state')).json()).data
  try {
    const data = await snapshot()
    assert.ok(
      data.practice && data.trials[0].doi === '10.1000/fictional' && !data.projects[0].guided,
      'Use a fresh guided fixture',
    )
    const initial = await aiStatus()
    const { scoringVersion } = await (await p.request.get(base + '/api/scoring-policy')).json()
    assert.ok(['1', '2'].includes(scoringVersion))
    const v2 = scoringVersion === '2'
    assert.equal(initial.models.answer, 'offline-fixture')
    assert.equal(initial.ceiling, 20)
    assert.equal(initial.count, 0)
    await p.goto(base + '/#workflow')
    await shot('hub')
    await id('start-propose').first().click()
    await step(0)
    const difficulty = p.getByLabel('Question difficulty')
    assert.equal(await difficulty.inputValue(), 'hard')
    await btn('Extract a protocol rule').click()
    await id('wf-intent').fill('Which synthetic analysis groups are used for efficacy and safety?')
    await next()
    await id('protocol-pin').click()
    await model('Find evidence with AI')
    await btn('Use this verified quote').first().click()
    await model('Suggest cases')
    await btn('Suggested · Use both analysis groups').click()
    await id('wf-verified').check()
    await btn('Save & pause').click()
    await reload(1)
    await btn('Resume step 2').click()
    assert.ok(await id('wf-verified').isChecked())
    await shot('evidence')
    await next()
    assert.equal(await difficulty.inputValue(), 'hard')
    await model('Preview draft request')
    await id('wf-candidate').waitFor()
    await difficulty.selectOption('standard')
    assert.equal(await id('wf-candidate').count(), 0)
    await reload(2)
    assert.equal(await difficulty.inputValue(), 'standard')
    assert.equal(await screen.count(), 0)
    await btn('Preview draft request').click()
    await btn('Send 1 request').waitFor()
    await p.getByText('Question difficulty · Standard.', { exact: true }).waitFor()
    await btn('Cancel').click()
    await difficulty.selectOption('hard')
    await model('Preview draft request')
    await btn('Apply draft and rubric').click()
    await model('Preview AI critique')
    if (v2) {
      await p.getByLabel('Scoring 3').selectOption('Deduct')
      await id('wf-criterion').nth(2).fill('Invents an additional analysis population.')
    }
    await model('Preview model answer')
    // Retain the judge receipt if the scorer cannot honor the requested version.
    // A reload must wait for a manual retry and never contact the judge again.
    let scoringCalls = 0
    const scoringPath = v2 ? '**/api/score-guided' : '**/api/score'
    await p.route(scoringPath, async (route) => {
      assert.equal(route.request().headers()['x-studio-scoring-version'], scoringVersion)
      if (++scoringCalls === 1)
        return route.fulfill({ json: { version: v2 ? '1' : '2', questions: [
          { id: 'P-001', earned: 8, possible: 8, score: 1 },
        ] } })
      return route.continue()
    })
    await model('Preview grading')
    await btn('Retry TDB scoring').waitFor()
    const judged = calls.length
    await reload(2)
    await btn('Retry TDB scoring').waitFor()
    assert.equal(scoringCalls, 1)
    await btn('Retry TDB scoring').click()
    await id('draft-grade')
      .getByText(/points/)
      .first()
      .waitFor()
    assert.equal(scoringCalls, 2)
    assert.equal(calls.length, judged)
    await reload(2)
    await id('draft-grade').first().waitFor()
    assert.equal(scoringCalls, 2)
    await p.unroute(scoringPath)
    if (v2) {
      const grade = (await snapshot()).projects[0].guided[0].draftRuns[0].grades[0]
      assert.equal(grade.scoringVersion, '2')
      assert.equal(grade.score.version, '2')
      assert.equal(grade.score.earned, 3)
      assert.equal(grade.score.penalty, 0)
      assert.equal(grade.score.score, 0.5)
      assert.doesNotMatch(JSON.stringify(requests.find(r => r.operation === 'answer').payload),
        /Invents an additional|Deduct|scoring|rubric|keyIds/)
      const rows = requests.find(r => r.operation === 'judge').payload.questions[0].criteria
      assert.deepEqual(rows.map(c => c.scoring), ['Add', 'Add', 'Deduct'])
      await p.getByLabel('Scoring 3').selectOption('Add')
      await p.getByText(/Rubric changed. Regrade/).waitFor()
      await p.getByLabel('Scoring 3').selectOption('Deduct')
    }
    const original = await id('wf-prompt').inputValue()
    await id('wf-prompt').fill(original + ' edited')
    assert.equal(await btn('Preview grading').count(), 0)
    await id('wf-prompt').fill(original)
    const oldRule = await id('wf-criterion').first().inputValue()
    await id('wf-criterion')
      .first()
      .fill(oldRule + ' edited')
    await p.getByText(/Rubric changed. Regrade/).waitFor()
    await id('wf-criterion').first().fill(oldRule)

    // The existing practice answer cannot satisfy either slot of a new lock.
    assert.equal(await id('key-score').count(), 0)
    assert.ok(await id('wf-ready').isEnabled())
    assert.equal(await screen.count(), 0)
    await id('screen-toggle').click()
    assert.equal(await id('screen-model-0').inputValue(), '')
    assert.equal(await id('screen-model-1').inputValue(), '')
    await id('screen-model-0').fill('offline-fixture')
    await id('screen-model-1').fill('fixture-two')
    assert.ok(await id('screen-lock').isDisabled())
    await id('screen-key').first().check()
    await id('screen-model-1').fill('OFFLINE-FIXTURE')
    assert.ok(await id('screen-lock').isDisabled())
    await id('screen-model-1').fill('fixture-two')
    await id('screen-lock').click()
    assert.equal(await screen.getByText('No answer', { exact: true }).count(), 2)
    assert.equal(await btn('Preview grading').count(), 0)
    await screenedTrial()
    await reload(2)
    await id('key-score').first().waitFor()
    assert.equal(await screen.getByText('No answer', { exact: true }).count(), 1)
    assert.ok(await id('wf-ready').isEnabled())
    // Switch back to practice without replacing the first graded screen response.
    await id('screen-toggle').click()
    assert.ok(await btn('Preview model answer').isEnabled())
    assert.ok(await btn('Preview grading').isEnabled())
    assert.equal(await id('key-score').first().isVisible(), false)
    await id('screen-toggle').click()
    await id('key-score').first().waitFor()

    // The preview uses the old model until the isolated fixture switches Answer.
    const before = requests.length
    await btn('Preview model answer').click()
    await p.getByRole('dialog').getByText(/This screen requires fixture-two/).waitFor()
    assert.equal(await btn('Send 1 request').count(), 0)
    await btn('Cancel').click()
    assert.equal(requests.length, before)
    const { models, limits, ceiling } = await aiStatus()
    const config = await p.request.post(base + '/api/ai/settings', {
      headers: { 'X-Studio-Client': 'local' },
      data: { models: { ...models, answer: 'fixture-two' }, limits, ceiling },
    })
    assert.equal(config.status(), 200)
    await screenedTrial()
    await screen.getByText(/Resolve unclear marks before interpreting difficulty/).waitFor()
    assert.equal(await screen.getByText(/Key unclear/).count(), 2)
    assert.ok(await id('wf-ready').isEnabled())
    assert.ok(await id('screen-decide').isDisabled())
    await id('screen-note').fill(decision)
    await id('screen-decide').click()
    await shot('screen')
    assert.ok(await id('wf-ready').isEnabled())
    await id('wf-criterion').first().fill(oldRule + ' updated')
    await screen.getByText(/Lock a new screen/).waitFor()
    assert.ok(await id('wf-ready').isEnabled())
    await id('wf-criterion').first().fill(oldRule)
    await screen.locator('p').filter({ hasText: decision }).waitFor()
    await id('wf-ready').check()
    await next()
    await reload(3)
    await next()
    await profile('Peer One')
    await screen.locator('p').filter({ hasText: decision }).waitFor()
    assert.equal(await id('screen-note').count(), 0)
    await id('check-source').check()
    await id('wf-note').fill('secret feedback - make the question more specific')
    await btn('Request changes').click()
    await reload(2)
    await btn('Switch to author').click()
    await profile('Local author')
    await id('wf-prompt').fill(
      'For this fictional study, state which groups are used for efficacy and safety. Cite the protocol.',
    )
    assert.ok(await id('wf-ready').isEnabled())
    await screen.getByText(/Lock a new screen/).waitFor()
    await id('screen-lock').click()
    assert.equal(await screen.getByText('No answer', { exact: true }).count(), 2)
    await screen.getByText(/Record a deferral/).click()
    assert.ok(await id('screen-decide').isDisabled())
    await id('screen-note').fill(deferral)
    await id('screen-decide').click()
    await reload(2)
    await screen.locator('p').filter({ hasText: deferral }).waitFor()
    await screen.getByText('Screen history · 2').click()
    await screen.getByText('check_judging · ' + decision).waitFor()
    await id('wf-ready').check()
    await next()
    await step(3)
    await screen.locator('p').filter({ hasText: deferral }).waitFor()
    await approve('Peer One')
    await id('contribute-user').fill('Synthetic contributor')
    await btn('Save & pause').click()
    await reload(4)
    await btn('Resume step 5').click()
    assert.equal(await id('contribute-user').inputValue(), 'Synthetic contributor')
    assert.ok(!(await id('contribute-confirm').isChecked()))
    await shot('contribute')
    await download(1)
    await btn('Reopen contribution').click()
    await reload(4)
    await p.goto(base + '/#workflow?mode=review')
    await id('wf-question')
      .filter({ hasText: 'A participant has an observation' })
      .getByTestId('start-review')
      .click()
    await btn('Help me compare').click()
    await next()
    await id('protocol-add').first().click()
    assert.match(await p.locator('.protocol-choice.chosen').innerText(), /26 through 30/)
    await id('wf-verified').check()
    await next()
    await model('Preview AI critique')
    await id('qa-finding-0').getByRole('button', { name: 'Adopt' }).click()
    await btn('Copy to my feedback').last().click()
    assert.match(await id('wf-note').inputValue(), /explanation/)
    await btn('Save feedback').click()
    await reload(1)
    await reviewPanel(['AF', 'B', 'C', 'D', 'E'])
    await reload(1)
    await id('panel-results').waitFor()
    await shot('review')
    await next()
    await id('stress-add').waitFor()
    await btn('Save & pause').click()
    await reload(1)
    await btn('Resume step 2').click()
    await id('stress-add').waitFor()
    await next()
    await id('wf-note').waitFor()
    await next()
    await step(2)
    await id('wf-criterion')
      .last()
      .fill('Explicitly explains why the day 30 boundary is inclusive.')
    await id('wf-ready').check()
    await next()
    await reload(3)
    await shot('peer')
    await approve('Peer Two', true)
    await download(2)
    await p.goto(base + '/#feedback')
    await p.getByText('Question feedback', { exact: false }).first().waitFor()
    const latest = await snapshot()
    assert.equal(latest.projects[0].guided[0].checkpoints.length, 6)
    assert.equal(latest.decisions.find((d) => d.id === 'window').history.length, 2)
    assert.equal(
      latest.reviews.filter(
        (r) => r.decisionId === 'window' && r.guidedId && r.action === 'comment',
      ).length,
      1,
    )
    assert.equal(latest.projects[0].guided[0].qa.resolution.by, 'Peer Two')
    assert.equal(latest.projects[0].guided[0].qa.points.length, 4)
    assert.deepEqual(calls, Array(12).fill(200))
    assert.deepEqual(requests.map(({ operation, payload }) => [operation, payload.difficulty]), [
      ['evidence', 'hard'],
      ['consult', 'hard'],
      ['compose', 'hard'],
      ['compose', 'hard'],
      ['critic', 'hard'],
      ['answer', undefined],
      ['judge', undefined],
      ['answer', undefined],
      ['judge', undefined],
      ['answer', undefined],
      ['judge', undefined],
      ['critic', undefined],
    ])
    // Lock and key selection must never change either model's input.
    for (const operation of ['answer', 'judge']) {
      const [practice, first, second] = requests.filter((r) => r.operation === operation)
      assert.deepEqual(first.payload, practice.payload)
      assert.deepEqual(second.payload, practice.payload)
    }
    assert.deepEqual(panels, [200, 200])
    assert.equal((await aiStatus()).count, 20)
    assert.deepEqual(
      latest.projects[0].guided[0].panels.map((r) => r.receipts.length),
      [3, 5],
    )
    assert.deepEqual(errors, [])
    console.log(
      'PASS: difficulty, proposal, draft pilot, two-model screen, deferral, QA, paused reload, return, approval, feedback, 12 single and 5+3 panel mock requests, 2 private local exports.',
    )
  } catch (e) {
    console.error(errors, (await p.locator('body').innerText()).slice(-1600))
    throw e
  } finally {
    await browser.close()
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
