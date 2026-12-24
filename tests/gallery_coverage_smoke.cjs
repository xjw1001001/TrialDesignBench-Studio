// Use only local public gallery fixtures unless --live is explicitly requested.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')
const { studies } = require('../docs/submissions.json')
const live = process.argv.includes('--live')

async function run() {
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.STUDIO_BROWSER_CHANNEL || 'chrome',
  })
  try {
    const page = await browser.newPage({
      locale: 'en-US',
      viewport: { width: 1440, height: 940 },
      serviceWorkers: 'block',
    })
    const errors = []
    const base = live
      ? 'https://xjw1001001.github.io/TrialDesignBench-Studio/'
      : 'https://gallery.test/TrialDesignBench-Studio/'
    const files = ['index.html', 'site.js', 'site.css', 'gallery.js', 'gallery.css', 'submissions.json']
    page.setDefaultTimeout(live ? 20000 : 5000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', async (route) => {
      const url = route.request().url().split(/[?#]/)[0]
      const file = url === base ? 'index.html' : url.slice(base.length)
      if (!url.startsWith(base) || route.request().method() !== 'GET' || !files.includes(file)) {
        errors.push('Unexpected request to ' + url)
        return route.abort()
      }
      if (live) return route.continue()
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
    await layout(1440, 'study')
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
    const language = page.locator('#site-lang')
    await page.locator('#select').selectOption('rationale-302')
    await page.locator('#question-jump').selectOption('#rationale-302/P-007')
    await page.locator('article.selected summary').click()
    const question = page.locator('article.selected')
    const prompt = studies[2].prompts[6]
    const criteria = prompt.rubrics.flatMap((r) => r.criteria.map((c) => c.criterion))
    const practice = question.locator('details[open] .practice-link')
    assert.equal(await practice.getAttribute('href'), base + 'workflows/?lang=en#review/1')
    await language.selectOption('zh')
    assert.equal(page.url(), base + '?lang=zh#rationale-302/P-007')
    assert.equal(await page.locator('html').getAttribute('lang'), 'zh-Hans')
    assert.equal(await question.locator('h3').textContent(), prompt.question)
    assert.deepEqual(await question.locator('details[open] .criterion').allTextContents(), criteria)
    assert.equal(await practice.getAttribute('href'), base + 'workflows/?lang=zh#review/1')
    assert.match(await practice.innerText(), /审题演练/)
    assert.equal(await page.locator('#question-jump').inputValue(), '#rationale-302/P-007')
    await layout(320, 'open-zh')
    await layout(1440, 'open-zh')
    await page.locator('#outline a[aria-current][href="#rationale-302/P-007"]').waitFor()
    await page.locator('#outline a[href="#rationale-302/P-004"]').click()
    await question.locator('.qid').filter({ hasText: 'P-004' }).waitFor()
    assert.equal(
      await page.locator('#outline a[aria-current]').getAttribute('href'),
      '#rationale-302/P-004',
    )
    await map.click()
    await page.locator('.map tbody tr').first().getByText('假设与终点').waitFor()
    await page.locator('.map a[href="#coverage/rationale-302/endpoints"]').click()
    await page.locator('.map-hits summary').first().click()
    await language.selectOption('en')
    await page.locator('.map-hits details[open] .criterion').first().waitFor()
    assert.equal(page.url(), base + '?lang=en#coverage/rationale-302/endpoints')
    await page.locator('#search').fill('推导题')
    const count = studies
      .flatMap((s) => s.prompts)
      .filter((p) => p.question_type === 'derivation_required').length
    assert.equal(await page.locator('article').count(), count)
    await language.selectOption('zh')
    assert.equal(await page.locator('#search').inputValue(), '推导题')
    assert.equal(await page.locator('article').count(), count)
    await page.getByText('清空搜索').click()
    await page.locator('.map-hits').waitFor()
    await page.reload()
    await page.getByText('返回覆盖图').click()
    await page.locator('.map-hits').waitFor({ state: 'hidden' })
    await layout(390, 'coverage-zh')
    assert.deepEqual(errors, [])
    console.log('Verified all 15 coverage cells, 18 questions, bilingual navigation, search and layouts.')
  } finally {
    await browser.close()
  }
}

run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
