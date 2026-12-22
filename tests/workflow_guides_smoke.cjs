// Validate both static guides offline. --live checks the published GitHub Pages URLs.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const { pathToFileURL } = require('node:url')
const path = require('node:path')

const live = process.argv.includes('--live')
const root = live
  ? 'https://xjw1001001.github.io/TrialDesignBench-Studio/workflows/'
  : pathToFileURL(path.resolve(__dirname, '../docs/workflows') + path.sep).href
async function run() {
  const browser = await chromium.launch({ channel: process.env.STUDIO_BROWSER_CHANNEL || 'chrome' })
  try {
    const ids = ['set', 'propose', 'review', 'contribute', 'draft', 'harbor', 'solver']
    for (const language of ['zh', 'en']) {
      const page = await browser.newPage({
        viewport: { width: language === 'zh' ? 390 : 1440, height: 960 },
        serviceWorkers: 'block',
      })
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('response', (r) => {
        if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
      })
      await page.route('**/*', (r) =>
        r.request().url().startsWith(root) && r.request().method() === 'GET'
          ? r.continue()
          : r.abort(),
      )
      await page.goto(root + language + '.html#set/1')
      page.setDefaultTimeout(6500)
      await page.locator('.chapters a').first().waitFor({ state: 'attached' })
      assert.equal(await page.locator('.chapters a').count(), ids.length)
      const seen = new Set()
      for (let i = 0; i < 100; i++) {
        const step = await page.locator('.steps a[aria-current=step]').getAttribute('href')
        if (seen.has(step)) break
        seen.add(step)
        assert.equal(new URL(page.url()).hash, step)
        assert.ok((await page.locator('h1').innerText()).trim())
        assert.ok((await page.locator('#work').innerText()).includes('ORBIT-DEMO'))
        const alt = language === 'en' ? 'zh' : 'en'
        assert.equal(
          await page.locator('.lang a[href*="' + alt + '.html"]').getAttribute('href'),
          './' + alt + '.html' + step,
        )
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
          step,
        )
        if (step.startsWith('#review/')) {
          const card = page.locator('.frame > .question-card')
          assert.match(await card.locator('.prompt').innerText(), /A/)
          assert.equal(await card.locator('li').count(), Number(step.split('/')[1]) < 6 ? 1 : 2)
          assert.match(await card.innerText(), /C1 · Add/)
        }
        if (step === '#review/4') {
          assert.equal(await page.locator('.cell.warn').count(), 2)
          assert.match(await page.locator('.screen-title').innerText(), /Rubric stress test/)
        }
        if (step === '#review/7') {
          await page.locator('.previous summary').click()
          assert.equal(await page.locator('.previous li:visible').count(), 1)
          assert.match(await page.locator('.control').innerText(), /Approve and close QA/)
        }
        if (step === '#review/6' || step === '#propose/3') {
          assert.equal(await page.locator('.guide-link').getAttribute('href'), '#draft/1')
        }
        if (step === '#draft/2') {
          assert.equal(await page.locator('.question-card li').count(), 0)
          assert.match(await page.locator('.control').innerText(), /Preview grading/)
        }
        if (step === '#draft/3') {
          assert.match(await page.locator('.cell.warn').innerText(), /2\/2/)
        }
        if (step === '#draft/4') {
          assert.match(await page.locator('.cell.warn').innerText(), /Out of date|已过期/)
        }
        if (step === '#draft/5') {
          assert.equal(await page.locator('.cell.ok').count(), 2)
          assert.match(await page.locator('.screen-title').innerText(), /TDB · 4\/4/)
        }
        if (step === '#set/3') {
          const inputs = page.locator('.quota input')
          assert.equal(await inputs.count(), 5)
          assert.deepEqual(
            await inputs.evaluateAll((list) => list.map((n) => n.valueAsNumber)),
            [1, 1, 1, 1, 0],
          )
          await inputs.last().fill('5')
          assert.match(await page.locator('.quota output').innerText(), /9.*2/)
          await page.locator('.quota button').click()
          assert.equal(await inputs.last().inputValue(), '0')
        }
        await page.locator('a[rel=next]').click()
        await page.waitForFunction(
          (old) =>
            document.querySelector('.steps a[aria-current=step]')?.getAttribute('href') !== old,
          step,
        )
      }
      assert.deepEqual([...new Set([...seen].map((s) => s.slice(1).split('/')[0]))], ids)
      assert.ok(seen.size >= 30)
      await page.goto(root + language + '.html#review/6')
      await page.locator('.guide-link[href="#draft/1"]').click()
      await page.locator('.steps a[href="#draft/1"][aria-current=step]').waitFor()
      await page.locator('.steps a[href="#draft/4"]').click()
      await page.locator('.guide-link[href="#review/4"]').click()
      await page.locator('.steps a[href="#review/4"][aria-current=step]').waitFor()
      await page.locator('.control').click()
      assert.equal(await page.locator('#checkpoint:focus').count(), 1)
      await page.locator('.steps a[href="#review/6"]').click()
      await page.locator('.guide-link[href="#draft/1"]').click()
      await page.locator('.steps a[href="#draft/5"]').click()
      await page.locator('.guide-link[href="#review/7"]').click()
      await page.locator('.steps a[href="#review/7"][aria-current=step]').waitFor()
      assert.deepEqual(errors, [])
      console.log(
        language,
        seen.size,
        'steps across',
        ids.length,
        'workflows verified',
        live ? 'online' : 'offline',
      )
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
