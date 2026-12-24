// Static Pages exercise. Network access is restricted to the walkthrough itself.
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')
const live = process.argv.includes('--live')
const base = live
  ? 'https://xjw1001001.github.io/TrialDesignBench-Studio/study/'
  : pathToFileURL(path.resolve(__dirname, '../docs/study') + path.sep).href
async function run() {
  const browser = await chromium.launch({ channel: process.env.STUDIO_BROWSER_CHANNEL || 'chrome' })
  try {
    for (const lang of ['zh', 'en']) {
      const p = await browser.newPage({ viewport: { width: 1360, height: 940 }, serviceWorkers: 'block' })
      const errors = []
      p.on('pageerror', (e) => errors.push(e.message))
      p.on('response', (r) => {
        if (r.status() >= 400) errors.push(r.url())
      })
      await p.route('**/*', (r) => {
        const req = r.request()
        if (req.method() === 'GET' && req.url().startsWith(base)) return r.continue()
        errors.push('Unexpected request ' + req.url())
        return r.abort()
      })
      const pick = (key) => p.locator('[data-act="' + key + '"]').click()
      const file = base + lang + '.html'
      p.setDefaultTimeout(7500)
      await p.goto(file)
      await p.locator('main').waitFor()
      const screen = async (name) => {
        const target = process.env.STUDY_GUIDE_SHOTS
        if (target)
          await p.screenshot({ path: path.join(target, lang + '-' + name + '.png'), fullPage: true })
      }
      for (const width of [1360, 360]) {
        await p.setViewportSize({ width, height: 920 })
        const inspect = async (route, number) => {
          await p.waitForURL(file + '#' + route + '/' + number)
          await p.locator('.steps a:nth-child(' + number + ')[aria-current=step]').waitFor()
          assert.equal(
            await p.locator('.lang').getAttribute('href'),
            './' + (lang === 'zh' ? 'en' : 'zh') + '.html#' + route + '/' + number,
          )
          assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
          await screen(width + '-' + route + '-' + number)
        }
        await p.goto(file + '#review/1')
        await inspect('review', 1)
        assert.equal(await p.locator('.qid').count(), 8)
        for (const route of ['review', 'create']) {
          for (let i = 1; i <= 5; i++) {
            await inspect(route, i)
            if (i === (route === 'review' ? 3 : 4)) {
              assert.equal(await p.locator('.content .tag').count(), 0)
              await pick('next')
              assert.equal(await p.locator('.content .tag').count(), route === 'review' ? 4 : 3)
            }
            if (route === 'review' && i === 5) assert.match(await p.locator('.scores').innerText(), /3 \/ 4/)
            if (route === 'create' && i === 3) {
              await pick('add')
              assert.match(await p.locator('.content').innerText(), /5 → 6/)
            }
            if (route === 'create' && i === 5) {
              await pick('next')
              assert.equal(await p.locator('[data-act=freeze]').getAttribute('aria-pressed'), 'true')
            }
            await pick('next')
          }
        }
        await p.waitForURL(file + '#review/1')
        await p.locator('.steps a').nth(3).click()
        await p.waitForURL(file + '#review/4')
        await pick('rewrite')
        assert.match(await p.locator('.lang').getAttribute('href'), /#review\/4\/rewrite$/)
        await pick('next')
        await p.waitForURL(file + '#review/5/rewrite')
        assert.doesNotMatch(await p.locator('.scores').innerText(), /3 \/ 4/)
        assert.equal(await p.locator('.scores b').count(), 2)
        await p.locator('.lang').click()
        assert.equal(await p.locator('html').getAttribute('lang'), lang === 'zh' ? 'en' : 'zh-Hans')
        assert.match(p.url(), /#review\/5\/rewrite$/)
      }
      assert.deepEqual(errors, [])
      console.log(lang, 'study guide verified at mobile and desktop widths')
      await p.close()
    }
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
