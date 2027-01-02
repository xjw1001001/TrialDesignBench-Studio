import type { Question } from '../types'
import {
  captions,
  referenceFields,
  suggest,
  type Variant,
  type VariantInput,
  type Answer,
} from './development'

export function localTests(q: Question, rule: string, quotes: string[], edits: Answer) {
  const pinned = {
    prompt: q.prompt,
    kind: q.kind,
    criteria: q.criteria,
    source: quotes.join('\n\n'),
  }
  const reference = q.referenceAnswer?.trim() || ''
  const baseline = { ...referenceFields({ pinned, reference, rule }), ...edits }
  const item: VariantInput = { ...pinned, baseline }
  const ready =
    !!q.prompt.trim() &&
    q.criteria.some((c) => c.scoring === 'Add') &&
    Object.values(baseline).every((value) => value.trim())
  return { baseline, variants: ready ? suggest(item) : [] }
}

// A synthetic test contains the candidate only. Never serialize the original field,
// private rationale, target, provenance or expected disposition in its answer.
const headings = ['inputs_used', 'method', 'calculated_value', 'code'].map((field) => ({
  field,
  header: (field === 'code' ? 'R code' : captions[field]) + ':\n',
}))

export function testText(baseline: Answer, v: Variant) {
  if (v.field === 'extracted_value') return v.replacement
  const answer = { ...baseline, [v.field]: v.replacement }
  return headings.map(({ field, header }) => header + answer[field]).join('\n\n')
}

// Restore the edited field only when every other part still matches the current
// reference. A full test response must never become a single method or R field.
export function testChange(baseline: Answer, answer: string) {
  answer = answer.replace(/\r\n/g, '\n')
  if (!answer.startsWith(headings[0].header)) return
  if (headings.some(({ header }) => answer.indexOf(header) !== answer.lastIndexOf(header)))
    return null
  const changes = []
  let offset = 0
  for (const [i, { header, field }] of headings.entries()) {
    if (!answer.startsWith(header, offset)) return null
    const start = offset + header.length
    const end =
      i === headings.length - 1
        ? answer.length
        : answer.indexOf('\n\n' + headings[i + 1].header, start)
    if (end <= start) return null
    const replacement = answer.slice(start, end)
    if (replacement.trim() !== baseline[field]?.replace(/\r\n/g, '\n').trim())
      changes.push({ field, replacement })
    offset = end + 2
  }
  return changes.length === 1 ? changes[0] : null
}
