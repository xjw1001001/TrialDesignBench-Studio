import type { Trial } from './types'

export type TrialInfo = Pick<Trial, 'name' | 'phase' | 'title' | 'doi'>
export type PublicDocument = { name: string; label: string; date: string; url: string }
export type RegistryMatch = {
  info: TrialInfo
  nct: string
  documents: PublicDocument[]
  publications: { doi: string; citation: string }[]
}

const nctPattern = /^NCT\d{8}$/i
const doiPattern = /^10\.\d{4,9}\/[-._;()/:a-z0-9]+$/i

export function publicID(input: string) {
  const value = input.trim()
  const study = value.match(
    /^(?:https?:\/\/)?(?:www\.)?clinicaltrials\.gov\/(?:study|ct2\/show)\/(NCT\d{8})\/?(?:[?#].*)?$/i,
  )
  if (study || nctPattern.test(value)) return (study?.[1] ?? value).toUpperCase()
  const doi = value.replace(/^(?:(?:https?:\/\/)?(?:dx\.)?doi\.org\/|doi:\s*)/i, '')
  return doi.length <= 250 && doiPattern.test(doi) ? doi : ''
}

function registryDocument(nct: string, name: string, label: string, date: string): PublicDocument {
  return {
    name,
    label,
    date,
    url: 'https://cdn.clinicaltrials.gov/large-docs/' + nct.slice(-2) + '/' + nct + '/' + name,
  }
}

// Curated, offline example. A publication can also be cited by unrelated studies.
const dapaID = 'NCT03036124'
export const dapaHF: RegistryMatch = {
  info: {
    name: 'DAPA-HF',
    phase: 'Phase III',
    title: 'Dapagliflozin And Prevention of Adverse Outcomes in Heart Failure',
    doi: '10.1056/NEJMoa1911303',
  },
  nct: dapaID,
  documents: [
    registryDocument(dapaID, 'SAP_001.pdf', 'SAP v3.0', '2019-07-23'),
    registryDocument(dapaID, 'Prot_000.pdf', 'Protocol', '2017-10-26'),
  ],
  publications: [],
}

export function fillInfo(current: TrialInfo, incoming: TrialInfo): TrialInfo {
  return {
    name: current.name.trim() ? current.name : incoming.name,
    phase: current.phase || incoming.phase,
    title: current.title.trim() ? current.title : incoming.title,
    doi: current.doi.trim() ? current.doi : incoming.doi,
  }
}

type Study = {
  protocolSection?: {
    identificationModule?: { nctId?: string; acronym?: string; briefTitle?: string }
    designModule?: { phases?: string[] }
    referencesModule?: { references?: { type: string; citation: string }[] }
  }
  documentSection?: {
    largeDocumentModule?: {
      largeDocs?: { filename: string; date?: string; hasProtocol?: boolean; hasSap?: boolean }[]
    }
  }
}
const phases: Record<string, string> = {
  PHASE1: 'Phase I',
  PHASE2: 'Phase II',
  PHASE3: 'Phase III',
  PHASE4: 'Phase IV',
}

export function registryMatches(studies: Study[], query: string) {
  const byId = nctPattern.test(query)
  const matches: RegistryMatch[] = []
  for (const study of studies) {
    const p = study.protocolSection
    const id = p?.identificationModule
    const nct = id?.nctId
    if (!nct || !nctPattern.test(nct) || (byId && nct !== query)) continue
    const publications: RegistryMatch['publications'] = []
    for (const ref of p?.referencesModule?.references || []) {
      if (!['RESULT', 'DERIVED'].includes(ref.type)) continue
      const doi = ref.citation
        ?.match(/\bdoi:\s*(10\.\d{4,9}\/[-._;()/:a-z0-9]+)/i)?.[1]
        .replace(/\.+$/, '')
      if (doi && !publications.some((pub) => pub.doi.toLowerCase() === doi.toLowerCase()))
        publications.push({ doi, citation: ref.citation })
    }
    const paper = publications.find((pub) => pub.doi.toLowerCase() === query.toLowerCase())
    if (!byId && !paper) continue
    const documents: PublicDocument[] = []
    for (const doc of study.documentSection?.largeDocumentModule?.largeDocs || []) {
      if (!/^[a-z0-9_-]+\.pdf$/i.test(doc.filename) || (!doc.hasProtocol && !doc.hasSap)) continue
      const label = doc.hasSap ? (doc.hasProtocol ? 'Protocol + SAP' : 'SAP') : 'Protocol'
      documents.push(registryDocument(nct, doc.filename, label, doc.date || ''))
    }
    const phaseList = p?.designModule?.phases || []
    matches.push({
      nct,
      info: {
        name: id.acronym || nct,
        title: id.briefTitle || '',
        phase:
          phaseList.length === 1
            ? phases[phaseList[0]] || 'Other'
            : phaseList.length
              ? 'Other'
              : '',
        doi: paper?.doi || '',
      },
      documents,
      publications,
    })
  }
  return matches
}

const publicRequest = {
  credentials: 'omit',
  referrerPolicy: 'no-referrer',
  redirect: 'error',
} as const

export async function lookupTrial(input: string) {
  const query = publicID(input)
  if (!query) throw Error('Enter an NCT number, a ClinicalTrials.gov study URL or an article DOI.')
  if (query === dapaID || query.toLowerCase() === dapaHF.info.doi.toLowerCase())
    return { matches: [dapaHF], truncated: false }
  const byId = nctPattern.test(query)
  const url = new URL('https://clinicaltrials.gov/api/v2/studies' + (byId ? '/' + query : ''))
  if (!byId) {
    url.searchParams.set('query.term', 'AREA[ReferenceCitation]"' + query + '"')
    url.searchParams.set('pageSize', '50')
  }
  url.searchParams.set(
    'fields',
    'NCTId,BriefTitle,Acronym,Phase,ReferenceCitation,ReferenceType,LargeDocFilename,LargeDocDate,LargeDocHasSAP,LargeDocHasProtocol',
  )
  const r = await fetch(url, { ...publicRequest, signal: AbortSignal.timeout(12000) })
  if (r.status === 404) return { matches: [], truncated: false }
  if (!r.ok) throw Error('ClinicalTrials.gov is unavailable. Enter trial details manually.')
  const result = await r.json()
  return {
    matches: registryMatches(byId ? [result] : result.studies || [], query),
    truncated: Boolean(result.nextPageToken),
  }
}

export async function downloadPublicPdf(doc: PublicDocument) {
  const r = await fetch(doc.url, { ...publicRequest, signal: AbortSignal.timeout(30000) })
  if (!r.ok) throw Error('Could not download the PDF. Open the source and upload a saved copy.')
  if (Number(r.headers.get('Content-Length')) > 25 * 1024 * 1024)
    throw Error('This document exceeds 25 MB. Paste a relevant section instead.')
  return new File([await r.blob()], doc.name, { type: 'application/pdf' })
}
