// Run with node tests/tutorial_smoke.cjs. All browser requests are local fixtures.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')

const base = 'https://gallery.test/TrialDesignBench-Studio/'
const tutorial = base + 'tutorial/'
const root = path.join(__dirname, '..', 'docs')

async function walk(browser, lang, width, { frames, groups, copy, quizzes }) {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  })
  const errors = []
  const locale = lang === 'zh' ? 1 : 0
  const chapters = groups.flatMap((g) => g.parts)
  const steps = Object.values(frames).flat()
  assert.equal(chapters.length, 8)
  assert.equal(steps.length, 46)
  assert.equal(new Set(steps.map((s) => s.image)).size, steps.length)
  const files = new Set([
    'index.html',
    'submissions.json',
    'workflows/index.html',
    'workflows/guides.css',
    'tutorial/index.html',
    'tutorial/guide.css',
    'tutorial/guide.js',
    'tutorial/critic.js',
    'tutorial/critic.css',
    'tutorial/images/critic-check.jpg',
    'tutorial/images/critic-test.jpg',
    'tutorial/images/critic-history.jpg',
    'tutorial/lessons.js',
    'tutorial/frames.js',
    ...steps.map((s) => 'tutorial/images/' + s.image),
  ])
  page.setDefaultTimeout(6000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    const req = route.request()
    const url = req.url().split(/[?#]/)[0]
    const file = url.slice(base.length) + (url.endsWith('/') ? 'index.html' : '')
    if (!url.startsWith(base) || req.method() !== 'GET' || !files.has(file)) {
      errors.push('Unexpected request ' + req.method() + ' ' + req.url())
      return route.abort()
    }
    return route.fulfill({ path: path.join(root, file) })
  })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.lastCopy = text
        },
      },
    })
  })
  const action = (name) => page.locator('[data-action="' + name + '"]:visible')
  const layout = async (label) => {
    const dx = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(dx <= 1, label + ' overflows by ' + dx + 'px at width ' + width)
  }
  const go = async (id, n) => {
    const hash = '#' + id + '/' + n
    await page.waitForURL((url) => url.hash === hash)
    await page.locator('.dots [aria-current="step"][href="' + hash + '"]').waitFor()
  }
  const modal = page.getByRole('dialog')
  const close = async () => {
    await page.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
  }
  try {
    await page.goto(base)
    await page.locator('.study h2').waitFor()
    await layout('gallery')
    await page.locator('a[href="./workflows/?lang=' + lang + '"]').click()
    await layout('guide directory')
    const fromDirectory = (hash) => page.locator('a[href="../tutorial/?lang=' + lang + hash + '"]')
    assert.equal(await fromDirectory('#critic/1').count(), 1)
    await fromDirectory('').click()
    await page.locator('.landing').waitFor()
    assert.equal(page.url(), tutorial + '?lang=' + lang)
    await page.locator('.cl-entry').click()
    const expected = [
      [
        ['8/8', '8/8'],
        ['10/10', '8/10'],
      ],
      [
        ['6/8', '8/8'],
        ['6/6', '6/6'],
      ],
      [
        ['17/17', '17/17'],
        ['20/20', '17/20'],
      ],
    ]
    for (const [i, [before, after]] of expected.entries()) {
      await page.locator('.cl-tabs a[href="#critic/' + (i + 1) + '"]').click()
      await page.locator('.cl-tabs a[aria-current][href="#critic/' + (i + 1) + '"]').waitFor()
      assert.equal(await page.locator('.cl-table').count(), 0)
      await page.locator('[data-vote="0"]').click()
      const scores = page.locator('.cl-table strong')
      assert.deepEqual(await scores.allTextContents(), before)
      await layout('original rubric ' + i)
      if (process.env.QA_SHOTS && i === 0)
        await page.screenshot({
          path: path.join(process.env.QA_SHOTS, 'critic-guide-' + width + '.png'),
        })
      await page.locator('[data-mode="1"]').click()
      assert.deepEqual(await scores.allTextContents(), after)
      await page.locator('#language').click()
      assert.deepEqual(await scores.allTextContents(), after)
      await page.locator('#language').click()
      await layout('revised rubric ' + i)
      await page.locator('[data-reset]').click()
      assert.equal(await scores.count(), 0)
    }
    await page.locator('[data-cl="how"]').click()
    for (const details of await page.locator('.cl-how details').all()) {
      if (!(await details.evaluate((d) => d.open))) await details.locator('summary').click()
      const shot = details.locator('img')
      await shot.scrollIntoViewIfNeeded()
      await shot.evaluate((img) => img.decode())
      await layout('critic screenshots')
    }
    await page.goto(tutorial + '?lang=' + lang + '#critic/2')
    await page.reload()
    await page.locator('.cl-meta a[href="../#rationale-302/P-001"]').waitFor()
    await page.locator('#home').click()
    await page.locator('.landing').waitFor()
    assert.equal(await page.locator('.start a').getAttribute('href'), '#author/1')
    if (process.env.QA_SHOTS)
      await page.screenshot({
        path: path.join(process.env.QA_SHOTS, 'critic-home-' + width + '.png'),
      })
    await page.goto(tutorial + '?lang=' + lang + '#review/3')
    await page.reload()
    await go('review', 3)
    await page.keyboard.press('ArrowLeft')
    await go('review', 2)
    await page.keyboard.press('ArrowRight')
    await go('review', 3)
    await page.locator('#language').click()
    assert.equal(await page.locator('.panel h1').textContent(), copy.review[2][1 - locale])
    await page.locator('#language').click()
    await action('share').click()
    assert.equal(
      await page.evaluate(() => window.lastCopy),
      tutorial + '?lang=' + lang + '#review/3',
    )
    await action('outline').click()
    assert.equal(await modal.locator('details').count(), chapters.length)
    await modal.locator('a[href="#review/4"]').click()
    await go('review', 4)
    await modal.waitFor({ state: 'hidden' })
    await page.locator('#home').click()
    await page.locator('.landing').waitFor()
    await layout('home')
    assert.equal(await page.locator('.module').count(), chapters.length)
    assert.equal(await page.locator('.start a').getAttribute('href'), '#review/4')
    for (const id of chapters) {
      const start = page.locator('.module[href="#' + id + '/1"]')
      await start.click()
      const chapter = frames[id]
      assert.equal(copy[id].length, chapter.length)
      for (const [i, frame] of chapter.entries()) {
        await go(id, i + 1)
        assert.equal(await page.locator('.panel h1').textContent(), copy[id][i][locale])
        assert.equal(await page.locator('.target').textContent(), frame.target)
        const image = page.locator('.viewer img')
        const size = await image.evaluate(async (img) => {
          await img.decode()
          return [img.naturalWidth, img.naturalHeight]
        })
        assert.deepEqual(size, [frame.w, frame.h], frame.image)
        const [x, y, w, h] = frame.box
        assert.ok(
          x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= frame.w && y + h <= frame.h,
          frame.image,
        )
        await layout(frame.image)
        if (id === 'author' && i === 0) {
          await action('zoom').click()
          await modal.waitFor()
          await action('fit').click()
          await action('focus').click()
          await layout('enlarged')
          await close()
        }
        if (frame.paste) {
          await action('sample').click()
          assert.equal(await modal.locator('pre').textContent(), frame.paste)
          await modal.locator('[data-action="copy"]').click()
          assert.equal(await page.evaluate(() => window.lastCopy), frame.paste)
          await close()
        }
        await page.locator('.viewer .hotspot').click()
      }
      if (quizzes[id]) {
        const [question, options, correct, explanation] = quizzes[id]
        await page.locator('.quiz h1').waitFor()
        assert.equal(await page.locator('.quiz h1').textContent(), question[locale])
        const choices = page.locator('.choice')
        await choices.nth((correct + 1) % options.length).click()
        assert.equal(await page.locator('.choice.wrong').count(), 1)
        await choices.nth(correct).click()
        assert.equal(await page.locator('.choice.right[aria-pressed="true"]').count(), 1)
        assert.ok((await page.locator('#explain').textContent()).includes(explanation[locale]))
        await layout(id + ' checkpoint')
      } else {
        await go('agent', 1)
      }
      await page.locator('#home').click()
      await page.locator('.landing').waitFor()
    }
    assert.match(await page.locator('.start small').textContent(), /46\s*\/\s*46/)
    assert.equal(await page.locator('#gallery').getAttribute('href'), '../')
    assert.deepEqual(errors, [])
    console.log(
      lang,
      width,
      'verified three Critic comparisons, 46 steps and seven checkpoints offline',
    )
  } finally {
    await page.close()
  }
}

async function run() {
  const { frames } = await import('../docs/tutorial/frames.js')
  const lessons = await import('../docs/tutorial/lessons.js')
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.STUDIO_BROWSER_CHANNEL || 'chrome',
  })
  try {
    await Promise.all([
      walk(browser, 'en', 1440, { frames, ...lessons }),
      walk(browser, 'zh', 390, { frames, ...lessons }),
    ])
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
