import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type { Trial } from '../src/types'
import {
  bundledProtocol, indexProtocol, onProtocol, primaryAvailable, primaryProtocol, protocolCandidates,
  protocolFromPDF, protocolTrial, readBundledProtocol, verifiedProtocol,
} from '../src/guided/protocol'

const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const url = 'https://cdn.clinicaltrials.gov/large-docs/11/NCT00000011/Prot_000.pdf'
const bytes = '%PDF-fixture'
const trial: Trial = {
  id: 'trial', name: 'Fixture', title: '', indication: '', phase: '', doi: '', sourceUrl: '',
  sourceName: 'Fixture SAP.pdf',
  sections: [{ id: 'p1', page: '1', text: 'SAP on page 1', title: 'SAP', section: '1' }],
  sourceDocuments: [
    { name: 'SAP', url: '', pages: 1, sha256: '0'.repeat(64) },
    { name: 'Protocol', url, pages: 3, sha256: hash(bytes) },
  ],
}
const pages = ['End point 𝛼', '', '  Test A\nbefore B.  ']

test('Protocol and SAP retain separate identities and page numbers, even with blank pages', async () => {
  assert.equal(primaryAvailable(trial), false)
  await assert.rejects(primaryProtocol(trial), /not a protocol/)
  assert.deepEqual(protocolTrial(trial).sections, [])
  const doc = await indexProtocol('Protocol v2', pages, url)
  const pinned = {...trial, workflowProtocol: doc}
  assert.equal(doc.hash, hash(JSON.stringify(pages)))
  assert.notEqual((await indexProtocol('Protocol v1', pages.filter(Boolean))).hash, doc.hash)
  assert.equal(doc.sections[2].id, 'protocol:' + doc.hash + ':p3')
  const hit = {sectionId: doc.sections[2].id, quote: 'Test A\nbefore B.'}
  const legacy = {sectionId: 'p1', quote: 'SAP'}
  assert.equal(onProtocol(pinned, [legacy]), pinned)
  assert.deepEqual(onProtocol(pinned, [hit]).sections, doc.sections)
  assert.deepEqual(protocolTrial(protocolTrial(pinned)), protocolTrial(pinned))
  assert.equal(pinned.sections, trial.sections)
  assert.equal(verifiedProtocol(pinned, [hit]), true)
  for (const item of [
    [], [legacy], [legacy, hit], [{...hit, quote: '  '}],
    [{...hit, quote: 'Test A before B.'}], [{...hit, sectionId: doc.sections[1].id}],
  ]) assert.equal(verifiedProtocol(pinned, item), false)
  assert.equal(verifiedProtocol(trial, [hit]), false)
  const other = await indexProtocol('Protocol v3', [...pages, 'Changes'])
  assert.equal(verifiedProtocol({...trial, workflowProtocol: other}, [hit]), false)
})

test('Protocol extraction is local and checks the expected digest before posting any bytes', async t => {
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (path:string, init:RequestInit) => {
    requests.push(path)
    assert.equal(init.mode, 'same-origin')
    assert.equal(init.redirect, 'error')
    if (path === '/api/extract') {
      assert.equal(init.method, 'POST')
      assert.equal(await (init.body as File).text(), bytes)
      return Response.json({pages})
    }
    return new Response(bytes)
  })
  const expected = bundledProtocol(trial)!
  const wrong = new File(['%PDF-wrong'], 'unverified.pdf')
  await assert.rejects(protocolFromPDF(wrong, expected), /checksum mismatch/)
  await assert.rejects(protocolFromPDF(new File([bytes], 'Trial_SAP_001.pdf')), /SAP/)
  assert.equal(requests.length, 0)
  const {doc} = await readBundledProtocol(trial)
  assert.deepEqual(requests, ['/tdb-docs/' + hash(bytes) + '.pdf', '/api/extract'])
  assert.equal(doc.pdfSha256, hash(bytes))
  assert.equal(doc.url, url)
  assert.deepEqual(doc.sections.map(s=>s.text), pages)
  const file = new File([bytes], 'Local version.pdf')
  await assert.rejects(protocolFromPDF(file, {...expected, pages: 6}), /page count/)
  const manual = await protocolFromPDF(file)
  assert.equal(manual.name, file.name)
  assert.equal(manual.hash, doc.hash)
  assert.equal(manual.url, '')
  const fake = {...trial, sourceDocuments: [{...expected,sha256:'../wrong'}]}
  assert.equal(bundledProtocol(fake), undefined)
  await assert.rejects(readBundledProtocol(fake), /No bundled/)
  assert.equal((await indexProtocol('Private', pages, 'javascript:void(0)')).url, '')
})

test('An explicitly identified primary protocol can use local pages or stored full text', async t => {
  const primary = {...trial, sourceDocuments:undefined, sourceName:'Protocol.pdf',
    sections:[{...trial.sections[0],text:pages[0]}]}
  assert.equal((await primaryProtocol(primary)).sections[0].text, pages[0])
  const notes = {...primary, sourceName:'Trial · Study notes', sourceUrl:'https://example.invalid/'}
  assert.equal(primaryAvailable(notes), false)
  t.mock.method(globalThis, 'fetch', async (path:string) => {
    assert.equal(path, '/api/pages/trial')
    return Response.json({pages})
  })
  const full = await primaryProtocol({...notes, sourceName:'Protocol · Study notes'})
  assert.deepEqual(full.sections.map(s=>s.text),pages)
  await assert.rejects(indexProtocol('Blank', ['  ', '']), /text-based/)
  await assert.rejects(indexProtocol('Too long', Array(801).fill('text')), /800 pages/)
})

test('Local search ranks hierarchy and PFS rules and returns bounded verbatim passages', async () => {
  const doc = await indexProtocol('Local', [
    'Multiplicity .......... PFS .......... 21 .......... 22 ..........',
    '9.3.5 Testing\nThe hypotheses are tested sequentially to control family-wise type I error.',
    '',
    '9.3.6 Efficacy\nPFS is censored at the last assessment before new anti-cancer therapy.',
    '😀'.repeat(700) + '\n5.1 Discontinuation\nStop at the first visit.\n' + '😀'.repeat(1200),
    ...Array(9).fill('Other PFS references.'),
  ])
  const search = (q:string)=>protocolCandidates(doc.sections,q)
  const mult = search('Multiplicity control What testing hierarchy is used for the primary endpoints?')
  assert.equal(mult[0].sectionId, doc.sections[1].id)
  const pfs = search('Hypotheses/Endpoints What are the PFS censoring rules for new therapy?')
  assert.equal(pfs[0].sectionId, doc.sections[3].id)
  assert.equal(pfs.length, 6)
  const query = search('Discontinuation stop')
  assert.match(query[0].quote, /Discontinuation\nStop/)
  const all = [...pfs, ...mult, ...query]
  assert.ok(all.every(h=>h.quote.length <= 1200 && !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(h.quote)))
  assert.ok(verifiedProtocol({...trial,workflowProtocol:doc}, all))
  assert.deepEqual(search('unrelated'), [])
  assert.deepEqual(search('How is unrelated handled?'), [])
  assert.deepEqual(search(''), [])
})

test('A boundary question ranks the exact day before a different visit rule', async () => {
  const doc = await indexProtocol('Visits', [
    'Among eligible observations choose the one nearest day 28.',
    'Accept observations from study days 26 through 30, including both endpoints.',
    'An observation on day 130 is eligible.',
  ])
  const hits = protocolCandidates(doc.sections, 'Visit timing Is an observation on day 30 eligible?')
  assert.equal(hits[0].sectionId, doc.sections[1].id)
})
