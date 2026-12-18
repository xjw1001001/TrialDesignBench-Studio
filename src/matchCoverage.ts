import type { Mark } from './aiRuns'

type Rule = { title: string; rule: string; scope: string; exceptions: string; evidence: string[] }
type Comparison = {
  draft: Rule & { prompt: string }
  candidates: (Rule & { prompts: string[] })[]
}

// Older Studio sessions can grade rule coverage using the existing judge contract.
// Prior questions, answers and rubric text are unnecessary for this comparison.
const checks = {
  target:
    'The candidate governs at least one statistical decision the draft asks for. A shared topic, population, drug or source passage alone is insufficient.',
  full: 'The candidate alone supports every requested decision under the stated conditions, scope and exceptions, without a new rule or conflicting evidence. Different hypothetical inputs are allowed.',
  part: 'The draft asks for multiple independent statistical decisions and this candidate fully resolves a proper subset of them. A missing exception or missing evidence for a single decision does not qualify.',
}
const questionId = (i: number) => 'P-' + String(i + 1).padStart(3, '0')

function checkCount(count: number) {
  if (!Number.isInteger(count) || count < 1 || count > 6)
    throw Error('Compare one to six decisions at a time.')
}

function fields({ title, rule, scope, exceptions, evidence }: Rule) {
  return { title, rule, scope, exceptions, evidence }
}

export function coveragePayload({ draft, candidates }: Comparison) {
  checkCount(candidates.length)
  if (!draft.prompt.trim()) throw Error('Enter a question before comparing decisions.')
  const prompt =
    'Does the candidate decision cover this draft? ' +
    JSON.stringify({ ...fields(draft), prompt: draft.prompt })
  return {
    questions: candidates.map((candidate, i) => {
      const id = questionId(i)
      const answer = JSON.stringify(fields(candidate))
      if (prompt.length > 16_000 || answer.length > 16_000)
        throw Error('Shorten the material for the coverage check or choose a decision manually.')
      return {
        id,
        prompt,
        answer,
        code: '',
        criteria: Object.entries(checks).map(([key, text]) => ({
          id: id + '/' + key,
          text,
          dimension: '',
        })),
      }
    }),
  }
}

type Suggestion = {
  kind: 'existing' | 'extend' | 'multiple' | 'new'
  confidence: 'strong' | 'possible' | 'low'
  indices: number[]
  reason: string
  duplicates: []
}

export function coverageResult({ verdicts }: { verdicts: Mark[] }, count: number): Suggestion {
  checkCount(count)
  const results = new Map(verdicts.map((row) => [row.id, row]))
  const invalid =
    'The coverage check returned inconsistent verdicts. Review the decisions manually.'
  if (results.size !== count * Object.keys(checks).length || results.size !== verdicts.length)
    throw Error(invalid)
  const full: number[] = [],
    parts: number[] = [],
    related: number[] = []
  let uncertain = false
  function mark(index: number, key: keyof typeof checks) {
    const row = results.get(questionId(index) + '/' + key)
    if (!row || !['pass', 'fail', 'unclear'].includes(row.verdict) || !row.rationale.trim())
      throw Error(invalid)
    return row
  }
  for (let i = 0; i < count; i++) {
    const target = mark(i, 'target').verdict
    const all = mark(i, 'full').verdict
    const some = mark(i, 'part').verdict
    if ([target, all, some].includes('unclear')) uncertain = true
    if (target !== 'pass') {
      if (all === 'pass' || some === 'pass') uncertain = true
      continue
    }
    if (all === 'pass' && some === 'fail') full.push(i)
    else if (some === 'pass' && all === 'fail') parts.push(i)
    else if (all === 'fail' && some === 'fail') related.push(i)
    else uncertain = true
  }
  if (full.length) {
    const reason =
      full.length > 1
        ? 'Several decisions may cover the entire question. Compare them before choosing one.'
        : mark(full[0], 'full').rationale
    return {
      kind: 'existing',
      confidence: full.length === 1 && !uncertain ? 'strong' : 'possible',
      indices: [full[0]],
      reason,
      duplicates: [],
    }
  }
  if (parts.length > 1)
    return {
      kind: 'multiple',
      confidence: 'possible',
      indices: parts,
      duplicates: [],
      reason:
        'Several decisions cover parts of the question. Verify that the links cover distinct requirements.',
    }
  const index = parts[0] ?? related[0]
  if (index !== undefined)
    return {
      kind: 'extend',
      confidence: 'possible',
      indices: [index],
      duplicates: [],
      reason: mark(index, 'full').rationale,
    }
  return {
    kind: 'new',
    confidence: uncertain ? 'low' : 'possible',
    indices: [],
    duplicates: [],
    reason: uncertain
      ? 'Coverage is uncertain. Check the existing decisions before creating one.'
      : 'None of the compared decisions covers the requested statistical judgment.',
  }
}
