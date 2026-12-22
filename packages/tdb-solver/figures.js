// Keep physical page numbers stable. Include only the reviewed text, never
// the rendered image, model metadata or other fields from an editable draft.
const prefix = '[Studio reviewed figure · physical page '
const suffix = '\n[End of figure transcript]\n\n'
const maxText = 4800

export function withFigureText(pages, transcriptions) {
  if (
    !Array.isArray(pages) ||
    !pages.every((p) => typeof p === 'string') ||
    !Array.isArray(transcriptions)
  )
    throw Error('Supply PDF page strings and reviewed transcripts.')
  const result = pages.slice()
  const seen = new Set()
  for (const entry of transcriptions) {
    const page = entry?.page
    const text = typeof entry?.text === 'string' ? entry.text.replace(/\r\n?/g, '\n').trim() : ''
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      page > result.length ||
      seen.has(page) ||
      result[page - 1].startsWith(prefix)
    ) {
      throw Error('Use one reviewed transcription per physical page.')
    }
    if (
      !text ||
      text.length > maxText ||
      text.includes('\0') ||
      text.includes(prefix) ||
      text.includes(suffix.trim())
    ) {
      throw Error('Use 1–4,800 characters of source text without transcript markers.')
    }
    seen.add(page)
    result[page - 1] = prefix + page + ']\n' + text + suffix + pages[page - 1]
  }
  if (result.reduce((total, text) => total + text.length, 0) > 4_000_000)
    throw Error('The protocol and figure text exceed four million characters.')
  return result
}

// Read only a complete, correctly numbered transcript at the start of its page.
export function figureLength(text, page) {
  const header = prefix + page + ']\n'
  if (!text.startsWith(header)) return 0
  const end = text.indexOf(suffix, header.length)
  return end > header.length && end - header.length <= maxText ? end + suffix.length : 0
}

export function figureTexts(pages) {
  return pages.flatMap((text, i) => {
    const page = i + 1
    const length = figureLength(text, page)
    if (!length) return []
    return [{ page, text: text.slice(text.indexOf('\n') + 1, length - suffix.length) }]
  })
}

// Return the exact text layer for matching PDF attachments, never for scoring.
export function withoutFigureText(pages) {
  return pages.map((text, index) => text.slice(figureLength(text, index + 1)))
}
