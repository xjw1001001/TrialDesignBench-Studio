import type { Review, Version } from './types'

export const studiesPath = 'workflow?mode=paper'
export const studyTabs = ['Question set', 'Test results', 'Finalize']
export function studyTab(params: URLSearchParams) {
  if (params.has('item') || params.get('tab') === 'results') return 1
  return params.get('tab') === 'finalize' ? 2 : 0
}
export function studyTabUrl(trial: string, edition: string, index: number) {
  return paperUrl(trial, edition) + (index === 1 ? '&tab=results' : index === 2 ? '&tab=finalize' : '')
}
export function paperUrl(trial: string, edition = '') {
  const params = new URLSearchParams({ mode: 'paper', trial })
  if (edition) params.set('edition', edition)
  return 'workflow?' + params
}

export const latestPaperUrl = (trial: string) => paperUrl(trial) + '&latest=1'

// A single-question review or an empty draft should not displace a full paper.
// Only the current edition of each paper is eligible, even after questions are removed.
export function latestEdition(versions: Version[]) {
  const current = new Map<string, Version>()
  for (const version of versions) {
    const previous = current.get(version.paper)
    if (!previous || version.number > previous.number) current.set(version.paper, version)
  }
  let paper: Version | undefined
  let single: Version | undefined
  let empty: Version | undefined
  for (const v of current.values()) {
    if (v.count > 1) {
      if (!paper || v.created > paper.created) paper = v
    } else if (v.count === 1) {
      if (!single || v.created > single.created) single = v
    } else if (!empty || v.created > empty.created) empty = v
  }
  return paper ?? single ?? empty
}

export function recentStudyIds(available: string[], visited: string[], activity: string[], current?: string) {
  const allowed = new Set(available)
  const ordered = [current, ...visited, ...activity, ...available]
  return [...new Set(ordered.filter((id): id is string => !!id && allowed.has(id)))].slice(0, 5)
}

export const needsDecision = (r: Review) =>
  !!r.grade && !r.decision && (!!r.finding || Object.values(r.marks || {}).some((m) => m.verdict !== 'pass'))
