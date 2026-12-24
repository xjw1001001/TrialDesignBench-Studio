import { topics } from '../guided/studySet'
import type { Page, PaperItem, Quote } from './types'

export const designGroup = ({ element }: { element: string }) =>
  topics.includes(element) ? element : 'Others'

// The list filters never change which questions belong to the edition.
export function questionCoverage<T extends Pick<PaperItem, 'element' | 'kind'>>(items: T[]) {
  const rows = topics.map((element) => {
    const questions = items.filter((q) => designGroup(q) === element)
    return {
      element,
      questions,
      extractions: questions.filter((q) => q.kind === 'extraction_only'),
      derivations: questions.filter((q) => q.kind === 'derivation_required'),
    }
  })
  const derivations = rows.reduce((sum, row) => sum + row.derivations.length, 0)
  return {
    rows,
    derivations,
    extractions: items.length - derivations,
    total: items.length,
  }
}

// Report source excerpts, never a conclusion inferred from an empty group.
const noInterim =
  /(?:^[ \t]*|[.!?]\s+)((?:No\s+interim\s+analysis\s+is\s+planned|There\s+is\s+no\s+planned\s+interim\s+analysis)\s+for\s+this\s+study\.)(?=\s|$)/m

export function interimExcerpts(pages: Page[]): Quote[] {
  const excerpts = new Map<Page['doc'], Quote>()
  for (const { doc, page, text } of pages) {
    if (excerpts.has(doc)) continue
    const quote = text.match(noInterim)?.[1]
    if (quote) excerpts.set(doc, { doc, page, quote })
  }
  return [...excerpts.values()]
}
