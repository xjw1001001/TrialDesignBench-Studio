/** Validate the exact bytes and the actual pages Studio will display before publishing assets. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { ok } from 'node:assert/strict'

type FilePin = { pdfSha256: string; textSha256: string; registryFile: string; nct: string }
type Pins = {
  dataset: string
  revision: string
  documents: Record<string, Record<string, FilePin>>
}
type Row = { doi: string; id: string; nct: string; protocolUrl?: string; sapUrl?: string }
type Catalog = { source: string; revision: string; items: Row[] }
type Source = {
  doi: string
  name: string
  type: 'sap' | 'protocol'
  title: string
  phase: string
  path: string
  sha256: string
  textPath: string
  pages: number
  nct: string
  publicPdfUrl: string
  url: string
  revision?: string
  dataset?: string
  retrievedFrom?: string
}
export const pins: Pins = JSON.parse(
  readFileSync(new URL('./public_sources.lock.json', import.meta.url), 'utf8'),
)
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
export const pageHash = (pages: string[]) => digest(JSON.stringify(pages))

export function verifiedSources(dir: string, catalog: Catalog, docs: Source[], lock = pins) {
  const base = 'https://huggingface.co/datasets/trialdesignbench/source'
  ok(
    lock.dataset === 'trialdesignbench/source' &&
      /^[a-f0-9]{40}$/.test(lock.revision) &&
      catalog.source === base &&
      catalog.revision === lock.revision,
    'Unexpected HF dataset or revision.',
  )
  const expected = Object.values(lock.documents).reduce((n, set) => n + Object.keys(set).length, 0)
  ok(docs.length === expected, 'Incomplete or unexpected source set.')
  const seen = new Set<string>()
  return docs.map((s) => {
    const key = s.doi + ' ' + s.type,
      slug = s.doi.replace('/', '_')
    const pin = lock.documents[s.doi]?.[s.type]
    ok(
      pin && !seen.has(key) && ['sap', 'protocol'].includes(s.type),
      'Unknown or duplicate source ' + key,
    )
    seen.add(key)
    const url = base + '/resolve/' + lock.revision + '/documents/' + slug + '/' + s.type + '.pdf'
    const rows = catalog.items.filter((row) => row.id === slug)
    ok(
      rows.length === 1 &&
        rows[0].doi === s.doi &&
        rows[0].nct === pin.nct &&
        rows[0][s.type === 'sap' ? 'sapUrl' : 'protocolUrl'] === url,
      'HF catalog does not match ' + key,
    )
    // Older snapshots had only the pinned URL. In every case verify the file against the repository lock.
    ok(
      s.url === url &&
        (s.dataset === undefined || s.dataset === lock.dataset) &&
        (s.revision === undefined || s.revision === lock.revision) &&
        (s.retrievedFrom === undefined ||
          s.retrievedFrom === url ||
          s.retrievedFrom === 'snapshot'),
      'Mismatched HF provenance for ' + key,
    )
    ok(
      s.nct === pin.nct &&
        s.publicPdfUrl ===
          'https://cdn.clinicaltrials.gov/large-docs/' +
            pin.nct.slice(-2) +
            '/' +
            pin.nct +
            '/' +
            pin.registryFile,
      'Unexpected registry reference for ' + key,
    )
    const bytes = readFileSync(join(dir, basename(s.path)))
    ok(
      s.sha256 === pin.pdfSha256 &&
        digest(bytes) === pin.pdfSha256 &&
        bytes.subarray(0, 5).toString() === '%PDF-',
      'PDF differs from the HF lock for ' + key,
    )
    const text: string[] = JSON.parse(
      readFileSync(join(dir, basename(s.textPath)), 'utf8').replace(/^\uFEFF/, ''),
    )
    ok(
      Array.isArray(text) &&
        text.length === s.pages &&
        text.every((p) => typeof p === 'string') &&
        text.some((p) => p.trim()) &&
        pageHash(text) === pin.textSha256,
      'Page text differs from the HF lock for ' + key,
    )
    return { ...s, bytes, text }
  })
}
