// Build only from pinned public inputs. Never read the Studio workspace when building Pages.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pageHash, pins as sourcePins, verifiedSources } from './source_pins.ts'
import { parseArgs } from 'node:util'
import { deepStrictEqual, ok } from 'node:assert/strict'
import { normalizeTrialId } from '../src/domain.ts'
import { mergeProgress, publicProjectId } from '../src/progressMerge.ts'
import type { Project, Trial, Snapshot, Studio } from '../src/types.ts'

const revision = '084391c1765dfb93534a951f31ceba70b5c8279f'
const sourceRevision = sourcePins.revision
// SHA-256 of LF-normalized public submissions, matched to Git blobs at the revision above.
const pins = {
  '10_1056_nejmoa2505669.json': '69c1b9e9cdf3bb6ebf55b218e2f2db07396aee18d5075fdf3e32a5df4e692fb8',
  '10.1056_nejmoa2511478.json': '39e60a2ad00316ffebd53cdd0c98b787a1fbf70612eca0e35b4d1613b5263cc3',
  '10.1200_jco-24-01818.json': '1700fedce937945c3bbfe2c954785e4bf64c6ad2378ebcdb22b7a91eb03c7098',
}
const { values: opts } = parseArgs({
  options: {
    upstream: { type: 'string' },
    sources: { type: 'string' },
    apply: { type: 'boolean' },
    pages: { type: 'boolean' },
    check: { type: 'boolean' },
    port: { type: 'string', default: '8765' },
  },
})
if (!opts.upstream || !opts.sources)
  throw Error(
    'Supply --upstream <TrialDesignBench> --sources <folder with catalog.json and curated/manifest.json>.',
  )
const read = (file: string) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
const hash = (raw: Buffer | string) => createHash('sha256').update(raw).digest('hex')
const catalog = read(join(opts.sources, 'catalog.json'))
ok(
  catalog.revision === sourceRevision && catalog.items.length === 1642,
  'Source catalog differs from the pinned release.',
)
const sourceDir = join(opts.sources, 'curated')
const docs = verifiedSources(sourceDir, catalog, read(join(sourceDir, 'manifest.json')))
const trials: Trial[] = []
const records: unknown[] = []
const studies = []
for (const [filename, expected] of Object.entries(pins)) {
  const raw = readFileSync(join(opts.upstream, 'data/json', filename), 'utf8').replaceAll(
    '\r\n',
    '\n',
  )
  ok(hash(raw) === expected, 'Unexpected public input: ' + filename)
  const record = JSON.parse(raw)
  const slug = normalizeTrialId(record.trial_id)
  const row = catalog.items.find((i: { id: string }) => i.id === slug)
  const sources = docs.filter((s) => normalizeTrialId(s.doi) === slug)
  const sap = sources.find((s) => s.type === 'sap')
  const protocol = sources.find((s) => s.type === 'protocol')
  ok(row && sap, 'Missing submission source')
  const pages = sap.text
  const sourceDocuments = sources.map((s) => ({
    name: s.type === 'sap' ? 'SAP' : 'Protocol',
    url: s.publicPdfUrl,
    hfUrl: s.url,
    revision: sourceRevision,
    sha256: s.sha256,
    pages: s.pages,
  }))
  const id = sap.name.toLowerCase()
  const meta = { name: sap.name, doi: sap.doi, title: sap.title, phase: sap.phase }
  trials.push({
    ...meta,
    id: 'tdb-' + id,
    sourceName: sap.name + ' SAP.pdf',
    indication: row.indication,
    sourceUrl: '',
    publicPdfUrl: sap.publicPdfUrl,
    localPdfSha256: sap.sha256,
    sourceDocuments,
    sections: pages.map((text, i) => ({
      id: 'p' + (i + 1),
      section: String(i + 1),
      page: String(i + 1),
      title: 'Page ' + (i + 1),
      text,
    })),
  })
  records.push(record)
  studies.push({
    ...meta,
    id,
    nct: sap.nct,
    source:
      'https://github.com/BBSW-org/TrialDesignBench/blob/' + revision + '/data/json/' + filename,
    sap: sap.publicPdfUrl,
    protocol: protocol?.publicPdfUrl,
    submittedAt: record.submittedAt,
    prompts: record.comparison.prompts,
  })
}
const project: Project = {
  id: publicProjectId,
  name: 'TrialDesignBench · Public',
  trialIds: trials.map((t) => t.id),
  description:
    'Published intake questions and rubrics. Confirm each draft rule and its source before local review.',
  publicCatalog: { count: catalog.items.length, revision: sourceRevision, upstream: revision },
}
const empty: Studio = { projects: [project], trials, decisions: [], reviews: [] }
const imported = await mergeProgress(empty, project.id, records)
const questions = imported.drafts.flatMap((d) => d.questions)
const criteria = questions.flatMap((q) => q.criteria)
deepStrictEqual(
  [
    imported.added,
    questions.length,
    criteria.length,
    criteria.filter((c) => c.scoring === 'Deduct').length,
  ],
  [3, 18, 127, 2],
)
if (opts.check) {
  ok(!opts.pages && !opts.apply, 'Use --check by itself.')
  console.log(
    'Verified ' +
      docs.length +
      ' PDFs and their page text at ' +
      sourceRevision +
      '. No files changed.',
  )
  process.exit(0)
}
mkdirSync('public/tdb-docs', { recursive: true })
for (const s of docs) writeFileSync('public/tdb-docs/' + s.sha256 + '.pdf', s.bytes)
writeFileSync('public/tdb-catalog.json', JSON.stringify(catalog))
if (opts.pages) {
  mkdirSync('docs', { recursive: true })
  writeFileSync(
    'docs/submissions.json',
    JSON.stringify({ revision, sourceRevision, studies }, null, 2) + '\n',
  )
  writeFileSync(
    'docs/LICENSE.txt',
    readFileSync(join(opts.upstream, 'LICENSE'), 'utf8').replaceAll('\r\n', '\n'),
  )
}
console.log(
  'Prepared 3 submissions, 18 questions, 127 criteria and ' +
    catalog.items.length +
    ' catalog records.',
)
if (opts.apply) {
  ok(/^\d{1,5}$/.test(opts.port!))
  const endpoint = 'http://127.0.0.1:' + opts.port + '/api/state'
  const get = async (): Promise<Snapshot> => {
    const res = await fetch(endpoint, { redirect: 'error' })
    ok(res.ok)
    return (await res.json()) as Snapshot
  }
  const snap = await get()
  const data = snap.data
  ok(!data.practice, 'Cannot install into a practice workspace.')
  const exists = data.projects.find((p) => p.id === project.id)
  if (exists) {
    ok(
      exists.publicCatalog?.upstream === revision &&
        exists.publicCatalog.revision === sourceRevision,
      'Another release already exists. No data changed.',
    )
    for (const trial of trials) {
      const installed = data.trials.find((t) => t.id === trial.id)
      ok(
        installed &&
          installed.doi === trial.doi &&
          installed.localPdfSha256 === trial.localPdfSha256 &&
          pageHash(installed.sections.map((s) => s.text)) ===
            pageHash(trial.sections.map((s) => s.text)),
        'Installed SAP differs from the pinned release for ' + trial.name,
      )
      for (const source of trial.sourceDocuments || []) {
        ok(
          installed.sourceDocuments?.some(
            (s) => s.name === source.name && s.sha256 === source.sha256 && s.pages === source.pages,
          ),
          'Installed source differs from the HF release for ' + trial.name,
        )
      }
      if (installed.workflowProtocol) {
        const pin = sourcePins.documents[trial.doi].protocol
        ok(
          pin &&
            installed.workflowProtocol.pdfSha256 === pin.pdfSha256 &&
            pageHash(installed.workflowProtocol.sections.map((s) => s.text)) === pin.textSha256,
          'Installed protocol differs from the pinned release for ' + trial.name,
        )
      }
    }
    const check = await mergeProgress(data, project.id, records)
    ok(check.next === data, 'Existing release does not match. No data changed.')
    console.log('Already installed. Preserved all workspace edits.')
  } else {
    ok(!data.trials.some((t) => project.trialIds.includes(t.id)), 'Trial ID already exists.')
    const result = await mergeProgress(
      { ...data, projects: [...data.projects, project], trials: [...data.trials, ...trials] },
      project.id,
      records,
    )
    mkdirSync('.local', { recursive: true })
    const backup = '.local/before-public-' + snap.version + '-' + Date.now() + '.json'
    writeFileSync(backup, JSON.stringify(snap), { flag: 'wx', mode: 0o600 })
    const response = await fetch(endpoint, {
      method: 'PUT',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: snap.version, data: result.next }),
    })
    if (!response.ok) throw Error('Studio rejected the import: HTTP ' + response.status)
    const after = await get()
    ok(after.version === snap.version + 1)
    ok(JSON.stringify(after.data.projects.slice(0, -1)) === JSON.stringify(data.projects))
    for (const key of ['decisions', 'trials', 'reviews'] as const)
      deepStrictEqual(after.data[key].slice(0, data[key].length), data[key])
    for (const [key, value] of Object.entries(data))
      if (!['projects', 'decisions', 'trials'].includes(key))
        deepStrictEqual(after.data[key as keyof Studio], value)
    ok(after.data.decisions.filter((d) => d.projectId === project.id).length === 18)
    console.log(
      'Installed into an independent project. Previous items and activity verified. Local backup ' +
        backup,
    )
  }
}
