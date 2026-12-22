// Optional from Studio root: node packages/tdb-solver/tests/figure_review_smoke.cjs
// Uses Studio's Playwright installation. No server, PDF fixture, key or model is needed.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require('playwright')

async function smoke() {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
  try {
    const printer = await browser.newPage()
    async function pdf(name, title) {
      await printer.setContent(
        '<p style="break-after:page">' +
          title +
          '</p><p>Figure 1. Invented flow</p>' +
          '<svg width="210" height="50"><circle cx="20" cy="20" r="18"/>' +
          '<path d="M45 20 L145 20 M135 10 L145 20 L135 30" stroke="black" fill="none"/>' +
          '<rect x="155" y="2" width="36" height="36"/></svg>',
      )
      return { name, mimeType: 'application/pdf', buffer: await printer.pdf() }
    }
    const first = await pdf('first.pdf', 'First fictional document')
    const next = await pdf('second.pdf', 'Second fictional document')
    await printer.close()

    const page = await browser.newPage({ viewport: { width: 390, height: 850 } })
    page.setDefaultTimeout(8000)
    const calls = [],
      errors = []
    const host = 'https://fixture.invalid'
    const model = 'offline-fixture'
    page.on('pageerror', (err) => errors.push(err.message))
    await page.route('**/*', (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== host) return route.abort()
      const asset = url.pathname.slice(1) || 'index.html'
      if (asset === 'api/config') return route.fulfill({ json: { model, host: 'offline' } })
      if (asset === 'api/complete') {
        const body = req.postDataJSON()
        calls.push(body)
        const value =
          body.stage === 'plan'
            ? { requirements: 'Report the shapes.', search_terms: '' }
            : { facts: 'Two shapes on page 2', pages: '2, 3', gaps: 'none' }
        return route.fulfill({ json: { model, value } })
      }
      if (['pdf.mjs', 'pdf.worker.mjs'].includes(asset))
        return route.fulfill({
          path: require.resolve('pdfjs-dist/build/' + asset),
          contentType: 'text/javascript',
        })
      if (/^[a-z0-9-]+\.(html|js|json)$/.test(asset))
        return route.fulfill({ path: path.join(__dirname, '..', asset) })
      return route.abort()
    })
    const field = (name) => page.locator('#figure-' + name)
    const text = field('text')
    const picker = field('page')
    const load = async (file) => {
      await page.locator('#source').setInputFiles(file)
      await field('heading').filter({ hasText: '1 possible pages' }).waitFor()
      await field('heading').click()
      await page.locator('canvas[aria-label="Original PDF page 2"]').waitFor()
      assert.equal(await picker.inputValue(), '2')
      assert.equal(await text.inputValue(), '')
      assert.equal(await field('count').textContent(), 'No figure text included')
      assert.ok(await field('remove').isDisabled())
    }
    await page.goto(host)
    await page.fill('#question', 'What shapes are linked in Figure 1?')
    await page.selectOption('#kind', 'extraction_only')
    await load(first)
    await text.fill('Old approved draft')
    await field('apply').click()
    assert.match(await field('count').textContent(), /Included pages .*2/)
    await text.fill('Old pending draft')
    await load(next)

    await text.fill('Never include this unreviewed edit')
    assert.ok(await picker.isDisabled())
    await field('heading').click()
    await page.click('#start')
    await page.locator('#error').filter({ hasText: 'pending figure text' }).waitFor()
    assert.ok(await text.isVisible())
    assert.equal(await page.getByTestId('api-panel').count(), 0)
    await field('discard').click()
    assert.equal(await text.inputValue(), '')
    assert.ok(await picker.isEnabled())

    await picker.selectOption('1')
    await page.locator('canvas[aria-label="Original PDF page 1"]').waitFor()
    await text.fill('Remove this trial draft')
    await field('apply').click()
    assert.match(await field('count').textContent(), /Included pages .*1/)
    await field('remove').click()
    assert.equal(await field('count').textContent(), 'No figure text included')
    assert.equal(await text.inputValue(), '')

    await picker.selectOption('2')
    await page.locator('canvas[aria-label="Original PDF page 2"]').waitFor()
    const reviewed = 'Circle -> square'
    await text.fill(reviewed)
    await field('apply').click()
    await text.fill('Discard this later edit')
    await field('discard').click()
    assert.equal(await text.inputValue(), reviewed)
    await page.click('#start')
    const confirm = page.getByTestId('api-confirm')
    await confirm.waitFor()
    assert.equal(calls.length, 0)
    await confirm.click()
    await page.getByTestId('api-local-plan').waitFor()
    assert.match(await page.getByTestId('api-included-figures').innerText(), /· 2$/)
    assert.equal(await page.getByTestId('api-omitted-citations').count(), 0)
    await confirm.click()
    await page.locator('[data-step="method"]').waitFor()
    assert.match(await page.getByTestId('api-omitted-citations').innerText(), /· 3\./)
    assert.deepEqual(
      calls.map((c) => c.stage),
      ['plan', 'evidence'],
    )
    assert.ok(calls.every((c) => c.confirm === true && c.model === model))
    assert.deepEqual(Object.keys(JSON.parse(calls[0].content)), ['question'])
    const { source } = JSON.parse(calls[1].content)
    assert.equal(source.length, 2)
    assert.equal(source.find((s) => s.page === 1).text, 'Second fictional document')
    const figure = source.find((s) => s.page === 2).text
    assert.match(
      figure,
      /^\[Studio reviewed figure .*physical page 2\]\nCircle -> square\n\[End of figure transcript\]\n\nFigure 1\. Invented flow/,
    )
    assert.doesNotMatch(
      JSON.stringify(calls),
      /Old approved|Old pending|Never include|Remove this|Discard this|First fictional|base64/,
    )
    assert.deepEqual(errors, [])
    console.log(
      'PDF figure edits, discard, removal, file replacement and confirmed evidence passed.',
    )
  } finally {
    await browser.close()
  }
}

smoke().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
