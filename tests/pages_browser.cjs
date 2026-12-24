// Serve the checked-in Pages files at their real subpath, without a development server.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')
const live = process.argv.includes('--live')
const base = live
  ? 'https://xjw1001001.github.io/TrialDesignBench-Studio/'
  : 'https://gallery.test/TrialDesignBench-Studio/'

async function run(check) {
  const browser = await chromium.launch({ channel: process.env.STUDIO_BROWSER_CHANNEL || 'chrome' })
  try {
    for (const [lang, width] of [
      ['zh', 360],
      ['en', 1360],
    ]) {
      const page = await browser.newPage({
        locale: lang === 'zh' ? 'zh-CN' : 'en-US',
        viewport: { width, height: 900 },
        serviceWorkers: 'block',
      })
      page.setDefaultTimeout(live ? 20000 : 6500)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('response', (r) => {
        if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
      })
      await page.route('**/*', (route) => {
        const request = route.request()
        const url = request.url()
        if (
          request.method() !== 'GET' ||
          !url.startsWith(base) ||
          !['document', 'stylesheet', 'script', 'fetch', 'image'].includes(request.resourceType())
        ) {
          errors.push('Unexpected request ' + url)
          return route.abort()
        }
        if (live) return route.continue()
        const file = url.slice(base.length).split(/[?#]/)[0]
        const target = !file || file.endsWith('/') ? file + 'index.html' : file
        return route.fulfill({ path: path.join(__dirname, '..', 'docs', target) })
      })
      await check(page, lang, width)
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
const checkPages = (fn) =>
  run(fn).catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
module.exports = { checkPages, base, assert, live }
