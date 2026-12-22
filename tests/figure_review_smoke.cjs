// node tests/figure_review_smoke.cjs — in-memory Vite build, synthetic PDF, no real server or model.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const hash = (s) => createHash('sha256').update(s).digest('hex')
const pages = ['Synthetic page one', 'Figure 1']
const entry = `
import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Ctx} from './core'
import {ProtocolPicker} from './guided/ProtocolPicker'
import './style.css'
function App() {
  const [data,edit]=useState({trials:[{id:'study',name:'Example',sourceUrl:'',sourceName:'Protocol',sections:${JSON.stringify(pages)}.map(text=>({text}))}]})
  const trial=data.trials[0]
  return <Ctx.Provider value={{edit}}>
    <ProtocolPicker trial={trial} evidence={[]} onChange={()=>{}}/>
    {trial.workflowProtocol && <output hidden data-testid="pinned">{JSON.stringify(trial.workflowProtocol)}</output>}
  </Ctx.Provider>
}
createRoot(document.getElementById('root')).render(<App/>)`

async function test() {
  const { build } = await import('vite')
  const { output } = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    build: { write: false, minify: false },
    plugins: [
      {
        name: 'figure-fixture',
        enforce: 'pre',
        load(id) {
          if (id.endsWith('/src/main.tsx')) return entry
        },
      },
    ],
  })
  const assets = new Map(output.map((o) => ['/' + o.fileName, o.code ?? o.source]))
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' })
  try {
    const generator = await browser.newPage()
    await generator.setContent(
      '<p style="break-after:page">Synthetic page one</p><p>Figure 1</p><p>A -&gt; B [0.25]</p>',
    )
    const pdf = await generator.pdf()
    await generator.close()
    const page = await browser.newPage({ viewport: { width: 390, height: 850 } })
    page.setDefaultTimeout(8000)
    const id = (x) => page.getByTestId(x)
    const button = (name) => page.getByRole('button', { name, exact: true })
    const source = 'https://fixture.invalid'
    const errors = []
    const previews = [],
      runs = []
    page.on('pageerror', (e) => errors.push(e.message))
    const model = 'fixture-model',
      operation = 'figure',
      requestHash = 'synthetic-request'
    const status = {
      ready: true,
      models: { author: model },
      host: 'fixture',
      kind: 'compatible',
      keySource: 'test',
      count: 0,
      ceiling: 8,
      busy: false,
    }
    await page.route('**/*', (route) => {
      const req = route.request(),
        url = new URL(req.url())
      if (url.origin !== source) return route.abort()
      const path = url.pathname === '/' ? '/index.html' : url.pathname
      if (assets.has(path))
        return route.fulfill({
          body: assets.get(path),
          contentType: path.endsWith('.html')
            ? 'text/html'
            : path.endsWith('.css')
              ? 'text/css'
              : 'text/javascript',
        })
      if (path === '/api/extract') return route.fulfill({ json: { pages, figurePages: [2] } })
      if (path === '/api/ai/status') return route.fulfill({ json: status })
      if (path === '/api/ai/preview') {
        const body = req.postDataJSON()
        previews.push(body)
        return route.fulfill({
          json: {
            model,
            operation,
            requestHash,
            status,
            ticket: 'ticket-' + previews.length,
            system: 'Compare the printed arrows',
            content: body.payload,
          },
        })
      }
      if (path === '/api/ai/run') {
        runs.push(req.postDataJSON())
        return route.fulfill({
          json: {
            value: { transcript: 'A -> B', uncertainties: 'Check arrow weight' },
            receipt: { operation, model, requestedModel: model, status: 'completed', requestHash },
          },
        })
      }
      return route.abort()
    })
    const open = async () => {
      await page.goto(source)
      await id('protocol-upload').setInputFiles({
        name: 'Test Protocol.pdf',
        mimeType: 'application/pdf',
        buffer: pdf,
      })
      await id('figure-omitted').waitFor()
      await id('figure-preview').waitFor()
    }
    await open()
    const image = page.locator('.fr-scroll img')
    const jpeg = await image.getAttribute('src')
    assert.match(jpeg, /^data:image\/jpeg;base64,/)
    assert.ok(Buffer.from(jpeg.split(',')[1], 'base64').length <= 2 * 1024 ** 2)
    assert.equal(
      await image.evaluate(async (img) => {
        await img.decode()
        return Math.max(img.naturalWidth, img.naturalHeight)
      }),
      2200,
    )
    await button('Zoom in').click()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
    await button('Fit width').click()
    assert.equal(previews.length, 0)
    await id('figure-preview').click()
    const modal = page.getByRole('dialog')
    await modal.getByText('Compare the printed arrows').waitFor()
    assert.equal(await modal.locator('img').getAttribute('src'), jpeg)
    assert.ok((await modal.innerText()).includes(model))
    await modal.getByRole('button', { name: 'Cancel' }).click()
    await id('figure-preview').click()
    await id('figure-confirm').waitFor()
    assert.equal(runs.length, 0)
    await id('figure-confirm').click()
    await page.getByText(/Check arrow weight/).waitFor()
    const request = { operation, payload: { page: 2, image: jpeg } }
    assert.deepEqual(previews, [request, request])
    assert.deepEqual(runs, [{ ...request, confirm: true, ticket: 'ticket-2' }])
    assert.equal(await id('figure-text').inputValue(), 'A -> B')
    assert.equal(await id('figure-include').isChecked(), false)
    await id('figure-include').check()
    await id('figure-text').fill('A -> B [0.25]')
    assert.equal(await id('figure-include').isChecked(), false)
    await id('figure-include').check()
    await id('figure-page').fill('1')
    await id('figure-open').click()
    await page.getByAltText('Physical protocol page 1').waitFor()
    await id('figure-text').fill('Private, unreviewed')
    await id('figure-omitted').waitFor()
    await id('protocol-pin').click()
    const frozen = JSON.parse(await id('pinned').textContent())
    assert.equal(frozen.pdfSha256, hash(pdf))
    assert.equal(frozen.sections[0].text, pages[0])
    assert.ok(frozen.sections[1].text.includes('A -> B [0.25]'))
    assert.equal(frozen.hash, hash(JSON.stringify(frozen.sections.map((s) => s.text))))
    assert.doesNotMatch(JSON.stringify(frozen), /data:image|Check arrow|fixture-model|Private/)
    assert.equal(await id('figure-review').count(), 0)
    await id('figure-coverage').locator('summary').click()
    assert.match(await id('figure-coverage').innerText(), /A -> B \[0\.25\]/)
    assert.doesNotMatch(await id('figure-coverage').innerText(), /Private, unreviewed/)
    await button('Browse 2 pages').click()
    assert.match(
      await page.getByRole('link', { name: 'Original PDF' }).getAttribute('href'),
      /^blob:/,
    )
    await open()
    await id('protocol-pin').click()
    assert.equal(await id('figure-coverage').count(), 0)
    assert.equal(JSON.parse(await id('pinned').textContent()).hash, hash(JSON.stringify(pages)))
    await page.goto(source)
    await id('protocol-pin').click()
    assert.equal(JSON.parse(await id('pinned').textContent()).hash, hash(JSON.stringify(pages)))
    assert.equal(runs.length, 1)
    assert.deepEqual(errors, [])
    console.log(
      'Synthetic figure rendering, preview consent, verification, omission and PDF integrity passed.',
    )
  } finally {
    await browser.close()
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
