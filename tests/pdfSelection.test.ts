import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findSpan, mapQuotes } from '../src/pdfSelection'
import { attachPdf, readPdf } from '../src/pdfStorage'

const pages = [
  'Patients receiving both\ntreatments are in their',
  'Randomized treatment.\nOnly the other drug…',
  'Other text.',
]
const sections = pages.map((text, i) => ({
  id: 'p' + i,
  section: '',
  title: 'Page ' + (i + 1),
  page: String(i + 1),
  text,
}))

test('PDF selections spanning pages keep the exact extracted quote for each page', () => {
  assert.deepEqual(
    mapQuotes(sections, [
      { index: 0, text: 'receiving both treatments are in their' },
      { index: 1, text: 'Randomizedtreatment. ' },
    ]),
    [
      { sectionId: 'p0', quote: 'receiving both\ntreatments are in their' },
      { sectionId: 'p1', quote: 'Randomized treatment.' },
    ],
  )
})

test('unmatched or skipped PDF pages cannot create a partial citation', () => {
  assert.throws(
    () =>
      mapQuotes(sections, [
        { index: 0, text: 'Patients' },
        { index: 2, text: 'Other' },
      ]),
    /loading/,
  )
  assert.throws(
    () =>
      mapQuotes(sections, [
        { index: 0, text: 'Patients' },
        { index: 1, text: 'Mistaken page' },
      ]),
    /match/,
  )
  assert.deepEqual(mapQuotes(sections, [{ index: 0, text: '\t ' }]), [])
})

test('ligatures and spaces may differ, case folding is for navigation only', () => {
  const data = 'See ﬁnal   analy-\nsis.'
  assert.deepEqual(findSpan(data, 'final'), { from: 4, to: 8 })
  assert.equal(findSpan(data, 'Final'), undefined)
  assert.deepEqual(findSpan(data, 'Final', true), { from: 4, to: 8 })
  assert.equal(findSpan(data, 'final analysis'), undefined)
})

test('unremembered local originals need no IndexedDB and cannot be restored for different pages', async () => {
  const file = new File(['%PDF-example'], 'example.pdf')
  await attachPdf('test-pdf', file, pages)
  assert.equal((await readPdf('test-pdf', pages))?.file, file)
  assert.equal((await readPdf('test-pdf', pages))?.remember, false)
  assert.equal(await readPdf('test-pdf', [pages.join('\n')]), undefined)
})
