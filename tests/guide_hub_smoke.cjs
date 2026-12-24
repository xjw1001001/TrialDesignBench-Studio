// Exercise the public guide directory from local fixtures, or GitHub Pages with --live.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')

const live = process.argv.includes('--live')
const base = live
  ? 'https://xjw1001001.github.io/TrialDesignBench-Studio/'
  : 'https://gallery.test/TrialDesignBench-Studio/'
const hub = base + 'workflows/'
const chapters = ['set', 'propose', 'review', 'contribute', 'draft', 'harbor', 'solver']

async function check(browser, locale, width) {
  const page = await browser.newPage({
    locale,
    viewport: { width, height: 920 },
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(live ? 20000 : 6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  await page.route('**/*', (route) => {
    const req = route.request()
    if (req.method() !== 'GET' || !req.url().startsWith(base)) {
      errors.push('Unexpected request ' + req.method() + ' ' + req.url())
      return route.abort()
    }
    if (live) return route.continue()
    const file = req.url().slice(base.length).split(/[?#]/)[0]
    return route.fulfill({
      path: path.join(__dirname, '..', 'docs', file, !file || file.endsWith('/') ? 'index.html' : ''),
    })
  })
  const links = page.locator('a[href]:visible')
  const destinations = () => links.evaluateAll((list) => list.map((a) => a.href))
  const open = async (url) => {
    const index = (await destinations()).indexOf(url)
    assert.ok(index >= 0, 'Missing link to ' + url)
    await links.nth(index).click()
    await page.waitForURL(url)
  }
  const language = () => page.evaluate(() => document.documentElement.lang.split('-')[0])
  const inspect = async (lang) => {
    await page.locator('a[href*="#create/1"]:visible').first().waitFor()
    assert.equal(await language(), lang)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    const study = base + 'study/' + lang + '.html#'
    const tutorial = base + 'tutorial/?lang=' + lang
    const routes = chapters.map((id) => hub + lang + '.html#' + id + '/1')
    const examples = [study + 'create/1', study + 'review/1', tutorial + '#critic/1', tutorial]
    const hrefs = await destinations()
    for (const url of [...examples, ...routes]) assert.ok(hrefs.includes(url), 'Missing ' + url)
    return [...examples, routes[0]]
  }

  const initial = locale.split('-')[0]
  await page.goto(hub)
  await inspect(initial)
  const other = initial === 'en' ? 'zh' : 'en'
  await page.goto(base + 'study/?lang=' + other)
  await page.waitForURL(hub + '?lang=' + other)
  await inspect(other)
  await page.goto(base)
  await page.locator('.study h2').waitFor()
  assert.equal(await page.locator('a[href^="./workflows/"]').count(), 2)
  assert.equal(await page.locator('a[href^="./tutorial/"], a[href^="./study/"]').count(), 0)
  const directory = hub + '?lang=' + other
  await open(directory)
  await inspect(other)
  await open(hub + '?lang=' + initial)
  await inspect(initial)
  await open(directory)
  for (const url of await inspect(other)) {
    await open(url)
    const back = page.locator('.guides-home:visible').first()
    await back.waitFor()
    assert.equal(await language(), other)
    assert.equal(await back.evaluate((a) => a.href), directory)
    await back.click()
    await page.waitForURL(directory)
    await inspect(other)
  }
  assert.deepEqual(errors, [])
  await page.close()
  console.log('Guide links and return paths verified', initial, '→', other, width, live ? 'live' : 'offline')
}

async function run() {
  const browser = await chromium.launch({ channel: process.env.STUDIO_BROWSER_CHANNEL || 'chrome' })
  try {
    await check(browser, 'en-US', 360)
    await check(browser, 'zh-CN', 1360)
  } finally {
    await browser.close()
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
