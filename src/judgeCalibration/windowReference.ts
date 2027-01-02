import type { Answer, ReferenceSource } from './development'
import { windowLimits } from './windowVariants'

// Only the explicit three-date scenario has enough information for this scaffold.
// Keep the original evidence and rubric separate. No scores or reviewer marks are inputs.
export function windowReference({ pinned, rule }: ReferenceSource): Answer | undefined {
  const { prompt, source } = pinned
  const facts = prompt
    .replace(/\s+/g, ' ')
    .match(
      /^Last dose and discontinuation occur on day (\d{1,6})\. A new anticancer therapy begins on day (\d{1,6})\. A new ((?:non-)?immune-mediated), study-drug-related SAE begins on day (\d{1,6}) while the patient remains alive and in follow-up\. Use R to calculate elapsed days since the last dose\. Determine recording, listing and TEAE summary eligibility\.?$/i,
    )
  const limits = windowLimits(source)
  if (
    !facts ||
    !limits ||
    !/record study-drug-related serious adverse events until death or loss to follow-up/i.test(
      source,
    ) ||
    !/^Record and list drug-related SAEs\./i.test(rule) ||
    Number(rule.match(/immune-mediated events within (\d+) days/i)?.[1]) !== limits.immune
  )
    return
  const last = Number(facts[1]),
    next = Number(facts[2]),
    onset = Number(facts[4])
  if (!last || next <= last || onset <= last || next === onset) return
  const ordinary = facts[3].toLowerCase().startsWith('non-')
  const limit = ordinary ? Math.min(last + limits.ordinary, next) : last + limits.immune
  const comparison = ordinary
    ? 'use the earlier of ' +
      limits.ordinary +
      ' days after discontinuation and the start of the next anticancer therapy.'
    : 'compare onset with the ' +
      limits.immune +
      '-day limit measured from the last dose, irrespective of subsequent therapy.'
  const cutoff = ordinary
    ? 'min(stop_day + ' + limits.ordinary + 'L, next_tx)'
    : 'last + ' + limits.immune + 'L'
  return {
    inputs_used:
      'The last dose and discontinuation were on day ' +
      last +
      '. Subsequent anticancer therapy started on day ' +
      next +
      '. The new drug-related SAE began on day ' +
      onset +
      ', was ' +
      facts[3].toLowerCase() +
      ', and the patient was alive and still in follow-up.',
    method:
      'The recording obligation continues during follow-up for this drug-related SAE. List this recorded SAE. For the summary, ' +
      comparison +
      ' Elapsed time is onset minus the last dose day.',
    calculated_value:
      onset -
      last +
      ' days elapsed. Record and list this SAE. ' +
      (onset <= limit ? 'Include it in' : 'Exclude it from') +
      ' the TEAE summary.',
    code: [
      'last <- stop_day <- ' + last + 'L',
      'next_tx <- ' + next + 'L',
      'onset <- ' + onset + 'L',
      'elapsed <- onset - last',
      'cutoff <- ' + cutoff,
      'in_summary <- onset <= cutoff',
      'print(list(days = elapsed, TEAE = in_summary))',
    ].join('\n'),
  }
}
