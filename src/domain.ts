import type { Content, Criterion, Decision, Question, Trial } from './types'
import { scoringVersion } from './scoringVersion'

export const seedRules = {
  pfs: 'Censor primary PFS at the last adequate tumor assessment on or before the start of new anticancer therapy.',
  teae: 'Record and list drug-related SAEs. After the ordinary window, include only immune-mediated events within 90 days of the last dose in TEAE summaries.',
  missed:
    'After two or more consecutive missed disease assessments, count documented progression or death as an event in the primary PFS analysis and sensitivity analysis 2. Sensitivity analysis 1 censors at the last assessment before the missed visits.',
} as const

export const derivationDimensions = ['Inputs used', 'Method', 'Calculated value']
const dimensions = derivationDimensions
const elements = [
  'Hypotheses/Endpoints',
  'Multiplicity control',
  'Sample size and power',
  'Interim analyses',
  'Others',
]

export const categoryElements: Record<string, string> = {
  Endpoints: 'Hypotheses/Endpoints',
  Safety: 'Safety',
  'Analysis populations': 'Analysis populations',
  'Interim analyses': 'Interim analyses',
  Multiplicity: 'Multiplicity control',
  'Sample size': 'Sample size and power',
  Other: 'Others',
}

export function defaultDesignElement(category: string) {
  const key = category.trim()
  return Object.hasOwn(categoryElements, key) ? categoryElements[key] : key || 'Others'
}

const standardElement = (value: string) =>
  elements.find((item) => item.toLowerCase() === value.trim().toLowerCase())

/**
 * Studio stores a single element string. Older drafts can contain just
 * "Others". Show the same category fallback in the editor and in exports
 * without rewriting saved revisions. An explicitly cleared field stays blank.
 */
export function designElementFields(element: string, category: string) {
  const standard = standardElement(element)
  const fallback = /^(others?)$/i.test(category.trim()) ? '' : category.trim()
  return {
    design_element: standard ?? 'Others',
    design_element_other: standard === 'Others' ? fallback : standard ? '' : element.trim(),
  }
}

function criterion(text: string, dimension = ''): Criterion {
  return { id: crypto.randomUUID(), text, dimension, importance: 'High', scoring: 'Add' }
}

function extraction(label: string, element: string, prompt: string, answers: string[]): Question {
  return {
    id: crypto.randomUUID(),
    kind: 'extraction_only',
    label,
    element,
    prompt,
    criteria: answers.map((s) => criterion(s)),
  }
}

function calculation(
  label: string,
  element: string,
  prompt: string,
  answers: [string, string, string],
): Question {
  return {
    id: crypto.randomUUID(),
    kind: 'derivation_required',
    label,
    element,
    prompt,
    criteria: answers.map((s, i) => criterion(s, dimensions[i])),
  }
}

function pfsQuestions() {
  const element = 'Primary PFS'
  const caseQuestion = (sameDay: boolean) => {
    const scans = sameDay ? 'days 42 and 60' : 'day 42'
    return calculation(
      sameDay ? 'Same-day scan' : 'New therapy',
      element,
      `Assume adequate baseline imaging and no competing censoring rule. Adequate stable scans are available only on study ${scans}. New anticancer therapy starts on day 60. Progression is documented on day 84. Calculate the primary PFS analysis day in R, classify the outcome as event or censoring, and justify your choice.`,
      [
        `Uses imaging on ${scans}, treatment on day 60 and later progression on day 84.`,
        'Selects the latest adequate assessment on or before treatment initiation, consistent with the R calculation.',
        `Reports censoring on study day ${sameDay ? 60 : 42}.`,
      ],
    )
  }
  return [
    extraction(
      'Censoring rule',
      element,
      'When new anticancer therapy precedes progression or death, what primary PFS censoring rule applies given adequate baseline imaging and no competing rule? Which scan dates qualify?',
      [
        'Specifies censoring when new treatment precedes progression or death.',
        'Selects the latest eligible adequate tumor assessment.',
        'Includes an adequate stable scan on the start date of the new therapy.',
      ],
    ),
    caseQuestion(false),
    caseQuestion(true),
  ]
}

function teaeQuestions() {
  const element = 'AE summaries'
  const caseQuestion = (immune: boolean) => {
    const status = immune ? 'immune-mediated' : 'non-immune-mediated'
    return calculation(
      immune ? 'Immune-mediated SAE' : 'Non-immune SAE',
      element,
      `Last dose and discontinuation occur on day 100. A new anticancer therapy begins on day 115. A new ${status}, study-drug-related SAE begins on day 160 while the patient remains alive and in follow-up. Use R to calculate elapsed days since the last dose. Determine recording, listing and TEAE summary eligibility.`,
      [
        `Uses days 100, 115 and 160, ongoing follow-up and the ${status} classification.`,
        'Separates the recording obligation from the TEAE rule and implements the applicable time comparison in R.',
        `Reports 60 elapsed days, records and lists the SAE, and ${immune ? 'includes it in' : 'excludes it from'} the TEAE summary.`,
      ],
    )
  }
  return [
    extraction(
      'Recording and analysis',
      element,
      'How do recording, listing and TEAE summary eligibility differ for study-drug-related SAEs after discontinuation? Include the immune-mediated exception.',
      [
        'Records study-drug-related SAEs until death or loss to follow-up, whichever comes first. Lists all recorded AEs.',
        'Ends ordinary eligibility at the earlier of 30 days after discontinuation or new anticancer therapy. Seriousness alone does not extend eligibility.',
        'Includes immune-mediated events through 90 days after the last dose even if new therapy begins.',
      ],
    ),
    caseQuestion(true),
    caseQuestion(false),
  ]
}

function missedQuestions() {
  const element = 'PFS censoring'
  const caseQuestion = (two: boolean) =>
    calculation(
      two ? 'Two missed visits' : 'One missed visit',
      element,
      `Assume adequate baseline imaging, no new treatment and no competing censoring rule. A stable scan is obtained on day 42. The scheduled assessment on day 84 is ${two ? 'missed' : 'completed and stable'}. The next scheduled assessment on day 147 is missed. Progression is documented on day 210. Apply Table 11 in R and report the day and event status for the primary PFS analysis and each sensitivity analysis.`,
      [
        `Uses the last stable scan on day ${two ? 42 : 84}, ${two ? 'two consecutive missed assessments' : 'one missed assessment'} and documented progression on day 210.`,
        'Applies the threshold of at least two consecutive missed disease assessments to sensitivity analysis 1 only, consistent with the R calculation.',
        two
          ? 'Counts progression on day 210 for primary PFS and sensitivity analysis 2. Sensitivity analysis 1 censors on day 42.'
          : 'Counts progression on day 210 in all three analyses.',
      ],
    )
  return [
    extraction(
      'Missed assessments',
      element,
      'Under Table 11, how does the number of consecutive missed disease assessments affect PFS when progression or death is later documented? Compare the primary analysis with sensitivity analyses 1 and 2.',
      [
        'Counts documented progression or death as an event in primary PFS and sensitivity analysis 2, even after two or more consecutive missed assessments.',
        'In sensitivity analysis 1, censors at the last assessment before two or more consecutive missed assessments.',
        'Counts documented progression or death as an event after at most one missed assessment in all three analyses.',
      ],
    ),
    caseQuestion(false),
    caseQuestion(true),
  ]
}

function gapQuestions() {
  const label = 'Missed tumor assessments'
  const gap = (late: boolean) => {
    const day = late ? 134 : 133
    return calculation(
      late ? 'Beyond the threshold' : 'At the threshold',
      label,
      `Assume adequate baseline imaging and no new treatment, progression or competing rule. The last adequate stable assessment was on day 42. Death occurs on day ${day}, within the first six months. Calculate the elapsed time in R and specify the primary PFS outcome and analysis day.`,
      [
        `Uses day 42 and day ${day} with the first-six-month threshold of 13 weeks.`,
        'Computes elapsed days by subtraction and applies the strict greater-than comparison to 91 days in R.',
        late
          ? 'The gap is 92 days. Censor on day 42.'
          : 'The gap is exactly 91 days. Count death as an event on day 133.',
      ],
    )
  }
  return [
    extraction(
      'Missed-visit threshold',
      label,
      'Under the SAP, what gap counts as more than one missed assessment? Compare primary PFS with sensitivity analysis 2 when the gap exceeds that threshold and no competing rule applies.',
      [
        'Requires a gap longer than 13 weeks during the first six months and longer than 19 weeks thereafter.',
        'Censors primary PFS at the last adequate assessment before the missed visits.',
        'Counts the subsequent documented progression or death as an event in sensitivity analysis 2.',
      ],
    ),
    gap(false),
    gap(true),
  ]
}

function fractionQuestions() {
  const fraction = (endpoint: string, first: number, final: number) => {
    const target = (first / final).toFixed(4)
    return calculation(
      `${endpoint} information fraction`,
      'Interim analyses',
      `Use planned event counts to approximate the ${endpoint} information fraction at IA1. Provide an R calculation and report the fraction on the 0–1 scale to four decimal places.`,
      [
        `Identifies the planned IA1 count of ${first} and final ${endpoint} target of ${final}.`,
        'Divides the IA1 count by the final count for the same endpoint in R, rounding only at the end.',
        `Reports a fraction rounding to ${target} at four decimal places.`,
      ],
    )
  }
  return [
    extraction(
      'Planned event counts',
      'Interim analyses',
      'What are the planned first-look and final event counts for progression-free survival and overall survival in Tables 15 and 16?',
      ['Reports 370 and 468 for PFS.', 'Reports 242 and 416 for OS.'],
    ),
    fraction('PFS', 370, 468),
    fraction('OS', 242, 416),
  ]
}

interface RuleTemplate {
  trial: string
  section: string
  draft: Omit<Content, 'evidence' | 'questions'>
  questions: () => Question[]
}

// These suggestions are tied to selected passages in the bundled public documents.
// A replacement source or arbitrary PDF must not inherit them by matching the title.
const templates: RuleTemplate[] = [
  {
    trial: 'bgb',
    section: 'pfs',
    questions: pfsQuestions,
    draft: {
      title: 'Primary PFS censoring at new therapy',
      category: 'Endpoints',
      scope:
        'Primary PFS with adequate baseline imaging, an eligible scan and no competing rule. New therapy starts before progression or death.',
      rule: seedRules.pfs,
      exceptions:
        'An adequate stable scan on the start date qualifies. Sensitivity analysis 1 ignores new therapy.',
    },
  },
  {
    trial: 'bgb',
    section: 'teae',
    questions: teaeQuestions,
    draft: {
      title: 'TEAE reporting after discontinuation',
      category: 'Safety',
      scope:
        'A new study-drug-related SAE occurs after the last dose in a participant still under follow-up. Use sections 2.2 and 6.5.2 together.',
      rule: seedRules.teae,
      exceptions:
        'The ordinary window ends at the earlier of 30 days after discontinuation or new therapy. Immune-mediated events retain the 90-day window regardless of new therapy.',
    },
  },
  {
    trial: 'bgb',
    section: 'missed',
    questions: gapQuestions,
    draft: {
      title: 'Elapsed time after missed tumor assessments',
      category: 'Endpoints',
      scope:
        'Progression or death after the last adequate assessment, with no new treatment or competing censoring rule.',
      rule: 'Censor primary PFS at the last adequate assessment if the gap exceeds 13 weeks in the first six months or 19 weeks thereafter.',
      exceptions:
        'Equality does not exceed the threshold. Sensitivity analysis 2 counts the event even if the gap exceeds it.',
    },
  },
  {
    trial: 'bgb',
    section: 'methods',
    draft: {
      title: 'Stratification in the PFS analysis',
      category: 'Endpoints',
      scope:
        'Primary analysis of progression-free survival stratified by baseline ECOG performance status and investigator choice of chemotherapy.',
      rule: 'Use a stratified log-rank test and a stratified Cox model.',
      exceptions: 'Sensitivity analyses use the ITT population only.',
    },
    questions: () => [
      extraction(
        'PFS stratification',
        'Hypotheses/Endpoints',
        'For the main PFS analysis, identify the test used to compare groups, the model used to estimate the hazard ratio, and the stratification factors.',
        [
          'Identifies a one-sided stratified log-rank test.',
          'Uses a stratified Cox model for the treatment hazard ratio.',
          'Identifies baseline ECOG performance status and the chemotherapy option selected by the investigator.',
        ],
      ),
    ],
  },
  {
    trial: 'bgb',
    section: 'followup',
    draft: {
      title: 'Recording serious events after treatment',
      category: 'Safety',
      scope: 'Study-drug-related serious adverse events after discontinuation.',
      rule: 'Continue recording study-drug-related SAEs until death or loss to follow-up, whichever comes first.',
      exceptions: 'Recording an SAE does not automatically place it in the TEAE summary.',
    },
    questions: () => [
      extraction(
        'Recording window',
        'Safety',
        'When does the obligation to record study-drug-related SAEs end after discontinuation? Does recording alone determine TEAE summary eligibility?',
        [
          'Continues recording until the earlier of death or loss to follow-up.',
          'Requires separate assessment of the TEAE eligibility window.',
        ],
      ),
    ],
  },
  {
    trial: 'kn189',
    section: 'kn-pfs',
    questions: missedQuestions,
    draft: {
      title: 'PFS after missed assessments',
      category: 'Endpoints',
      scope:
        'Primary and sensitivity analyses in Table 11 when progression or death is documented after missed disease assessments and no competing rule applies.',
      rule: seedRules.missed,
      exceptions:
        'With no more than one missed assessment, all three analyses count the documented event.',
    },
  },
  {
    trial: 'kn189',
    section: 'kn-ia2',
    draft: {
      title: 'Second interim analysis timing',
      category: 'Interim analyses',
      scope: 'The planned second interim analysis for KEYNOTE-189.',
      rule: 'Plan the second interim analysis at approximately 468 PFS events. This is the final PFS analysis and an interim OS analysis.',
      exceptions: 'The projected 332 deaths are not an independent trigger.',
    },
    questions: () => [
      extraction(
        'Second interim analysis',
        'Interim analyses',
        'What triggers the second interim analysis? State how the planned number of deaths is used and whether each survival endpoint is at an interim or final analysis.',
        [
          'Identifies approximately 468 PFS events as the timing driver.',
          'Treats approximately 332 deaths as a projection at this look, without requiring a second trigger.',
          'Identifies IA2 as final for PFS and interim for OS.',
        ],
      ),
    ],
  },
  {
    trial: 'kn189',
    section: 'kn-info',
    questions: fractionQuestions,
    draft: {
      title: 'Information fractions at IA1',
      category: 'Interim analyses',
      scope:
        'Planned event-count approximations from Tables 15 and 16 for the first look in KEYNOTE-189.',
      rule: 'Divide the planned first-look event count by the final planned count for the same endpoint. Use 370 of 468 for PFS and 242 of 416 for OS.',
      exceptions:
        'Preserve the original counts until rounding. The planned counts do not represent actual accrued information.',
    },
  },
  {
    trial: 'kn189',
    section: 'kn-pop',
    draft: {
      title: 'Treatment assignment for safety',
      category: 'Analysis populations',
      scope:
        'Safety analysis of randomized participants in the global study when a dosing error occurs.',
      rule: 'Include participants who received at least one dose. Group them by the treatment received, applying the protocol exception.',
      exceptions:
        'If only one cycle was incorrect, keep the correct group and describe any events during that cycle in a narrative.',
    },
    questions: () => [
      extraction(
        'Safety population',
        'Analysis populations',
        'Who enters the safety analysis in the global study? Compare treatment assignment for a dosing error that lasts one cycle versus one that lasts the entire treatment period.',
        [
          'Includes randomized participants given at least one dose.',
          'Uses actual treatment when the wrong treatment was received throughout.',
          'Keeps the correct group for a single incorrect cycle with all other cycles correct, and narrates events during that cycle.',
        ],
      ),
    ],
  },
  {
    trial: 'kn189',
    section: 'kn-alpha',
    draft: {
      title: 'Alpha allocation and response-rate testing',
      category: 'Multiplicity',
      scope:
        'One-sided testing for PFS, OS and objective response rate (ORR) under the planned multiplicity strategy.',
      rule: 'Initially allocate 0.0095 to PFS and 0.0155 to OS. Rejecting one primary null can raise the other endpoint’s alpha to 0.025. Both must be rejected for ORR to receive 0.025.',
      exceptions:
        'If OS is not significant at IA1 and both primary hypotheses are rejected later, compare the IA1 ORR p-value with 0.025.',
    },
    questions: () => [
      extraction(
        'Alpha reallocation',
        'Multiplicity control',
        'State the initial one-sided PFS and OS allocations, how rejection of one primary hypothesis affects the other, and when the IA1 ORR p-value may be tested.',
        [
          'Allocates 0.0095 to PFS and 0.0155 to OS initially.',
          'Allows 0.025 for the remaining primary endpoint after rejection of the other.',
          'Allocates 0.025 to ORR once both primary nulls are rejected, with the IA1 ORR p-value evaluated later if OS was not significant at IA1.',
        ],
      ),
    ],
  },
]

/** Return a fresh, editable proposal only for a known bundled source section. */
export function suggestRule(trialId: string, sectionId: string): Content | null {
  const template = templates.find((t) => t.trial === trialId && t.section === sectionId)
  return template ? { ...template.draft, evidence: [], questions: [] } : null
}

/** Prewritten synthetic examples are limited to the exact starter decisions. */
export function generateQuestions(d: Content): Question[] {
  const title = d.title.trim()
  const rule = d.rule.trim()
  const trialId = 'trialId' in d ? d.trialId : undefined
  const template = templates.find(
    (t) => (!trialId || t.trial === trialId) && t.draft.title === title && t.draft.rule === rule,
  )
  if (template) return template.questions()
  if (!title || !rule) throw new Error('Enter the decision title and rule before generating questions.')
  const answers = [`States the decision rule accurately. ${rule}`]
  if (d.scope.trim()) answers.push(`Identifies the applicable setting. ${d.scope.trim()}`)
  if (d.exceptions.trim())
    answers.push(`Addresses the stated limits or exceptions. ${d.exceptions.trim()}`)
  return [
    extraction(
      'Decision rule',
      defaultDesignElement(d.category),
      `Using the supplied study document, identify the rule governing “${title}”. Explain when the rule applies${d.exceptions.trim() ? ' and describe its limits or exceptions' : ''}.`,
      answers,
    ),
  ]
}

export function validateDecision(d: Content): string[] {
  const errors: string[] = []
  if (!d.title.trim()) errors.push('Add a decision title.')
  if (!d.rule.trim()) errors.push('Describe the decision rule.')
  if (!d.scope.trim()) errors.push('Define when the rule applies.')
  if (!d.evidence.length || d.evidence.some((e) => !e.sectionId.trim() || !e.quote.trim()))
    errors.push('Link supporting text from the source document.')
  if (!d.questions.length) errors.push('Add at least one question.')
  const promptKeys = new Set<string>()
  d.questions.forEach((q, i) => {
    const promptKey = q.prompt.trim().replace(/\s+/g, ' ').toLowerCase()
    if (promptKey && promptKeys.has(promptKey))
      errors.push(`Question ${i + 1} repeats an earlier prompt.`)
    promptKeys.add(promptKey)
    const name = `Question ${i + 1}`
    const fields = designElementFields(q.element, d.category)
    if (fields.design_element === 'Others' && !fields.design_element_other)
      errors.push(`${name} needs a specific design element under Others.`)
    if (fields.design_element_other.length > 512)
      errors.push(`${name} needs a design element of at most 512 characters.`)
    if (q.aiSource && (q.aiSource.evidenceIndex === null || !d.evidence[q.aiSource.evidenceIndex]))
      errors.push(`${name} needs its supporting evidence relinked in Questions.`)
    if (!q.prompt.trim()) errors.push(`${name} needs a prompt.`)
    if (!q.criteria.some((c) => c.scoring === 'Add'))
      errors.push(`${name} needs at least one Add criterion.`)
    if (q.criteria.some((c) => c.scoring !== 'Add' && c.scoring !== 'Deduct'))
      errors.push(`${name} contains an unknown scoring rule.`)
    if (scoringVersion() === '1' && q.criteria.some((c) => c.scoring === 'Deduct'))
      errors.push(
        `${name} contains Deduct criteria. Scoring v1 excludes them. Revise or remove them before submission.`,
      )
    if (q.criteria.some((c) => !c.text.trim())) errors.push(`${name} contains an empty criterion.`)
    if (q.kind === 'derivation_required') {
      const missing = dimensions.filter(
        (dim) => !q.criteria.some((c) => c.dimension === dim && c.scoring === 'Add'),
      )
      if (missing.length) errors.push(`${name} needs Add criteria for ${missing.join(', ')}.`)
      if (q.criteria.some((c) => !dimensions.includes(c.dimension)))
        errors.push(`${name} contains an invalid dimension.`)
    }
  })
  return errors
}

export function serializeQuestion(q: Question, i: number, category: string) {
  const dims = q.kind === 'extraction_only' ? [''] : dimensions
  return {
    id: `P-${String(i + 1).padStart(3, '0')}`,
    ...designElementFields(q.element, category),
    question: q.prompt.trim(),
    question_type: q.kind,
    rubrics: dims.map((dimension) => ({
      artifact: 'output.json',
      dimension,
      criteria: q.criteria
        .filter((c) => !dimension || c.dimension === dimension)
        .map((c) => ({
          criterion: c.text.trim(),
          importance: c.importance,
          scoring: c.scoring,
        })),
    })),
  }
}

export function makeIntake(trial: Trial, decisions: Decision[], username: string) {
  const selected = decisions.filter((d) => d.status === 'approved' && d.trialId === trial.id)
  if (!selected.length) throw new Error('Approve a decision for this trial before exporting.')
  for (const d of selected) {
    const errors = validateDecision(d)
    if (errors.length) throw new Error(`${d.title || 'Untitled decision'} — ${errors.join(' ')}`)
  }
  const prompts = selected
    .flatMap((d) => d.questions.map((q) => ({ q, category: d.category })))
    .map(({ q, category }, i) => serializeQuestion(q, i, category))
  const trial_id = normalizeTrialId(trial.doi) || trial.id
  const unique = new Set(prompts.map((p) => p.question.trim().replace(/\s+/g, ' ').toLowerCase()))
  if (unique.size !== prompts.length)
    throw Error(
      'Some questions repeat across this selection. Deselect the duplicate decision or revise its prompts.',
    )
  const submittedAt = new Date().toISOString()
  const version = submittedAt.replace(/[:.]/g, '-')
  const author = username.trim() || 'studio'
  const safe = (s: string) => s.replace(/[^a-z0-9_-]/gi, '_')
  return {
    submissionId: `submissions/${safe(trial_id)}__${safe(author)}/${version}.json`,
    version,
    submittedAt,
    trial_id,
    username: author,
    comparison: { trial_id, username: author, prompts },
  }
}

type Row = Record<string, unknown>
function row(v: unknown): Row {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {}
}
function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

export function normalizeTrialId(s: string) {
  return s
    .trim()
    .toLowerCase()
    .replace(/^(https?:\/\/)?(dx\.)?doi\.org\//, '')
    .replaceAll('/', '_')
}

export function intakeIdentity(input: unknown, trial: Trial) {
  const root = row(input)
  const keys = [text(root.trial_id), text(row(root.comparison).trial_id)].filter(Boolean)
  const known = [trial.id, trial.name, trial.doi].map(normalizeTrialId).filter(Boolean)
  const unique = [...new Set(keys.map(normalizeTrialId))]
  if (unique.length > 1 && !unique.every((key) => known.includes(key)))
    throw Error(
      'This intake contains conflicting trial identifiers. Check its submission and comparison fields.',
    )
  const source = keys[0] || ''
  return { source, mismatch: !!source && !known.includes(normalizeTrialId(source)) }
}

export function scopeChanged(d: Decision) {
  const t = templates.find(
    (t) => t.trial === d.trialId && t.draft.title === d.title.trim() && t.draft.rule === d.rule.trim(),
  )
  return !!t && (t.draft.scope !== d.scope.trim() || t.draft.exceptions !== d.exceptions.trim())
}

/** Import into a draft. New internal IDs keep repeated imports and external prompt IDs distinct. */
export function parseIntake(input: unknown): Question[] {
  const root = row(input)
  const prompts = Array.isArray(input) ? input : (root.prompts ?? row(root.comparison).prompts)
  if (!Array.isArray(prompts) || !prompts.length)
    throw new Error('Choose a TrialDesignBench JSON submission or a non-empty prompts array.')
  return prompts.map((entry, index) => {
    const p = row(entry)
    const prompt = text(p.question)
    const name = `Question ${index + 1}`
    if (!prompt) throw new Error(`${name} has no question text.`)
    const kind = text(p.question_type).toLowerCase()
    if (kind !== 'derivation_required' && kind !== 'extraction_only')
      throw new Error(`${name} has an unsupported question type.`)
    if (p.rubrics != null && !Array.isArray(p.rubrics)) throw new Error(`${name} has malformed rubrics.`)
    const criteria: Criterion[] = []
    for (const block of p.rubrics ?? []) {
      const group = row(block)
      if (!Array.isArray(group.criteria)) throw new Error(`${name} has malformed rubric criteria.`)
      if (group.artifact && group.artifact !== 'output.json')
        throw new Error(
          `${name} requires an unsupported artifact. Only output.json rubrics are supported.`,
        )
      const dim = text(group.dimension).toLowerCase().replaceAll('_', ' ')
      const dimension = kind === 'extraction_only' ? '' : dimensions.find((s) => s.toLowerCase() === dim)
      if (dimension === undefined) throw new Error(`${name} has an unsupported rubric dimension.`)
      for (const raw of group.criteria) {
        const c = row(raw)
        const importance = (['High', 'Medium', 'Low'] as const).find(
          (v) => v.toLowerCase() === text(c.importance ?? 'Medium').toLowerCase(),
        )
        const scoring = (['Add', 'Deduct'] as const).find(
          (v) => v.toLowerCase() === text(c.scoring ?? 'Add').toLowerCase(),
        )
        if (!importance || !scoring || !text(c.criterion))
          throw new Error(`${name} has an invalid scoring rule, importance or criterion text.`)
        criteria.push({ ...criterion(text(c.criterion), dimension), importance, scoring })
      }
    }
    const rawElement = text(p.design_element)
    const element = standardElement(rawElement) ?? rawElement
    return {
      id: crypto.randomUUID(),
      label: text(p.id) || name,
      prompt,
      kind,
      criteria,
      element: (element === 'Others' ? text(p.design_element_other) : '') || element || 'Others',
    }
  })
}
