import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type { Trial } from '../src/types'
import { attachPdf } from '../src/pdfStorage'
import {
  indexProtocol,
  originalPages,
  readBundledProtocol,
  readPinnedPdf,
  readPrimaryProtocol,
  readProtocolPDF,
  reviewedProtocol,
  rejectSapOnly,
  verifiedProtocol,
} from '../src/guided/protocol'

const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const pdf = '%PDF-synthetic-arrows'
const sha256 = hash(pdf)
const pages = ['Page one text', '', ' Figure 2. An example  ']
const file = new File([pdf], 'Fixture Protocol.pdf', { type: 'application/pdf' })
const trial: Trial = {
  id: 'figure-study',
  name: 'Synthetic figure',
  title: '',
  indication: '',
  phase: '',
  doi: '',
  sourceUrl: '',
  sourceName: file.name,
  sections: pages.map((text, i) => ({
    id: 'p' + i,
    section: String(i + 1),
    page: String(i + 1),
    title: '',
    text,
  })),
}
const protocol = { name: 'Protocol', url: '', pages: 3, sha256 }
const sap = { ...protocol, name: 'SAP' }

test('Local, indexed and bundled PDFs detect sorted physical pages, ignoring invalid hints', async (t) => {
  let figures: unknown = [3, 0, 1.1, 4, '1', 2, 2, null]
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    assert.equal(init.mode, 'same-origin')
    assert.equal(init.redirect, 'error')
    if (path === '/tdb-docs/' + sha256 + '.pdf') return new Response(pdf)
    assert.equal(path, '/api/extract')
    return Response.json({ pages, figurePages: figures })
  })
  await attachPdf(trial.id, file, pages)
  const sources = [
    await readProtocolPDF(file),
    await readPrimaryProtocol(trial),
    await readBundledProtocol({ ...trial, sourceDocuments: [protocol, sap] }),
  ]
  for (const source of sources) {
    assert.deepEqual(source.figurePages, [2, 3])
    assert.equal(source.doc.pdfSha256, sha256)
    assert.equal(source.doc.hash, hash(JSON.stringify(pages)))
    assert.deepEqual(originalPages(source.doc), pages)
    assert.equal('figurePages' in source.doc, false)
  }
  figures = undefined
  assert.deepEqual((await readPrimaryProtocol(trial)).figurePages, [])
  await assert.rejects(readPrimaryProtocol({ ...trial, sourceDocuments: [sap] }), /SAP/)
})

test('Only reviewed captions enter the pinned hash. Raw text, PDF identity and prior references are independent', async () => {
  const raw = await indexProtocol(file.name, pages, '', sha256)
  const unchecked = {
    text: 'unconfirmed text',
    model: 'local-test',
    uncertainties: 'check labels',
    checked: false,
  }
  assert.equal(await reviewedProtocol(raw, { 1: unchecked }), raw)
  const text = 'A -> B [0.25]'
  const next = await reviewedProtocol(raw, {
    1: unchecked,
    2: { ...unchecked, text, checked: true },
  })
  assert.notEqual(next.hash, raw.hash)
  assert.equal(next.pdfSha256, raw.pdfSha256)
  assert.deepEqual(
    next.sections.map((s) => s.page),
    ['1', '2', '3'],
  )
  assert.equal(next.sections[0].text, pages[0])
  assert.ok(next.sections[1].text.includes(text))
  assert.equal(next.sections[2].text, pages[2])
  assert.deepEqual(originalPages(next), pages)
  await attachPdf(trial.id, file, pages)
  assert.equal((await readPinnedPdf(trial, next, 'empty-cache'))?.file, file)
  const different = new File([pdf + 'different bytes'], file.name)
  await attachPdf(trial.id, different, pages)
  assert.equal(await readPinnedPdf(trial, next, 'empty-cache'), undefined)
  assert.equal(next.hash, hash(JSON.stringify(next.sections.map((s) => s.text))))
  assert(!/local-test|check labels|unconfirmed text/.test(JSON.stringify(next)))
  assert(
    !verifiedProtocol({ ...trial, workflowProtocol: next }, [
      { sectionId: raw.sections[0].id, quote: pages[0] },
    ]),
  )
  assert(
    verifiedProtocol({ ...trial, workflowProtocol: next }, [
      { sectionId: next.sections[1].id, quote: text },
    ]),
  )
  assert.deepEqual(
    raw.sections.map((s) => s.text),
    pages,
  )
  await assert.rejects(reviewedProtocol(raw, { 4: { text, checked: true } }))
  await assert.rejects(reviewedProtocol(raw, { 3: { text: 'x'.repeat(4801), checked: true } }))
})

test('SAP-only digests remain blocked, even if renamed. An identical verified combined edition is allowed', () => {
  assert.throws(() => rejectSapOnly({ ...trial, sourceDocuments: [sap] }, sha256), /SAP/)
  assert.throws(
    () =>
      rejectSapOnly(
        { ...trial, sourceDocuments: [sap, { ...protocol, sha256: hash('other') }] },
        sha256,
      ),
    /SAP/,
  )
  assert.doesNotThrow(() => rejectSapOnly({ ...trial, sourceDocuments: [sap, protocol] }, sha256))
})
