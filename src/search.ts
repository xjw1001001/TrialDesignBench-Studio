// Keep offsets in the original PDF text. A search can cross a line or column break.
export function matchRange(source: string, query: string): [number, number] | null {
  const needle = query.trim().replace(/\s+/g, ' ').toLowerCase()
  if (!needle) return null
  const haystack = source.replace(/\s+/g, ' ').toLowerCase()
  const offset = haystack.indexOf(needle)
  if (offset < 0) return null
  let at = 0,
    start = 0
  for (const item of source.matchAll(/\s+|\S/gu)) {
    const index = item.index!
    if (at <= offset) start = index
    at += /^\s/.test(item[0]) ? 1 : item[0].toLowerCase().length
    if (at >= offset + needle.length) return [start, index + item[0].length]
  }
  return null
}
