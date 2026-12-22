import { figureTexts } from '../../packages/tdb-solver/figures.js'

export function FigureCoverage({ pages }: { pages: string[] }) {
  const items = figureTexts(pages)
  if (!items.length)
    return (
      <small>
        No reviewed figure text in this copy. Check the original PDF if a question depends on a
        diagram. To include one, review the page before pinning a new copy.
      </small>
    )
  return (
    <details data-testid="figure-coverage">
      <summary>Reviewed figure text · {items.map(({ page }) => 'p. ' + page).join(', ')}</summary>
      <small>
        These transcriptions are part of the pinned protocol. The solver receives text only and may
        select a subset of pages.
      </small>
      {items.map(({ page, text }) => (
        <div key={page}>
          <b>Physical page {page}</b>
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</pre>
        </div>
      ))}
    </details>
  )
}
