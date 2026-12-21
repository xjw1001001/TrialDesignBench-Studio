import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { Report } from '../src/calibration'
import { readSourceLink, sourceHref } from '../src/sourceLink'

const report = {
  id: 'card 1',
  projectId: 'project',
  trialId: 'trial',
  links: [
    {
      questionId: 'q/2',
      evidence: [
        { sectionId: 'page-9', quote: 'First excerpt.' },
        { sectionId: 'page-9', quote: 'A second synthetic excerpt.' },
      ],
    },
  ],
} as Report
const q = report.links[0]
const link = sourceHref(report, q, 1)
const read = (hash: string) => readSourceLink(hash, 'trial', 'project', [report])

test('source links locate the saved excerpt without putting its text in the URL', () => {
  assert.equal(link, '#trial/trial/source/page-9/card%201/q%2F2/1')
  assert.deepEqual(read(link), { focus: q.evidence[1], reportId: report.id })
  assert.deepEqual(read('#trial/trial/source/section%20A%2FB'), {
    focus: { sectionId: 'section A/B', quote: '' },
  })
})

test('unknown links and invalid encodings leave ordinary reader navigation intact', () => {
  for (const hash of ['#trial/trial', '#trial/other/source/page-9', '#trial/trial/source/%XX']) {
    assert.equal(read(hash), undefined)
  }
})

test('stale, mismatched or cross-project references never reveal a different excerpt', () => {
  const missing = { focus: { sectionId: 'page-9', quote: '' }, missingQuote: true }
  assert.deepEqual(readSourceLink(link, 'trial', 'elsewhere', [report]), missing)
  assert.deepEqual(read(link.replace('card%201', 'other')), missing)
  assert.deepEqual(read(link + '8'), missing)
  assert.deepEqual(read(link.replace('page-9', 'page-7')), {
    focus: { sectionId: 'page-7', quote: '' },
    missingQuote: true,
  })
})
