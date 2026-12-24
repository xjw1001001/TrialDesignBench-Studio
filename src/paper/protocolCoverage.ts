import { designGroup, interimExcerpts } from './coverage'
import { protocolRules } from './protocolRules'
import type { Page, PaperItem, Quote, Topic } from './types'

type Task = Pick<PaperItem, 'id' | 'prompt'> & { criteria: { text: string; checks: string[] }[] }
type Match = { id: string; requirement?: string }
export type ProtocolPoint = {
  title: string
  element: string
  evidence: Quote[]
  rule?: string
  matches: Match[]
  status: 'asked' | 'check' | 'unasked'
}

const compact = (s: string) => s.replace(/\s+/g, ' ').trim()
const key = (s: string) => compact(s).toLowerCase()
type Source = { page: number; text: string; plain: string }

// Only normalize whitespace for searching. Recover the original contiguous
// passage so the same quotation can also be found in the frozen page.
function passage(pages: Source[], pattern: RegExp): Quote | undefined {
  for (const { page, text, plain } of pages) {
    const match = pattern.exec(plain)
    if (!match) continue
    const after = match.index + match[0].length
    const end = /[.!?]$/.test(match[0]) ? -1 : plain.slice(after, after + 220).search(/[.!?](?: |$)/)
    const boundary = plain.lastIndexOf('. ', match.index)
    const start = boundary !== -1 && match.index - boundary < 115 ? boundary + 2 : match.index
    const stop = after + (end < 0 ? 0 : end + 1)
    let offset = 0
    let first = -1
    for (const token of text.matchAll(/\S+/g)) {
      if (first < 0 && start < offset + token[0].length) first = token.index
      offset += token[0].length
      if (offset >= stop)
        return { doc: 'Protocol', page, quote: text.slice(first, token.index + token[0].length) }
      offset++
    }
  }
}

type Index = { id: string; prompt: string; requirements: string[] }
function assess(questions: Index[], task: RegExp, scored: RegExp, possible?: RegExp) {
  const matches: Match[] = []
  const candidates: Match[] = []
  for (const { id, prompt, requirements } of questions) {
    const requirement = requirements.find((s) => scored.test(s))
    if (task.test(prompt) && requirement) matches.push({ id, requirement })
    else if (possible?.test(prompt)) candidates.push({ id })
  }
  return matches.length ? matches : candidates
}

// The optional design map can introduce study-specific topics outside the local
// vocabulary. Related words support a review suggestion, never proof by themselves.
const stopWords = new Set(
  'and for the from with that will study analysis analyses trial group patients subjects design treatment this'.split(
    ' ',
  ),
)
const words = (s: string) =>
  new Set(
    key(s)
      .match(/[a-z0-9-]{3,}|\bos\b/g)
      ?.filter((w) => !stopWords.has(w)),
  )
function mapLinks(questions: Index[], topic: Topic): Match[] {
  const title = words(topic.title)
  const rule = key(topic.rule)
  const concepts = words(topic.rule)
  const overlap = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length
  const candidates: Match[] = []
  const matches: Match[] = []
  for (const { id, prompt, requirements } of questions) {
    const terms = words(prompt)
    const related =
      (title.size > 0 && overlap(title, terms) >= Math.min(2, title.size)) ||
      (concepts.size >= 3 && overlap(concepts, terms) >= Math.max(3, concepts.size / 2))
    const exact = requirements.find((c) => rule.length >= 24 && key(c).includes(rule))
    if (related && exact) matches.push({ id, requirement: exact })
    else if (
      related ||
      exact ||
      (title.size > 1 && requirements.some((c) => overlap(title, words(c)) === title.size))
    )
      candidates.push({ id })
  }
  return matches.length ? matches : candidates
}
function status(matches: Match[]): ProtocolPoint['status'] {
  return matches.some((m) => m.requirement) ? 'asked' : matches.length ? 'check' : 'unasked'
}

export function protocolCoverage(pages: Page[], items: Task[], topics: Topic[]): ProtocolPoint[] {
  const source = pages
    .filter((p) => p.doc === 'Protocol' && p.text.trim())
    .map((p) => ({ ...p, plain: compact(p.text) }))
  if (!source.length) return []
  const questions = items.map((q) => ({
    id: q.id,
    prompt: compact(q.prompt),
    requirements: q.criteria.flatMap((c) => (c.checks.length ? c.checks : [c.text])).map(compact),
  }))
  const points: ProtocolPoint[] = []
  // Discover topics independently of the questions, including completely empty elements.
  for (const [element, signals] of Object.entries(protocolRules)) {
    for (const [title, probe, task, scored, possible] of signals) {
      const patterns = Array.isArray(probe) ? probe : [probe]
      let quote: Quote | undefined
      for (const expression of patterns) {
        quote = passage(source, expression)
        if (quote) break
      }
      if (!quote) continue
      const matches = assess(questions, task, scored, possible)
      points.push({ element, title, evidence: [quote], matches, status: status(matches) })
    }
  }
  const noAnalysis = topics.length ? interimExcerpts(pages).find((e) => e.doc === 'Protocol') : undefined
  for (const topic of topics) {
    const evidence = topic.evidence.filter(
      (e) =>
        e.doc === 'Protocol' &&
        e.quote.trim() &&
        source.some((p) => p.page === e.page && p.text.includes(e.quote)),
    )
    if (!evidence.length || evidence.length !== topic.evidence.length) continue
    const element = designGroup(topic)
    if (
      element === 'Interim analyses' &&
      noAnalysis &&
      evidence.every(
        (e) => e.page === noAnalysis.page && compact(e.quote).includes(compact(noAnalysis.quote)),
      )
    )
      continue
    if (points.some((p) => p.element === element && key(p.title) === key(topic.title))) continue
    const matches = mapLinks(questions, topic)
    points.push({ title: topic.title, element, evidence, rule: topic.rule, matches, status: status(matches) })
  }
  return points
}
