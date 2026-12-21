// The public gallery can fetch only its own HTML and public submissions in this test.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')
const { studies } = require('../docs/submissions.json')

async function run() {
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.STUDIO_BROWSER_CHANNEL || 'chrome',
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
    const errors = []
    const base = 'https://gallery.test/TrialDesignBench-Studio/'
    page.setDefaultTimeout(5000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', async (route) => {
      const url = route.request().url()
      if (![base, base + 'submissions.json'].includes(url)) {
        errors.push('Unexpected request to ' + url)
        return route.abort()
      }
      const file = url === base ? 'index.html' : 'submissions.json'
      return route.fulfill({ path: path.join(__dirname, '..', 'docs', file) })
    })
    const layout = async (width, mode) => {
      await page.setViewportSize({ width, height: 930 })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(overflow <= 1, mode + ' overflow at ' + width)
      if (process.env.QA_SHOTS) {
        await page.screenshot({
          path: path.join(process.env.QA_SHOTS, 'gallery-' + mode + '-' + width + '.png'),
        })
      }
    }
    await page.goto(base)
    await page.locator('.study h2').waitFor()
    assert.equal(await page.locator('article').count(), studies[0].prompts.length)
    const map = page.locator('.map-link')
    await map.click()
    await page.waitForURL(base + '#coverage')
    await page.locator('.map table').waitFor()
    const matrix = page.locator('.map tbody')
    const byTopic = [
      [1, 1, 2],
      [1, 1, 1],
      [2, 1, 3],
      [1, 1, 0],
      [0, 1, 2],
    ]
    assert.equal(await matrix.locator('tr').count(), 5)
    assert.equal(await matrix.locator('.absent').count(), 2)
    assert.equal(await matrix.locator('a').count(), 13)
    assert.deepEqual(await page.locator('.map tfoot a').allTextContents(), ['5', '5', '8'])
    for (const width of [1440, 900, 768, 390, 320]) await layout(width, 'map')
    const visited = []
    for (const [i, row] of byTopic.entries()) {
      const tr = matrix.locator('tr').nth(i)
      const topic = await tr.locator('th').textContent()
      for (const [j, n] of row.entries()) {
        const cell = tr.locator('td').nth(j)
        const study = studies[j]
        const prompts = study.prompts.filter((p) => p.design_element === topic)
        assert.equal(prompts.length, n)
        if (!n) {
          assert.equal(await cell.locator('a').count(), 0)
          continue
        }
        const a = cell.locator('a')
        assert.equal(await a.textContent(), String(n))
        const href = await a.getAttribute('href')
        await a.click()
        await page.waitForURL(base + href)
        const hits = page.locator('.map-hits')
        await hits.waitFor()
        assert.equal(await page.locator('.map [aria-current]').getAttribute('href'), href)
        assert.equal(await hits.locator('details[open]').count(), 0)
        assert.deepEqual(
          await hits.locator('h3').allTextContents(),
          prompts.map((p) => p.question),
        )
        for (const [k, p] of prompts.entries()) {
          const article = hits.locator('article').nth(k)
          const link = await article.locator('.qid').getAttribute('href')
          assert.equal(link, '#' + study.id + '/' + p.id)
          assert.ok((await article.innerText()).includes(p.design_element_other || p.design_element))
          if (p.design_element === 'Others' && !p.design_element_other) {
            await article.getByText('Needs classification').waitFor()
          }
          visited.push(link)
        }
        await hits.getByText('Back to map').click()
        await page.waitForURL(base + '#coverage')
        await hits.waitFor({ state: 'hidden' })
      }
    }
    assert.equal(new Set(visited).size, 18)
    const group = base + '#coverage/rationale-302/sample-size'
    await page.goto(group)
    await page.reload()
    await page.locator('.map-hits').waitFor()
    for (const width of [320, 1440]) await layout(width, 'hits')
    await page.locator('.map-hits summary').first().click()
    await page.locator('details[open] .criterion').first().waitFor()
    await page.locator('.map-hits .qid').first().click()
    await page.waitForURL(base + '#rationale-302/P-004')
    assert.equal(await page.locator('.selected .qid').textContent(), 'P-004')
    await page.goBack()
    await page.waitForURL(group)
    await page.locator('.map-hits').waitFor()
    await page.locator('#search').fill('kd-3-01')
    await page.locator('.result-study').waitFor()
    assert.equal(await page.locator('article').count(), 5)
    await page.getByText('Clear search').click()
    await page.locator('.map-hits').waitFor()
    assert.equal(await page.locator('article').count(), 3)
    await page.locator('.map tfoot a').nth(1).click()
    await page.waitForURL(base + '#kd-3-01')
    await page.locator('.study .sources').waitFor()
    assert.equal(await page.locator('article').count(), 5)
    await page.setViewportSize({ width: 320, height: 690 })
    await map.click()
    await page.locator('.map table').waitFor()
    await page.locator('#select').selectOption('achieve-1')
    await page.waitForURL(base + '#achieve-1')
    await page.locator('.study .sources').waitFor()
    assert.deepEqual(errors, [])
    console.log('Verified all 15 gallery cells, 18 questions, navigation, search and layouts.')
  } finally {
    await browser.close()
  }
}

run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
