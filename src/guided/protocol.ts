import type { Evidence, Section, Trial } from '../types'
import { matchRange } from '../search'
import { readPdf } from '../pdfStorage'
import { withFigureText, withoutFigureText } from '../../packages/tdb-solver/figures.js'

/**
 * Distinct from the default trial document. A page number from an imported SAP
 * must never resolve to a page in the protocol just because both say "p17".
 */
export type Protocol = {
  name: string
  hash: string
  url: string
  pdfSha256?: string
  sections: Section[]
}

type DocumentSource = NonNullable<Trial['sourceDocuments']>[number]
// Temporary import state only. Only the reviewed text goes into the pinned Protocol.
export type ProtocolSource = { doc: Protocol; file?: File; figurePages: number[] }
export type FigureDraft = { text: string; checked: boolean; uncertainties?: string; model?: string }
export type FigureDrafts = Record<number, FigureDraft>
const digestPattern = /^[a-f0-9]{64}$/
const maxPDF = 25 * 1024 * 1024
const localOnly: RequestInit = { mode: 'same-origin', redirect: 'error' }

function registry(url = '') {
  return /^https:\/\/cdn\.clinicaltrials\.gov\/large-docs\/\d{2}\/NCT\d{8}\/[\w.-]+\.pdf$/i.test(
    url,
  )
    ? url
    : ''
}

async function digest(bytes: BufferSource) {
  const result = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(result), (n) => n.toString(16).padStart(2, '0')).join('')
}

export async function indexProtocol(
  name: string,
  pages: string[],
  url = '',
  pdfSha256?: string,
): Promise<Protocol> {
  if (
    !Array.isArray(pages) ||
    pages.length > 800 ||
    !pages.every((p) => typeof p === 'string') ||
    !pages.some((p) => p.trim()) ||
    pages.reduce((n, p) => n + p.length, 0) > 4_000_000
  )
    throw Error('Choose a text-based protocol under 800 pages and 4 million characters.')
  // Include page boundaries and blanks. This binds references to exact extracted
  // text, even when another PDF parser produces different text for the same bytes.
  const hash = await digest(new TextEncoder().encode(JSON.stringify(pages)))
  return {
    name: name.trim() || 'Protocol',
    url: registry(url),
    hash,
    ...(pdfSha256 && digestPattern.test(pdfSha256) ? { pdfSha256 } : {}),
    sections: pages.map((text, i) => ({
      id: 'protocol:' + hash + ':p' + (i + 1),
      title: 'Protocol page ' + (i + 1),
      section: String(i + 1),
      page: String(i + 1),
      text,
    })),
  }
}

export function protocolTrial(t: Trial): Trial {
  const doc = t.workflowProtocol
  return {
    ...t,
    sourceName: doc?.name || 'Protocol required',
    sourceUrl: '', // Never fetch the separate legacy pages for protocol evidence.
    publicPdfUrl: registry(doc?.url),
    localPdfSha256: doc?.pdfSha256,
    sections: doc?.sections ?? [],
  }
}

export function onProtocol(t: Trial, evidence: Evidence[]) {
  return evidence.some((e) => e.sectionId.startsWith('protocol:')) ? protocolTrial(t) : t
}

export function verifiedProtocol(t: Trial, evidence: Evidence[]) {
  const doc = t.workflowProtocol
  if (!doc || !digestPattern.test(doc.hash) || !evidence.length) return false
  return evidence.every((e) => {
    const index = doc.sections.findIndex((s) => s.id === e.sectionId)
    return (
      index >= 0 &&
      e.sectionId === 'protocol:' + doc.hash + ':p' + (index + 1) &&
      doc.sections[index].page === String(index + 1) &&
      !!e.quote.trim() &&
      doc.sections[index].text.includes(e.quote)
    )
  })
}

export function bundledProtocol(t: Trial) {
  return t.sourceDocuments?.find(
    (s) =>
      /^protocol$/i.test(s.name) &&
      digestPattern.test(s.sha256) &&
      Number.isInteger(s.pages) &&
      s.pages > 0 &&
      s.pages <= 800,
  )
}

export function rejectSapOnly(t: Trial, hash?: string) {
  if (
    hash &&
    bundledProtocol(t)?.sha256 !== hash &&
    t.sourceDocuments?.some((s) => /^sap$/i.test(s.name) && s.sha256 === hash)
  ) {
    throw Error('This PDF matches the original SAP. Choose the study protocol.')
  }
}

export function originalPages(doc: Protocol) {
  const pages = doc.sections.map((s) => s.text)
  return doc.pdfSha256 ? withoutFigureText(pages) : pages
}

// A remembered indexed original can outlive the per-protocol tab cache. Require
// the exact PDF bytes as well as a match on the original extracted text layer.
export async function readPinnedPdf(t: Trial, doc: Protocol, key: string) {
  const pages = originalPages(doc)
  if (!doc.pdfSha256) return readPdf(t.id, pages)
  const bundled = bundledProtocol(t)?.sha256 === doc.pdfSha256 || t.localPdfSha256 === doc.pdfSha256
  const current = await readPdf(key, pages, bundled ? doc.pdfSha256 : undefined)
  if (current && (await digest(await current.file.arrayBuffer())) === doc.pdfSha256) return current
  const indexed = await readPdf(t.id, pages)
  if (indexed && (await digest(await indexed.file.arrayBuffer())) === doc.pdfSha256) return indexed
}

export async function reviewedProtocol(doc: Protocol, drafts: FigureDrafts) {
  const checked = Object.entries(drafts).filter(([, draft]) => draft.checked)
  if (!checked.length) return doc
  const notes = checked.map(([key, draft]) => ({ page: Number(key), text: draft.text.trim() }))
  return indexProtocol(
    doc.name,
    withFigureText(
      doc.sections.map((s) => s.text),
      notes,
    ),
    doc.url,
    doc.pdfSha256,
  )
}

const protocolLabel = /protocol|(?:^|[\W_])prot[_-]/i
const sapLabel = /(?:^|[\W_])sap(?:[\W_]|$)|statistical[\s_-]+analysis[\s_-]+plan/i

export function primaryAvailable(t: Trial) {
  const id = t.sourceName + ' ' + (t.publicPdfUrl || t.sourceUrl || '')
  // Exclude known SAP-only sources and never upgrade study notes to protocol.
  return (
    protocolLabel.test(id) ||
    (!t.sourceUrl && !sapLabel.test(id) && !/study notes|study-document/i.test(id))
  )
}

export async function primaryProtocol(t: Trial) {
  if (!primaryAvailable(t)) throw Error('The existing source is not a protocol.')
  rejectSapOnly(t, t.localPdfSha256)
  let pages: string[]
  if (t.sourceUrl) {
    const res = await fetch('/api/pages/' + encodeURIComponent(t.id), localOnly)
    if (!res.ok) throw Error('No indexed protocol pages. Attach a local PDF.')
    pages = (await res.json()).pages
  } else {
    pages = t.sections.map((s) => s.text)
  }
  return indexProtocol(
    t.sourceName.replace(/ *· *Study notes$/i, ''),
    pages,
    t.publicPdfUrl || t.sourceUrl,
    t.localPdfSha256,
  )
}

export async function readProtocolPDF(file: File, expected?: DocumentSource) {
  if (file.size > maxPDF) throw Error('Choose a protocol no larger than 25 MiB.')
  if (!expected && !protocolLabel.test(file.name) && sapLabel.test(file.name))
    throw Error('This file is labeled as a SAP. Choose the study protocol.')
  const hash = await digest(await file.arrayBuffer())
  if (expected && expected.sha256 !== hash) throw Error('Protocol file checksum mismatch.')
  const res = await fetch('/api/extract', {
    ...localOnly,
    method: 'POST',
    headers: { 'Content-Type': 'application/pdf' },
    body: file,
  })
  const data = await res.json()
  if (!res.ok) throw Error(data.detail || 'Could not read the protocol PDF.')
  if (expected && data.pages?.length !== expected.pages)
    throw Error('The protocol page count differs from the selected edition.')
  const doc = await indexProtocol(file.name, data.pages, expected?.url, hash)
  const numbers: unknown[] = Array.isArray(data.figurePages) ? data.figurePages : []
  const valid = numbers.filter(
    (p): p is number =>
      typeof p === 'number' && Number.isInteger(p) && p > 0 && p <= doc.sections.length,
  )
  return { file, doc, figurePages: [...new Set(valid)].sort((a, b) => a - b) }
}

export async function protocolFromPDF(file: File, expected?: DocumentSource) {
  return (await readProtocolPDF(file, expected)).doc
}

export async function readPrimaryProtocol(t: Trial): Promise<ProtocolSource> {
  const doc = await primaryProtocol(t)
  const attachment = await readPdf(
    t.id,
    doc.sections.map((s) => s.text),
    t.localPdfSha256,
  )
  if (!attachment) return { doc, figurePages: [] }
  // Re-extract to detect figures even for PDF imports made before figure support.
  const source = await readProtocolPDF(attachment.file)
  if (source.doc.hash !== doc.hash || (doc.pdfSha256 && source.doc.pdfSha256 !== doc.pdfSha256))
    throw Error('The original PDF differs from the indexed pages. Attach the matching protocol.')
  rejectSapOnly(t, source.doc.pdfSha256)
  return { ...source, doc: { ...doc, pdfSha256: source.doc.pdfSha256 } }
}

export async function readBundledProtocol(t: Trial) {
  const src = bundledProtocol(t)
  if (!src) throw Error('No bundled protocol for this trial.')
  const res = await fetch('/tdb-docs/' + src.sha256 + '.pdf', localOnly)
  if (!res.ok || Number(res.headers.get('Content-Length')) > maxPDF)
    throw Error('Bundled protocol unavailable. Attach the matching local PDF.')
  const file = new File([await res.blob()], t.name + ' Protocol.pdf', { type: 'application/pdf' })
  return readProtocolPDF(file, src)
}

// Synonyms improve retrieval only. No design assumptions or answers are added
// to a passage. The reviewer chooses the specific clauses to retain.
const clues: [RegExp, RegExp[]][] = [
  [
    /multiplicity|hierarch|gatekeep|familywise|alpha|多重|检验顺序/i,
    [
      /family.?wise|multiplicity/i,
      /type i error|alpha|α/i,
      /sequential|hierarch|gatekeep/i,
      /(?:hypothes|reject|test).{0,85}(?:significa|reject|sequential|hypothes)/i,
    ],
  ],
  [
    /censor|progression|pfs|follow.up|删失|失访/i,
    [
      /censor/i,
      /\bpfs\b|progression.free/i,
      /lost to follow|loss to follow/i,
      /(?:anti.?cancer|new).{0,25}therap/i,
      /last.{0,35}assessment/i,
    ],
  ],
  [/sample size|power|样本量/i, [/power/i, /sample size/i, /events?|assum|patients/i]],
  [/interim|futility|期中/i, [/interim/i, /boundary|boundaries|futility|stopping/i]],
]
const stop = new Set(
  (
    'the and are this study trial analysis analyses what when whether where ' +
    'of is if be in as at by it its an or on to should can could would was were ' +
    'how does with for from used use which control according rules main handled analytically ' +
    'across endpoint endpoints hypotheses relevant into identify'
  ).split(' '),
)

function tokens(input: string) {
  const words = input.toLowerCase().match(/[a-z]{2,}|[\u4e00-\u9fff]+/g) || []
  return Array.from(new Set(words.filter((x) => !stop.has(x)))).slice(0, 30)
}

function compact(text: string) {
  return text.replace(/\s+/gu, ' ').trim().toLowerCase()
}

function snippet(text: string, at: number) {
  const floor = Math.max(0, at - 230)
  let start = floor
  // Start with the closest complete paragraph where the extraction kept
  // line breaks. Never normalize the returned text or include ellipses in it.
  for (let i = text.lastIndexOf('\n', at); i >= floor; i = text.lastIndexOf('\n', i - 1)) {
    const line = text.slice(i + 1, i + 101).trimStart()
    start = i + 1
    if (
      /^\d+(?:\.\d+)+\.?\s+[A-Z]/.test(line) ||
      (/^[A-Z]/.test(line) && /[.:!?]\s*$/.test(text.slice(Math.max(0, i - 30), i)))
    )
      break
    if (i === 0) break
  }
  let end = Math.min(text.length, start + 1200)
  if (end < text.length) {
    const prev = text.lastIndexOf('\n', end)
    if (prev > end - 200) end = prev
  }
  // Never cut a surrogate pair at a window boundary.
  if (/[\udc00-\udfff]/.test(text[start])) start++
  if (/[\ud800-\udbff]/.test(text[end - 1])) end--
  return text.slice(start, end).trim()
}

export function protocolCandidates(sections: Section[], input: string): Evidence[] {
  const query = compact(input.slice(0, 1000))
  if (!query) return []
  const patterns = clues.filter(([re]) => re.test(query)).flatMap(([, items]) => items)
  const words = tokens(query)
  const numbers = new Set(query.match(/\b\d+(?:\.\d+)*\b/g))
  const ranked: { score: number; hit: Evidence }[] = []
  for (const section of sections) {
    const text = section.text
    if (!text.trim()) continue
    const literal = compact(text).includes(query) ? matchRange(text, query) : null
    const numbered = /(?:^|\n)\s*\d{1,2}(?:\.\d{1,2}){1,4}\.?\s+[A-Z]/.test(text)
    let best = 0,
      location = 0
    for (let start = 0; start < text.length; start += 480) {
      const window = text
        .slice(start, start + 1000)
        .replace(/\s/g, ' ')
        .toLowerCase()
      let score = 0
      let at = -1
      for (const re of patterns) {
        const i = window.search(re)
        if (i < 0) continue
        score += 5
        if (at === -1 || at > i) at = i
      }
      for (const word of words) {
        const i = window.indexOf(word)
        if (i < 0) continue
        score += word.length > 5 ? 2 : 1
        if (at === -1) at = i
      }
      // Keep a day, threshold or section number distinct from longer values.
      if (numbers.size) {
        const seen = new Set<string>()
        for (const match of window.matchAll(/\b\d+(?:\.\d+)*\b/g)) {
          if (!numbers.has(match[0]) || seen.has(match[0])) continue
          seen.add(match[0])
          score += 4
          if (at === -1) at = match.index
        }
      }
      if (score > best) {
        best = score
        location = start + at
      }
    }
    if (literal) {
      best += 150
      location = literal[0]
    }
    if (!best) continue
    if (numbered) best += 4
    if ((text.match(/\.{4,}/g)?.length || 0) > 3) best *= 0.15
    ranked.push({ score: best, hit: { sectionId: section.id, quote: snippet(text, location) } })
  }
  return ranked
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((r) => r.hit)
}
