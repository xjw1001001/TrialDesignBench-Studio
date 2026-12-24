import { needsDecision, paperUrl } from './navigation'
import type { Paper, Version } from './types'

type Finding = { href: string; trial: string; version: number; id: string; prompt: string; created: string }
export type ReviewQueue = { findings: Finding[]; failed: string[] }

async function read<T>(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, mode: 'same-origin', redirect: 'error' })
  if (!response.ok) throw Error('Paper unavailable')
  return (await response.json()) as T
}

// Discard older versions before filtering empty papers. A removed item must not reappear.
export async function reviewQueue(
  project: string,
  studies: string[],
  signal: AbortSignal,
): Promise<ReviewQueue> {
  const findings: Finding[] = []
  const failures = new Set<string>()
  const pending = [...studies]
  async function worker() {
    while (pending.length && !signal.aborted) {
      const trial = pending.shift()!
      const latest = new Map<string, Version>()
      try {
        const versions = await read<Version[]>(
          '/api/papers?' + new URLSearchParams({ project, trial }),
          signal,
        )
        for (const version of versions) {
          if ((latest.get(version.paper)?.number ?? 0) < version.number) latest.set(version.paper, version)
        }
      } catch {
        failures.add(trial)
        continue
      }
      for (const { id: edition, count } of latest.values()) {
        if (signal.aborted) return
        if (!count) continue
        try {
          const {
            edition: v,
            frozen,
            reviews,
          } = await read<Paper>('/api/papers/' + encodeURIComponent(edition), signal)
          if (v.project !== project || v.trial !== trial || v.id !== edition) throw Error('Wrong edition')
          if (frozen) continue
          for (const { id, prompt } of v.items) {
            if (!needsDecision(reviews[id])) continue
            const href = '#' + paperUrl(trial, edition) + '&' + new URLSearchParams({ item: id })
            findings.push({ href, trial, version: v.number, id, prompt, created: v.created })
          }
        } catch {
          failures.add(trial)
        }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker))
  findings.sort((a, b) => b.created.localeCompare(a.created) || a.id.localeCompare(b.id))
  return { findings, failed: [...failures] }
}
