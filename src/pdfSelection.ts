import type { Evidence, Section } from './types'

// PDF.js and pypdf split lines, spaces and ligatures differently. Only use
// normalisation for locating a span. The quote always comes from the source.
function mapped(text: string, insensitive: boolean) {
  let normalized = '',
    offset = 0
  const positions: number[] = []
  for (const ch of text) {
    const normal = ch.normalize('NFKC').replace(/[\s\u00ad\u200b-\u200d\ufeff]/gu, '')
    const value = insensitive ? normal.toLowerCase() : normal
    for (let i = 0; i < value.length; i++) positions.push(offset)
    normalized += value
    offset += ch.length
  }
  return { normalized, positions }
}

export function findSpan(source: string, excerpt: string, insensitive = false) {
  const needle = mapped(excerpt, insensitive).normalized
  if (!needle) return
  const { normalized, positions } = mapped(source, insensitive)
  const index = normalized.indexOf(needle)
  if (index < 0) return
  const from = positions[index]
  const last = positions[index + needle.length - 1]
  return { from, to: last + (source.codePointAt(last)! > 0xffff ? 2 : 1) }
}

export function mapQuotes(sections: Section[], chunks: { index: number; text: string }[]) {
  const evidence: Evidence[] = []
  let previous: number | undefined
  for (const { index, text } of chunks) {
    const section = sections[index]
    if (!section || (previous !== undefined && index !== previous + 1))
      throw Error('Some pages are still loading. Select a shorter passage or use extracted text.')
    previous = index
    if (!text.trim()) continue
    const span = findSpan(section.text, text)
    if (!span)
      throw Error(
        'Could not match the selection on page ' +
          section.page +
          '. Select a shorter passage or use extracted text.',
      )
    evidence.push({ sectionId: section.id, quote: section.text.slice(span.from, span.to) })
  }
  return evidence
}

export function readSelection(root: HTMLElement, sections: Section[]) {
  const selection = window.getSelection()
  if (
    !selection?.rangeCount ||
    selection.isCollapsed ||
    !root.contains(selection.anchorNode) ||
    !root.contains(selection.focusNode)
  )
    return []
  const range = selection.getRangeAt(0)
  const chunks = []
  for (const layer of root.querySelectorAll<HTMLElement>('.pdf-text')) {
    if (!range.intersectsNode(layer)) continue
    const clip = document.createRange()
    clip.selectNodeContents(layer)
    if (layer.contains(range.startContainer)) clip.setStart(range.startContainer, range.startOffset)
    if (layer.contains(range.endContainer)) clip.setEnd(range.endContainer, range.endOffset)
    chunks.push({ index: Number(layer.dataset.index), text: clip.toString() })
  }
  return mapQuotes(sections, chunks)
}

// PDF text runs are absolutely positioned. On a mouse release just past the
// last glyph Chrome can snap to the end of the entire layer instead of the line.
export function alignLineEnd(root: HTMLElement, x: number, y: number) {
  const sel = window.getSelection()
  if (!sel || sel.isCollapsed || !root.contains(sel.anchorNode)) return
  const layer = document.elementFromPoint(x, y)?.closest('.pdf-text')
  if (!layer || !root.contains(layer)) return
  let nearest: Element | undefined
  let distance = 36
  for (const run of layer.querySelectorAll('span[dir="ltr"]')) {
    const box = run.getBoundingClientRect()
    if (y < box.top || y > box.bottom || !run.textContent) continue
    if (x >= box.left && x <= box.right) return
    if (x > box.right && x - box.right < distance) {
      nearest = run
      distance = x - box.right
    }
  }
  const text = nearest?.firstChild
  if (text?.nodeType === Node.TEXT_NODE) sel.extend(text, text.textContent!.length)
}

/** Build a DOM Range without mutating PDF.js spans or the user's selection. */
export function highlightRange(layer: HTMLElement, needle: string) {
  if (!needle.trim()) return
  const span = findSpan(layer.textContent || '', needle, true)
  if (!span) return
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let at = 0
  while (walker.nextNode()) {
    const node = walker.currentNode
    const end = at + (node.textContent || '').length
    if (at <= span.from && span.from < end) range.setStart(node, span.from - at)
    if (end >= span.to) {
      range.setEnd(node, span.to - at)
      return range
    }
    at = end
  }
}
