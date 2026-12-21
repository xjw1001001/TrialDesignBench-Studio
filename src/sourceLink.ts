import type { Mapping, Report } from './calibration'
import type { Evidence } from './types'

// Only saved IDs go in a link. Quote text stays in the local workspace.
export function sourceHref(r: Report, q: Mapping[number], index: number) {
  const parts = [q.evidence[index].sectionId, r.id, q.questionId, String(index)]
  return '#trial/' + r.trialId + '/source/' + parts.map(encodeURIComponent).join('/')
}

type SourceLink = { focus: Evidence; reportId?: string; missingQuote?: boolean }

export function readSourceLink(
  hash: string,
  trialId: string,
  projectId: string,
  reports: Report[] = [],
): SourceLink | undefined {
  const [route, id, view, ...parts] = hash.split('/')
  if (route !== '#trial' || id !== trialId || view !== 'source' || !parts[0]) return
  let decoded: string[]
  try {
    decoded = parts.map(decodeURIComponent)
  } catch {
    return
  }
  const [sectionId, reportId, questionId, index] = decoded
  const focus = { sectionId, quote: '' }
  if (decoded.length === 1) return { focus }
  const report = reports.find(
    (r) => r.id === reportId && r.trialId === trialId && r.projectId === projectId,
  )
  const question = report?.links.find((q) => q.questionId === questionId)
  const excerpt = question?.evidence[Number(index)]
  if (decoded.length !== 4 || !/^\d+$/.test(index) || excerpt?.sectionId !== sectionId)
    return { focus, missingQuote: true }
  return { focus: excerpt, reportId }
}
