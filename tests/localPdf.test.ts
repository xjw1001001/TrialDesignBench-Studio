import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { readPdf } from '../src/pdfStorage'

test('bundled PDFs require the selected local file, byte digest and every matching extracted page', async (t) => {
  const pdf = '%PDF-fictional'
  const digest = createHash('sha256').update(pdf).digest('hex')
  const pages = ['Fictional source.', '', 'Final page.']
  const requests: string[] = []
  let data = 'incorrect bytes'
  let extracted = pages.slice(0, 2)
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    requests.push(path)
    assert.equal(init.redirect, 'error')
    assert.equal(init.mode, 'same-origin')
    if (path === '/api/extract') {
      assert.equal(init.method, 'POST')
      assert.equal(await (init.body as File).text(), pdf)
      return Response.json({ pages: extracted })
    }
    assert.equal(path, '/tdb-docs/' + digest + '.pdf')
    return new Response(data)
  })
  for (const input of [undefined, '../' + digest, digest.toUpperCase(), 'https://example.org']) {
    assert.equal(await readPdf('fixture', pages, input), undefined)
  }
  assert.equal(requests.length, 0)
  assert.equal(await readPdf('fixture', pages, digest), undefined)
  assert.equal(requests.length, 1)
  data = pdf
  assert.equal(await readPdf('fixture', pages, digest), undefined)
  assert.equal(requests.length, 3)
  extracted = pages
  const open = () => readPdf('fixture', pages, digest)
  const [first, second] = await Promise.all([open(), open()])
  assert.equal(first?.remember, false)
  assert.equal(await first?.file.text(), pdf)
  assert.equal(first?.file, second?.file)
  assert.equal((await open())?.file, first?.file)
  assert.equal(requests.length, 5)
  assert.equal(await readPdf('fixture', [...pages].reverse(), digest), undefined)
  assert.equal(await readPdf('fixture', pages), undefined)
})
