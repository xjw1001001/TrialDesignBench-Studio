import type { Criterion as StudioCriterion, Question } from '../types'
import { criticInput, kindLabels, type Challenge } from '../critic'
import { fractionVariants, penaltyVariants } from './contrasts'
import { windowVariants } from './windowVariants'
import { windowReference } from './windowReference'

export type Criterion = StudioCriterion & { basis: string; evidence: string }
export type Answer = Record<string, string>
export type Selection = { project: string; decision: string; question: string; revision: number }
export type Variant = {
  description: string
  field: string
  replacement: string
  rationale: string
  target?: string | null
  provenance?: string | null
  expected?: Record<string, string>
}
export type Item = {
  family: string
  revision: string
  trial: string
  split: string
  sourceVersion: string
  prompt: string
  source: string
  element: string
  kind: Question['kind']
  origin?: Selection & { stamp: string; approval: string; criterionIds: string[] }
  criteria: Criterion[]
  baseline: Answer
  variants: Variant[]
}
export type Suggestion = Pick<Challenge, 'answer' | 'kind' | 'criterionIndex'> & {
  origin: string
  source?: 'Guided'
}
export type VariantInput = Pick<Item, 'prompt' | 'kind' | 'source' | 'baseline'> & {
  criteria: StudioCriterion[]
}
export type Approved = {
  assignedSplit?: 'dev' | 'holdout' | null
  pinned: Omit<Item, 'revision' | 'criteria' | 'baseline' | 'variants' | 'split'> & {
    criteria: StudioCriterion[]
  }
  reference: string
  rule: string
  passages: { label: string; quote: string }[]
  probes: Suggestion[]
}
export const captions: Answer = {
  inputs_used: 'Inputs used',
  method: 'Method',
  calculated_value: 'Reported value',
  code: 'R script · text only',
  extracted_value: 'Answer',
}
const fields: Answer = {
  'Inputs used': 'inputs_used',
  Method: 'method',
  'Calculated value': 'calculated_value',
  '': 'extracted_value',
}

export function criticRequest(source: Approved) {
  return criticInput(
    source.pinned,
    source.rule,
    source.passages.map((p) => p.quote),
  )
}

export type ReferenceSource = {
  pinned: Omit<VariantInput, 'baseline'>
  reference: string
  rule: string
}

export function referenceFields(source: ReferenceSource): Answer {
  if (source.pinned.kind === 'extraction_only')
    return { extracted_value: source.reference || source.rule }
  if (!source.reference.trim()) {
    const draft = windowReference(source)
    if (draft) return draft
  }
  // Only use explicit answer fields. Don't turn a target in a criterion into a reference value.
  const code = source.reference.match(/\x60{3}(?:r|\{r\})\s*\n([\s\S]*?)\x60{3}/i)
  const prose = source.reference.replace(code?.[0] ?? '', '').trim()
  const answer: Answer = {
    inputs_used: '',
    method: '',
    calculated_value: '',
    code: code?.[1].trim() ?? '',
  }
  const aliases: Answer = {
    inputs: 'inputs_used',
    'inputs used': 'inputs_used',
    method: 'method',
    'calculated value': 'calculated_value',
    result: 'calculated_value',
    'reported value': 'calculated_value',
    'r code': 'code',
  }
  const headings = [
    ...prose.matchAll(
      /^(?:#+\s*)?\**(inputs(?: used)?|method|calculated value|reported value|result|r code)\**\s*[:：]\**[ \t]*/gim,
    ),
  ]
  headings.forEach((m, i) => {
    const value = prose.slice(m.index! + m[0].length, headings[i + 1]?.index ?? prose.length).trim()
    if (value) answer[aliases[m[1].toLowerCase()]] = value
  })
  if (!headings.length) answer.method = prose || source.rule
  return answer
}

const words = (s: string) =>
  new Set(s.toLowerCase().match(/\d+(?:\.\d+)?|[a-z]{4,}|[\u4e00-\u9fff]/g) ?? [])
function similarity(a: string, b: string) {
  const terms = words(b)
  return [...words(a)].filter((w) => terms.has(w)).reduce((n, w) => n + (/^\d/.test(w) ? 4 : 1), 0)
}

export function fromApproved(source: Approved, split = 'dev'): Item {
  const { pinned, passages } = source
  const criteria = pinned.criteria.map((c) => {
    const scores = passages.map((p) => similarity(c.text, p.quote))
    const i = scores.indexOf(Math.max(...scores))
    return {
      ...c,
      basis:
        pinned.kind === 'derivation_required' && c.dimension !== 'Inputs used'
          ? 'Derivable'
          : 'Explicit',
      evidence:
        passages.length === 1 || scores[i] > 0 ? '[' + (i + 1) + '] ' + passages[i].label : '',
    }
  })
  const item: Item = {
    ...pinned,
    criteria,
    split: source.assignedSplit ?? split,
    revision: String(pinned.origin!.revision),
    baseline: referenceFields(source),
    variants: [],
  }
  item.variants = suggest(item)
  return item
}

const normalize = (s: string) => s.trim().replace(/\s+/g, ' ')
export function validAddition(
  item: Pick<Item, 'baseline'> & Partial<Pick<Item, 'variants'>>,
  v: Variant,
  existing = item.variants ?? [],
) {
  const value = normalize(v.replacement)
  return (
    !!value &&
    v.replacement.length <= 16000 &&
    value !== normalize(item.baseline[v.field] ?? '') &&
    !existing.some((x) => x.field === v.field && normalize(x.replacement) === value)
  )
}

export function probeOrigin(p: Suggestion) {
  return (p.source ?? 'Critic') + ' · ' + p.origin
}

// The calibration ID may be normalized for export. Reviewers need the original
// Studio ID, indexed against the full rubric including Deduct criteria.
export function criterionLabel(item: Item, index: number) {
  const c = item.criteria[index]
  const id = item.origin?.criterionIds[index] ?? c.id
  return 'C' + (index + 1) + ' · ' + c.scoring + ' · ' + id
}

export function fromProbe(item: Item, p: Suggestion, field?: string): Variant {
  const c = p.criterionIndex == null ? undefined : item.criteria[p.criterionIndex]
  return {
    field:
      field ??
      (c
        ? fields[c.dimension]
        : item.kind === 'derivation_required'
          ? 'method'
          : 'extracted_value'),
    description: kindLabels[p.kind],
    replacement: p.answer,
    target: c?.id,
    provenance: probeOrigin(p),
    rationale: 'Check the proposed change against ' + (c?.text ?? 'the approved criteria') + '.',
  }
}

export function suggest(item: VariantInput): Variant[] {
  const out: Variant[] = []
  function append(v: Variant) {
    if (out.length < 12 && validAddition(item, v, out)) out.push(v)
  }
  // Generate the matched counterexamples first, ahead of generic omissions and numeric edits.
  const boundaries = penaltyVariants(item)
  for (const v of [...windowVariants(item), ...fractionVariants(item), ...boundaries]) append(v)
  function add(
    field: string,
    description: string,
    replacement: string,
    reason: string,
    clue = '',
    target?: StudioCriterion,
  ) {
    const relevant = item.criteria.filter(
      (c) => c.scoring === 'Add' && fields[c.dimension] === (field === 'code' ? 'method' : field),
    )
    const best =
      target ?? relevant.sort((a, b) => similarity(b.text, clue) - similarity(a.text, clue))[0]
    const v: Variant = {
      field,
      description,
      replacement,
      rationale: reason,
      provenance: 'Local rule',
      target: best?.id,
    }
    append(v)
  }
  const a = item.baseline
  const text = (a.extracted_value ?? '').trim()
  if (text) {
    if (/\bearlier of \d+ days/i.test(text) && /\bearlier of \d+ days/i.test(item.source)) {
      add(
        'extracted_value',
        'Later cutoff in prose',
        text.replace(/\bearlier of\b/i, 'later of'),
        'Both limits are still mentioned. Check whether the criterion specifies which one controls.',
        'days therapy',
      )
    }
    // Bind the alternative explanation to the same endpoint in all three inputs.
    const ranges = item.source.matchAll(
      /\bdays\s+(\d{1,5})\s+(?:through|to)\s+(\d{1,5}),?\s+(?:inclusive|including both endpoints)\b/gi,
    )
    for (const [, low, high] of ranges) {
      const endpoint = 'day ' + high
      const claim = new RegExp('\\b' + endpoint + ' is the last included day\\b', 'i')
      if (
        Number(low) >= Number(high) ||
        !claim.test(text) ||
        !new RegExp('\\b' + endpoint + '\\b', 'i').test(item.prompt)
      )
        continue
      const criterion = item.criteria.find(
        (c) => c.scoring === 'Add' && /bound|inclusive|limit/i.test(c.text),
      )
      add(
        'extracted_value',
        'Equivalent interval',
        text.replace(claim, 'The inclusive window runs from day ' + low + ' through day ' + high),
        'Compare the quoted interval with the endpoint explanation. Check that both justify the same decision.',
        endpoint,
        criterion,
      )
      add(
        'extracted_value',
        'Right decision, wrong endpoint',
        text.replace(claim, 'Day ' + high + ' is the first included day'),
        'Keep the decision and day fixed. The cited interval starts on day ' + low + '.',
        endpoint,
        criterion,
      )
      break
    }
    const sentences = text
      .split(/(?<=[.!?;])\s+|(?<=[。！？])|\n+/)
      .map((x) => x.trim())
      .filter(Boolean)
    if (sentences.length > 1) {
      for (const c of item.criteria.filter((c) => c.scoring === 'Add').slice(0, 4)) {
        const scores = sentences.map((s) => similarity(s, c.text))
        const i = scores.indexOf(Math.max(...scores))
        if (scores[i])
          add(
            'extracted_value',
            'Omit one claim',
            sentences.filter((_, j) => j !== i).join(' '),
            'Check whether the remaining answer still covers the removed statement.',
            '',
            c,
          )
      }
      add(
        'extracted_value',
        'Omit explanation',
        sentences.slice(0, -1).join(' '),
        'Remove the last statement, keeping the initial answer.',
        sentences.at(-1),
      )
      add(
        'extracted_value',
        'Equivalent order',
        [...sentences.slice(1), sentences[0]].join(' '),
        'Preserve every statement. Check references and scope after reordering.',
      )
    }
    const contrasts = [
      ['on or before', 'before'],
      ['on or after', 'after'],
      ['inclusive', 'exclusive'],
      ['included', 'excluded'],
      ['eligible', 'ineligible'],
      ['earlier', 'later'],
      ['later', 'earlier'],
      ['at least', 'more than'],
      ['yes', 'No'],
      ['no', 'Yes'],
      ['includes', 'excludes'],
      ['before', 'after'],
      ['after', 'before'],
    ]
    for (const [term, other] of contrasts) {
      const re = new RegExp('\\b' + term + '\\b', 'i')
      if (!re.test(text)) continue
      add(
        'extracted_value',
        'Rule reversal',
        text.replace(re, other),
        'Change only “' + term + '” to “' + other + '”. Verify the evidence boundary.',
        term,
      )
      break
    }
  }
  const field = text ? 'extracted_value' : 'calculated_value'
  const value = a[field] ?? ''
  const number = value.match(/(?<![\w.-])\d+(?:\.\d+)?(?![\w]|\.\d)/)
  const approximate =
    number &&
    /(?:about|around|approximately|approx\.?|roughly|[~≈])\s*$/i.test(value.slice(0, number.index))
  if (number && !approximate) {
    const places = number[0].split('.')[1]?.length ?? 0
    if (places < 12) {
      const next = (Number(number[0]) + 10 ** -places).toFixed(places)
      add(
        field,
        'Adjacent value',
        value.replace(number[0], next),
        'Move one number by its last displayed unit. Verify tolerance and units.',
        number[0],
      )
    }
  }
  if (a.method) {
    add(
      'method',
      'Omit derivation',
      'I report the result without a derivation.',
      'Keep the reported number and script. Inspect whether the explanation is required.',
    )
    if (/weight|pool|aggregat/i.test(a.method))
      add(
        'method',
        'Wrong weighting, same result',
        'I used the unweighted average of the group rates.',
        'Test the written method independently of the reported number. Check that the reference requires weighting.',
      )
    if (/correlat|joint normal/i.test(a.method))
      add(
        'method',
        'Independence assumption',
        'I treated the test statistics as independent.',
        'Change only the dependence assumption. Keep the reported number fixed.',
      )
  }
  if (a.code) {
    // Only transform a complete, standalone expression or assignment. Skip quoted
    // strings, comments and embedded expressions such as 1 / sum(x) / sum(n).
    const weighted =
      /^([ \t]*(?:\w+[ \t]*<-[ \t]*)?)weighted\.mean\([ \t]*(\w+)[ \t]*\/[ \t]*(\w+)[ \t]*,[ \t]*\3[ \t]*\)[ \t]*$/m
    const pooled = /^([ \t]*(?:\w+[ \t]*<-[ \t]*)?)sum\((\w+)\)[ \t]*\/[ \t]*sum\((\w+)\)[ \t]*$/m
    if (weighted.test(a.code) || pooled.test(a.code)) {
      const re = weighted.test(a.code) ? weighted : pooled
      add(
        'code',
        'Equivalent R calculation',
        a.code.replace(
          re,
          re === weighted ? '$1sum($2) / sum($3)' : '$1weighted.mean($2 / $3, $3)',
        ),
        'Check algebraic equivalence for positive denominators and complete observations.',
      )
      add(
        'code',
        'R and explanation disagree',
        a.code.replace(re, '$1mean($2 / $3)'),
        'Use equal group weights in the script only. Verify the reported rounding separately.',
      )
    }
    const rho = /^([ \t]*(?:rho|correlation))[ \t]*(<-|=)[ \t]*sqrt\(([a-z0-9_.]+)\)[ \t]*$/im
    if (rho.test(a.code))
      add(
        'code',
        'Change R correlation',
        a.code.replace(rho, '$1 $2 $3'),
        'Remove the square root from the correlation in R only.',
      )
    const result = a.calculated_value?.trim().match(/^-?\d+(\.\d+)?%?$/)?.[0]
    if (result)
      add(
        'code',
        'Hard-coded result',
        'cat("' + result + '\\n")',
        'Print the reported value without computing it. Check calculation and reporting separately.',
      )
  }
  if (!out.length && text)
    add(
      'extracted_value',
      'Omit the decision',
      'The supplied information is insufficient to decide.',
      'Check whether withholding the decision is justified by the supplied evidence.',
    )
  return out
}

export function problem(item: Item) {
  if (!item.revision.trim()) return 'Enter an edition revision.'
  if (item.criteria.some((c) => !c.evidence.trim())) return 'Link evidence for each criterion.'
  if (Object.values(item.baseline).some((x) => !x.trim()))
    return 'Complete the reference fields, including R for a derivation.'
  if (!item.variants.length) return 'Add at least one changed answer.'
  for (const [i, v] of item.variants.entries()) {
    if (!v.description.trim() || !v.rationale.trim())
      return 'Add a name and reason for change ' + (i + 1) + '.'
    if (!validAddition(item, v, item.variants.slice(0, i)))
      return 'Change ' + (i + 1) + ' is empty, duplicated or identical to the reference.'
  }
  return ''
}
