import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { pageHash, verifiedSources } from '../scripts/source_pins'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const doi = '10.1000/fictional'
const slug = doi.replace('/', '_')
const nct = 'NCT00000001'
const dataset = 'trialdesignbench/source'
const revision = 'a'.repeat(40)
const source = 'https://huggingface.co/datasets/' + dataset
const prefix = source + '/resolve/' + revision + '/documents/' + slug + '/'
const registry = 'https://cdn.clinicaltrials.gov/large-docs/01/' + nct + '/'
const pdf = (kind: string) => '%PDF-1.7 fictional ' + kind
const pages = (kind: string) => ['', 'Fictional ' + kind + ' · α\nmeasured on day 30.']

function sample(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'tdb-source-pins-'))
  t.after(() => {
    for (const name of readdirSync(dir)) unlinkSync(join(dir, name))
    rmdirSync(dir)
  })
  const item = {
    id: slug,
    doi,
    nct,
    protocolUrl: prefix + 'protocol.pdf',
    sapUrl: prefix + 'sap.pdf',
  }
  const catalog = { source, revision, items: [item] }
  const docs: Parameters<typeof verifiedSources>[2] = []
  const lock: NonNullable<Parameters<typeof verifiedSources>[3]> = {
    dataset,
    revision,
    documents: { [doi]: {} },
  }
  for (const type of ['protocol', 'sap'] as const) {
    const path = type + '.pdf'
    const textPath = type + '.pages.json'
    const registryFile = type === 'protocol' ? 'Prot_000.pdf' : 'SAP_001.pdf'
    const pdfSha256 = hash(pdf(type))
    const textSha256 = hash(JSON.stringify(pages(type)))
    lock.documents[doi][type] = { nct, registryFile, pdfSha256, textSha256 }
    writeFileSync(join(dir, path), pdf(type))
    writeFileSync(join(dir, textPath), '\uFEFF' + JSON.stringify(pages(type), null, 2))
    docs.push({
      doi,
      type,
      name: 'Synthetic',
      title: 'Trial',
      phase: 'Test',
      dataset,
      revision,
      pages: 2,
      nct,
      sha256: pdfSha256,
      publicPdfUrl: registry + registryFile,
      url: prefix + path,
      path,
      textPath,
      retrievedFrom: prefix + path,
    })
  }
  const check = () => verifiedSources(dir, catalog, docs, lock)
  return { catalog, docs, lock, dir, check }
}

test('returns verified bytes and exact parsed pages for live, cached and legacy manifests', (t) => {
  const { check, docs, lock } = sample(t)
  const results = check()
  for (const row of results) {
    assert.equal(row.bytes.toString(), pdf(row.type))
    assert.deepEqual(row.text, pages(row.type))
    assert.equal(pageHash(row.text), lock.documents[doi][row.type].textSha256)
  }
  docs[0].retrievedFrom = 'snapshot'
  delete docs[1].retrievedFrom
  delete docs[1].revision
  delete docs[1].dataset
  assert.equal(check().length, 2)
})

test('rejects other datasets, mixed commits and moving version selectors', (t) => {
  const { catalog, docs, lock, check } = sample(t)
  for (const change of [
    { dataset: 'someone/else' },
    { revision: 'b'.repeat(40) },
    { url: prefix.replace(revision, 'main') + 'protocol.pdf' },
    { retrievedFrom: docs[0].publicPdfUrl },
  ]) {
    const before = docs[0]
    docs[0] = { ...before, ...change }
    assert.throws(check, /provenance/)
    docs[0] = before
  }
  catalog.revision = 'b'.repeat(40)
  assert.throws(check, /dataset or revision/)
  lock.revision = catalog.revision = 'main'
  assert.throws(check, /dataset or revision/)
  lock.revision = catalog.revision = revision
  catalog.source = 'https://example.invalid'
  assert.throws(check, /dataset or revision/)
})

test('requires all and only the locked documents with matching DOI, NCT and HF path', (t) => {
  const { catalog, docs, check } = sample(t)
  const sap = docs.pop()!
  assert.throws(check, /source set/)
  docs.push(docs[0])
  assert.throws(check, /duplicate source/)
  docs[1] = sap
  const row = catalog.items[0]
  for (const change of [
    { doi: '10.1000/other' },
    { nct: 'NCT00000009' },
    { sapUrl: row.protocolUrl },
  ]) {
    catalog.items[0] = { ...row, ...change }
    assert.throws(check, /catalog/)
  }
  catalog.items = [row, row]
  assert.throws(check, /catalog/)
  catalog.items = [row]
  docs[1].publicPdfUrl = docs[0].publicPdfUrl
  assert.throws(check, /registry/)
})

test('rejects changed PDFs even when the local manifest was also modified', (t) => {
  const { dir, docs, check } = sample(t)
  const raw = pdf('changed')
  writeFileSync(join(dir, docs[1].path), raw)
  assert.throws(check, /PDF differs/)
  docs[1].sha256 = hash(raw)
  assert.throws(check, /PDF differs/)
})

test('detects changed page boundaries, text, document swaps and declared page counts', (t) => {
  const { dir, docs, check } = sample(t)
  for (const value of [pages('sap'), pages('protocol').reverse(), ['', 'edited'], ['', null]]) {
    writeFileSync(join(dir, docs[0].textPath), JSON.stringify(value))
    assert.throws(check, /Page text differs/)
  }
  writeFileSync(join(dir, docs[0].textPath), JSON.stringify(pages('protocol')))
  docs[0].pages = 1
  assert.throws(check, /Page text differs/)
})
