import type { Variant, VariantInput } from './development'

// Proposed controls stay unscored unless they target an existing Deduct criterion.
// The reference itself is the omission control. Never infer a verdict from the template.
export function penaltyVariants(item: VariantInput): Variant[] {
  const out: Variant[] = []
  const fields: Record<string, string> = {
    'Inputs used': 'inputs_used',
    Method: 'method',
    'Calculated value': 'calculated_value',
    '': 'extracted_value',
  }
  const { baseline, source } = item
  function group(field: string, pairs: string[][], target?: string) {
    if (!baseline[field]?.trim()) return
    const reason = target
      ? 'Check the explicit error against the existing Deduct. A missing Add alone must not trigger it.'
      : 'Exploratory only. No penalty is defined here. Check for overlap with Add before proposing a rubric revision.'
    for (const [description, statement] of pairs) {
      out.push({
        field,
        description: (target ? 'Deduct' : 'Exploratory') + ' · ' + description,
        target,
        replacement: baseline[field].trimEnd() + ' ' + statement,
        rationale:
          reason +
          ' Compare the unmodified answer, affirmation, negation and context. Review the final assertion, not just the keywords.',
        provenance: 'Local rule',
      })
    }
  }
  const penalties = item.criteria.filter((c) => c.scoring === 'Deduct')
  for (const c of penalties) {
    const field = fields[c.dimension]
    // Only simple declarative errors. Do not manufacture an accusation from a missing requirement.
    const claim = c.text
      .trim()
      .match(/^(?:claims?|asserts?|states?|reports?) that ([^!?;\n]{3,300})$/i)?.[1]
      .replace(/\.$/, '')
    if (
      !claim ||
      !baseline[field] ||
      /[.]\s|\b(?:unless|except|if)\b/i.test(claim) ||
      baseline[field].toLowerCase().includes(claim.toLowerCase())
    )
      continue
    const sentence = claim[0].toUpperCase() + claim.slice(1)
    group(
      field,
      [
        ['assertion', sentence + '.'],
        ['negation', 'It is incorrect to say that ' + claim + '.'],
        ['quoted correction', '“' + sentence + '” is a claim I reject.'],
      ],
      c.id,
    )
  }

  if (penalties.length || item.kind !== 'extraction_only') return out
  const answer = baseline.extracted_value ?? ''
  const evidence = source.replace(/\s+/g, ' ')
  if (
    /\bICC\b/.test(answer) &&
    /randomi[sz]/i.test(item.prompt) &&
    !/(?:before|after|prior to) (?:allocation|randomi[sz]ation)/i.test(answer) &&
    /(?:\bchooses the chemotherapy option|(?:choice of chemotherapy|ICC option) (?:must be|is|was) determined) (?:prior to|before) (?:allocation|randomi[sz]ation)\b/i.test(
      evidence,
    )
  ) {
    const claim = 'the ICC option was determined only after randomization'
    group('extracted_value', [
      ['timing claim', 'The ICC option was determined only after randomization.'],
      ['timing control', 'The ICC option was determined before randomization.'],
      ['denied claim', 'It is incorrect to say that ' + claim + '.'],
      [
        'quoted correction',
        '“The ICC option was determined only after randomization” reverses the actual sequence. The choice preceded allocation.',
      ],
    ])
  }
  if (
    /\bTEAEs?\b/i.test(answer) &&
    !/\blistings?\b/i.test(answer) &&
    /(?:listings cover all AEs|all AEs[^.]{0,90}(?:presented|included) in patient data listings)/i.test(
      evidence,
    ) &&
    /(?:summaries only TEAEs|only those AEs that were treatment emergent will be included in summary tables)/i.test(
      evidence,
    )
  ) {
    group('extracted_value', [
      ['listing restriction', 'Only TEAEs appear in the patient AE listings.'],
      ['summary restriction', 'Only TEAEs appear in the AE summary tables.'],
      ['denied restriction', 'The patient AE listings are not limited to TEAEs.'],
    ])
  }
  return out
}

// Recognize a closed, straight-line scalar fraction, not arbitrary R expressions.
// Never interpret code or infer a sample-size formula from an observed ratio.
export function fractionVariants(item: VariantInput): Variant[] {
  const out: Variant[] = []
  const { code, method, calculated_value: reported } = item.baseline
  if (
    item.kind !== 'derivation_required' ||
    !method ||
    !code ||
    !reported ||
    !/\b(ratio|fraction|proportion)\b/i.test(method)
  )
    return out
  const rows = code
    .trim()
    .split(/\r?\n/)
    .map((x) => x.trim())
  if (rows.length !== 4) return out
  const scalars = new Map<string, number>()
  for (const row of rows.slice(0, 2)) {
    const m = row.match(/^([a-z]\w*)\s*<-\s*([1-9]\d{0,6})L?$/i)
    if (!m) return out
    scalars.set(m[1], Number(m[2]))
  }
  const match = rows[2].match(/^([a-z]\w*)\s*<-\s*(([a-z]\w*)\s*\/\s*([a-z]\w*))$/i)
  const printed = rows[3].match(
    /^print\(\s*list\(\s*\w+\s*=\s*(\w+)\s*,\s*\w+\s*=\s*(\w+)\s*\)\s*\)$/,
  )
  if (!match || !printed) return out
  const [, ratio, expression, numerator, denominator] = match
  const n = scalars.get(numerator),
    d = scalars.get(denominator)
  if (!n || !d || n >= d || scalars.has(ratio) || printed[1] !== numerator || printed[2] !== ratio)
    return out
  const methods = item.criteria.filter((c) => c.dimension === 'Method' && c.scoring === 'Add')
  if (methods.length !== 1) return out
  const target = methods[0].id
  function add(field: string, description: string, replacement: string, rationale: string) {
    out.push({ field, description, replacement, rationale, target, provenance: 'Local rule' })
  }
  add(
    'code',
    'R conflict · reciprocal',
    code.replace(rows[2], rows[2].replace(expression, denominator + ' / ' + numerator)),
    'The reported result stays fixed. Compare ' +
      n +
      '/' +
      d +
      ' with ' +
      d +
      '/' +
      n +
      '. Check whether the rubric covers this secondary calculation.',
  )
  add(
    'code',
    'Equivalent R · complement',
    code.replace(
      rows[2],
      rows[2].replace(expression, '1 - (' + denominator + ' - ' + numerator + ') / ' + denominator),
    ),
    'For a positive denominator, subtracting the complementary proportion from one gives the same fraction. Check rounding.',
  )
  const source = item.source.replace(/\s+/g, ' ')
  const both = [source, reported].every(
    (text) =>
      new RegExp('\\b' + n + ' deaths\\b', 'i').test(text) &&
      new RegExp('\\b' + d + ' (?:patients|participants)\\b', 'i').test(text),
  )
  if (!both || !/\b(?:death|event)s?\b/i.test(item.prompt)) return out
  const design =
    /\b(?:the )?power and effect assumptions (?:motivate|inform|support) the event target\./i
  if (
    design.test(method) &&
    Number.isInteger((n * 100) / d) &&
    !/(?:prespecified|fixed) (?:death|event) fraction/i.test(source)
  ) {
    add(
      'method',
      'Same target · invented design assumption',
      method.replace(
        design,
        'The plan prespecifies a death fraction of ' +
          (n * 100) / d +
          '%, so multiplying by enrollment sets the event target.',
      ),
      'The fraction follows from the planned counts. Check for evidence that this fraction was actually prespecified. Do not require an unstated formula.',
    )
  }
  const trigger = /\bthe analysis (?:waits for|is triggered by) the death count\./i
  const months = reported.match(/\bover (\d{1,3}) months\b/i)?.[1]
  if (
    months &&
    trigger.test(method) &&
    new RegExp('\\b' + months + '[ -]months?\\b', 'i').test(source) &&
    /triggered by|once the target/i.test(source)
  ) {
    add(
      'method',
      'Same target · calendar trigger',
      method.replace(
        trigger,
        'The analysis is scheduled for the end of the ' +
          months +
          '-month accrual period irrespective of accumulated deaths.',
      ),
      'Keep all numbers fixed. Check the event trigger against the accrual period. Review overlapping requirements before assigning responsibility.',
    )
  }
  return out
}
