/* Run after building Studio with Playwright and the backend test environment.
   Uses the bundled, editable new-therapy sample in a disposable workspace. */
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const path = require('node:path')
const { chromium } = require('playwright')

// Isolate both the imported module's default app and the fixture's own app.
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

async function run() {
  const base = await ready
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (url.startsWith(base + '/') && !url.startsWith(base + '/api/ai/')) return route.continue()
      return route.abort()
    })
    const state = async () => (await page.request.get(base + '/api/state')).json()
    const textbox = (name) => page.getByRole('textbox', { name, exact: true })
    const answer = textbox('Reference answer')
    const summary = (title) =>
      page.locator('.questions-grid details.fold-section > summary').filter({ hasText: title })
    const toggle = summary('Reference answer')
    const folds = [
      ['Reference answer', answer],
      ['Scoring rubric', textbox('Criterion 1')],
      ['Prompt shown to the agent', textbox('Prompt shown to the agent')],
    ]
    const desktop = { width: 1460, height: 920 }
    const mobile = { width: 390, height: 844 }
    const paragraph =
      'A synthetic participant received the assigned treatment and a prohibited concomitant medication. '
    const fields = [
      [
        'Question label',
        'Eligibility for primary analysis after an important deviation '.repeat(3).trim(),
      ],
      [
        'Specify other',
        'Analysis populations and consequences of an important protocol deviation '
          .repeat(3)
          .trim(),
      ],
      [
        'Prompt shown to the agent',
        paragraph.repeat(7) + '\n\nExplain the treatment grouping and cite the rule.',
      ],
      [
        'Reference answer',
        'Private answer.\n\n' + paragraph.repeat(5) + '\nEnd of reference answer.',
      ],
      ['Criterion 1', 'Grading detail.\n' + paragraph.repeat(3) + '\nEnd of grading detail.'],
    ]
    async function checkFit(size) {
      await page.setViewportSize(size)
      await page.evaluate(() => document.fonts.ready.then(() => true))
      for (const [name, text] of fields) {
        const field = textbox(name)
        assert.equal(await field.inputValue(), text, name + ' should retain all text')
        const fits = await field.evaluate(async (el) => {
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
          return el.clientHeight + 2 >= el.scrollHeight && el.clientWidth + 2 >= el.scrollWidth
        })
        assert.ok(fits, name + ' clipped at ' + size.width + 'px')
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    }

    await page.setViewportSize(desktop)
    await page.goto(base + '/#decision/new-therapy/questions')
    await page.locator('.questions-grid').waitFor()
    if (!(await answer.isVisible())) await toggle.click()
    for (const [name, text] of fields) await textbox(name).fill(text)
    await page.locator('.sync.saved').waitFor()
    await checkFit(desktop)
    const before = await state()
    await toggle.click()
    await answer.waitFor({ state: 'hidden' })
    await page.setViewportSize(mobile)
    await toggle.click()
    await answer.waitFor()
    await checkFit(mobile)
    await page.reload()
    await answer.waitFor()
    await checkFit(desktop)
    const reading = page.getByRole('dialog', { name: 'Reading view' }).locator('.question-reading')
    for (const size of [desktop, mobile]) {
      await page.setViewportSize(size)
      await checkFit(size)
      if (process.env.QA_SHOTS) {
        await textbox('Prompt shown to the agent').evaluate((el) =>
          el.scrollIntoView({ block: 'center' }),
        )
        await page.screenshot({
          path: path.join(process.env.QA_SHOTS, 'editor-' + size.width + '.png'),
        })
      }
      // Fold each section independently. Keep the prompt closed while reading the full question.
      for (const [title, field] of folds) {
        const header = summary(title)
        const preview = header.locator('.fold-preview')
        await header.click()
        await field.waitFor({ state: 'hidden' })
        await preview.waitFor()
        assert.ok((await preview.innerText()).trim(), title + ' needs a collapsed preview')
        assert.ok(await header.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
        for (const [other, sibling] of folds)
          if (other !== title) assert.ok(await sibling.isVisible(), title + ' hid ' + other)
        if (title === 'Prompt shown to the agent') break
        await header.click()
        await preview.waitFor({ state: 'hidden' })
        await field.waitFor()
      }
      if (process.env.QA_SHOTS) {
        await summary('Reference answer').click()
        await summary('Scoring rubric').click()
        await summary('Reference answer').evaluate((el) => el.scrollIntoView({ block: 'center' }))
        await page.screenshot({
          path: path.join(process.env.QA_SHOTS, 'folded-' + size.width + '.png'),
        })
        await summary('Scoring rubric').click()
        await summary('Reference answer').click()
      }
      await page.getByRole('button', { name: 'Reading view', exact: true }).click()
      await reading.waitFor()
      assert.equal(await reading.locator('textarea, input, [contenteditable=true]').count(), 0)
      const text = await reading.textContent()
      for (const fragment of [
        'cite the rule.',
        'End of reference answer.',
        'End of grading detail.',
      ])
        assert.ok(text.includes(fragment), 'Missing text in reading view: ' + fragment)
      assert.ok(await reading.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      if (process.env.QA_SHOTS)
        await page.screenshot({
          path: path.join(process.env.QA_SHOTS, 'reading-' + size.width + '.png'),
        })
      const paragraphs = reading.locator('article p')
      const fontSize = () =>
        paragraphs.first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
      const initial = await fontSize()
      await reading.getByRole('button', { name: 'Increase text size' }).click()
      assert.ok((await fontSize()) > initial)
      assert.ok(
        await paragraphs.evaluateAll((nodes) =>
          nodes.every((el) => el.clientHeight > 0 && el.clientHeight + 1 >= el.scrollHeight),
        ),
        'Reading view must show entire paragraphs at ' + size.width + 'px',
      )
      const firstReadingHeader = reading.locator('article summary').first()
      await firstReadingHeader.focus()
      await page.keyboard.press('Enter')
      await paragraphs.first().waitFor({ state: 'hidden' })
      for (const [name, index] of [
        ['Answer', 1],
        [/Rubric/, 2],
        ['Prompt', 0],
      ]) {
        await reading.getByRole('button', { name }).click()
        const section = reading.locator('article section').nth(index)
        assert.ok(await section.evaluate((el) => el === document.activeElement))
        const nav = await reading.locator('nav').boundingBox()
        const top = (await section.locator('h2').boundingBox()).y
        assert.ok(top >= nav.y + nav.height && top < size.height, 'Heading visible for ' + name)
      }
      await paragraphs.first().waitFor()
      await page.keyboard.press('Escape')
      await reading.waitFor({ state: 'hidden' })
      const promptHeader = summary('Prompt shown to the agent')
      assert.ok(await promptHeader.locator('.fold-preview').isVisible())
      await promptHeader.click()
      await checkFit(size)
    }
    await page.locator('.sync.saved').waitFor()
    assert.equal((await state()).version, before.version, 'Folding and reading must not save edits')
    assert.deepEqual(errors, [])
    console.log('Reading view, long-field reflow, independent folding, reload and Escape passed')
  } finally {
    await browser.close()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => fixture.kill())
