import type { VariantInput, Variant } from './development'

// A deliberately narrow, straight-line R pattern. Reject other statements, strings,
// comments, rebinding, branches and vectors. Never evaluate an author's script.
function windowScript(code: string) {
  const eol = code.includes('\r\n') ? '\r\n' : '\n'
  const lines = code.trim().split(eol)
  const input = new Map<string, number>()
  let i = 0
  while (i < lines.length) {
    const m = lines[i].trim().match(/^(\w+)\s*<-\s*(?:(\w+)\s*<-\s*)?(\d{1,6})L?$/)
    if (!m) break
    for (const id of [m[1], m[2]].filter(Boolean)) {
      if (input.has(id)) return
      input.set(id, Number(m[3]))
    }
    i++
  }
  if (lines.length !== i + 4 || input.size < 3 || input.size > 4) return
  const diff = lines[i].trim().match(/^(\w+)\s*<-\s*(\w+)\s*-\s*(\w+)$/)
  const cutoff = lines[i + 1].trim().match(/^(\w+)\s*<-\s*(.+)$/)
  const comparison = lines[i + 2].trim().match(/^(\w+)\s*<-\s*(\w+)\s*<=\s*(\w+)$/)
  const report = lines[i + 3]
    .trim()
    .match(/^print\(\s*list\(\s*days\s*=\s*(\w+)\s*,\s*TEAE\s*=\s*(\w+)\s*\)\s*\)$/)
  if (!diff || !cutoff || !comparison || !report) return
  const [, elapsed, onset, last] = diff
  const [, limit, expr] = cutoff
  const [, flag] = comparison
  if (
    comparison[2] !== onset ||
    comparison[3] !== limit ||
    report[1] !== elapsed ||
    report[2] !== flag
  )
    return
  const ids = [...input.keys(), elapsed, limit, flag]
  if (
    new Set(ids).size !== ids.length ||
    ids.some(
      (id) =>
        !/^[A-Za-z]\w*$/.test(id) ||
        /^(?:if|else|for|in|while|repeat|function|break|next|TRUE|FALSE|NULL|NA|Inf|NaN|min|max|print|list)$/.test(
          id,
        ),
    )
  )
    return
  const ordinary = expr.match(/^min\(\s*(\w+)\s*\+\s*(\d{1,5}L?)\s*,\s*(\w+)\s*\)$/)
  const exception = expr.match(/^(\w+)\s*\+\s*(\d{1,5}L?)$/)
  if (!ordinary && exception?.[1] !== last) return
  const dose = input.get(last)
  const event = input.get(onset)
  if (!dose || event == null || dose >= event) return
  const stop = ordinary?.[1]
  if (stop && input.get(stop) !== dose) return
  const therapies = [...input.keys()].filter((id) => id !== onset && input.get(id) !== dose)
  if (therapies.length !== 1 || (ordinary && ordinary[3] !== therapies[0])) return
  const therapy = therapies[0]
  const start = input.get(therapy)!
  if (start <= dose || start === event) return
  const span = (ordinary ?? exception)![2]
  // Change only the matched assignments. Keep the original data and print statement.
  function replace(expr: string, test = onset + ' <= ' + limit) {
    const rule = expr ? [limit + ' <- ' + expr] : []
    return [...lines.slice(0, i + 1), ...rule, flag + ' <- ' + test, lines[i + 3]].join(eol)
  }
  return { dose, event, start, last, onset, elapsed, limit, span, therapy, stop, expr, replace }
}

const decision = (included: boolean) => (included ? 'include' : 'exclude')

export function windowLimits(source: string): { ordinary: number; immune: number } | undefined {
  // Don't manufacture a reference from competing quotations, a negated rule or
  // an unspecified exception. The explicit study-note wording is the supported form.
  const usual = [
    ...source.matchAll(
      /\b(?:through|use) the earlier of (\d{1,5}) days after (?:study drug )?discontinuation (?:or|and) (?:the start of )?(?:another|new|subsequent) (?:anti-?cancer )?therapy\b/gi,
    ),
  ]
  const special = [
    ...source.matchAll(
      /(?<!non[- ])\bimmune[- ]mediated (?:events|AEs) qualify (?:through|up to) (\d{1,5}) days after the last dose,? (?:even when|regardless of|despite) (?:new|subsequent) (?:anti-?cancer )?therapy\b/gi,
    ),
  ]
  if (usual.length !== 1 || special.length !== 1 || /\bnot (?:use|through)\b/i.test(source)) return
  const ordinary = Number(usual[0][1])
  const immune = Number(special[0][1])
  if (ordinary > 0 && immune > ordinary) return { ordinary, immune }
}

export function windowVariants(item: VariantInput): Variant[] {
  const { baseline: a, prompt, source, criteria } = item
  if (
    item.kind !== 'derivation_required' ||
    !a.code ||
    !a.method ||
    !a.inputs_used ||
    !a.calculated_value
  )
    return []
  const script = windowScript(a.code)
  if (!script) return []
  const { dose, event, start, last, onset, elapsed, limit, span, therapy, stop, expr, replace } =
    script
  const methods = criteria.filter(
    (c) =>
      c.dimension === 'Method' &&
      c.scoring === 'Add' &&
      /\b(?:time|window|cutoff|TEAE|comparison|compare)\b/i.test(c.text),
  )
  if (methods.length !== 1) return []
  // Require corroboration of the branch, inputs, window lengths and the reported decision.
  for (const text of [prompt, a.inputs_used]) {
    const days = Array.from(text.matchAll(/\bday\s+(\d+)\b(?!\.\d)/gi), (m) => Number(m[1]))
    const kind = text.match(/\b(?:non[- ]?)?immune[- ]mediated\b/gi)
    if (
      days.length !== 3 ||
      days[0] !== dose ||
      days[1] !== start ||
      days[2] !== event ||
      kind?.length !== 1 ||
      /^non/i.test(kind[0]) !== !!stop
    )
      return []
  }
  const limits = windowLimits(source)
  if (!limits) return []
  const duration = String(stop ? limits.ordinary : limits.immune)
  if (span.replace(/L$/, '') !== duration) return []
  const earlier =
    /\bearlier of (\d+) days after discontinuation (?:and|or) (?:the start of )?(?:the )?(?:new|next|subsequent) (?:anti-?cancer )?therapy\b/i
  if (
    stop
      ? a.method.match(earlier)?.[1] !== duration
      : a.method.match(
          /(\d+)[- ]day limit measured from the last dose,\s*(?:irrespective|regardless) of (?:subsequent|new) therapy/i,
        )?.[1] !== duration
  )
    return []
  const end = dose + Number(duration)
  const cutoff = stop ? Math.min(start, end) : end
  const include = event <= cutoff
  const days = event - dose
  const result = a.calculated_value.match(
    /^(\d+) days elapsed\.[^.]*\.\s*(include|exclude) it (?:in|from) the TEAE summary\.?$/i,
  )
  if (!result || Number(result[1]) !== days || result[2].toLowerCase() !== decision(include))
    return []

  const variants: Variant[] = []
  const summary = `Day ${event} is ${days} days after the last dose. The reference cutoff is day ${cutoff} (${decision(include)}). `
  const agrees = (alternate: number) => decision(event <= alternate) === decision(include)
  function add(description: string, replacement: string, reason: string, field = 'code') {
    variants.push({
      field,
      description,
      replacement,
      rationale: summary + reason,
      target: methods[0].id,
      provenance: 'Local rule',
    })
  }
  function contrast(candidate: string, alternate: number) {
    if (agrees(alternate)) return
    add(
      'R and explanation disagree',
      candidate,
      `The script moves the cutoff to day ${alternate} (${decision(!include)}). Compare the unchanged explanation and report with this decision.`,
    )
  }
  if (stop) {
    const later = Math.max(start, end)
    if (later !== cutoff && agrees(later)) {
      const reason = `The later cutoff is day ${later}. The decision agrees here, but for onset on day ${cutoff + 1} the later rule includes an event the earlier rule excludes.`
      add('Later cutoff in R, same result', replace(expr.replace('min', 'max')), reason)
      add(
        'Later cutoff in prose, same result',
        a.method.replace(earlier, (phrase) => phrase.replace(/^earlier/i, 'later')),
        reason,
        'method',
      )
    }
    contrast(
      replace(last + ' + ' + limits.immune + (span.endsWith('L') ? 'L' : '')),
      dose + limits.immune,
    )
    add(
      'Equivalent R window',
      replace('', `(${onset} - ${stop} <= ${span}) && (${onset} <= ${therapy})`),
      'For complete scalar dates, being on or before the minimum is equivalent to satisfying both inclusive comparisons.',
    )
    const witness = include ? cutoff + 1 : cutoff - 1
    if (witness >= dose)
      add(
        'Constant decision, same result',
        replace(expr, String(include).toUpperCase()),
        `The script no longer applies the comparison. For onset on day ${witness} the reference decision would change but the constant would not.`,
      )
  } else {
    const shifted = start + Number(duration)
    if (agrees(shifted))
      add(
        'Wrong start in R, same result',
        replace(therapy + ' + ' + span),
        `Starting at subsequent therapy moves the cutoff to day ${shifted}. The decision agrees here but diverges on day ${cutoff + 1}.`,
      )
    contrast(replace('min(' + expr + ', ' + therapy + ')'), Math.min(cutoff, start))
    add(
      'Equivalent R window',
      replace('', elapsed + ' <= ' + span),
      'For complete scalar dates, comparing elapsed days with the window is equivalent to comparing onset with the last dose day plus the window.',
    )
    add(
      'Exclusive R endpoint',
      replace(expr, onset + ' < ' + limit),
      `Only onset on day ${cutoff} distinguishes the strict comparison. Check whether the method criterion covers the entire rule or just this case.`,
    )
  }
  return variants
}
