import type { Content, Criterion, DraftSource, Evidence, Question, Section, Trial } from './types'
import { matchRange } from './search'

export type Difficulty = 'hard' | 'standard'
export const defaultDifficulty: Difficulty = 'hard'
export const difficultyLabel = (level: Difficulty) => (level === 'hard' ? 'Hard' : 'Standard')

export const singleLine = (s: string) => s.trim().replace(/\s+/g, ' ')
export function sectionName(t: Trial, id: string) {
  return t.sections.find((s) => s.id === id)?.title ?? t.workflowProtocol?.sections.find(s=>s.id===id)?.title ?? 'PDF page ' + id.replace('page-', '')
}
export function firstReadable(sections: Section[]) {
  return sections.find((s) => s.text.trim()) || sections[0]
}
export function mergeQuotes(current: Evidence[], more: Evidence[]) {
  const list = current.slice()
  for (const e of more)
    if (e.quote.trim() && !list.some((x) => x.sectionId === e.sectionId && x.quote === e.quote))
      list.push(e)
  return list
}
export function resultSnippet(section: Section, query: string) {
  const text = singleLine(section.text)
  const index = Math.max(0, text.toLowerCase().indexOf(singleLine(query).toLowerCase()))
  const start = Math.max(0, index - 48),
    end = Math.min(text.length, index + 100)
  return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
}

// Match numbered section headings in the source, avoiding page numbers and dot-leader TOC entries.
export function headings(sections: Section[]) {
  const list: { section: Section; quote: string }[] = []
  for (const section of sections) {
    for (const line of section.text.split(/\r?\n/)) {
      const s = line.trim()
      if (
        s.length < 100 &&
        /^\d{1,2}(?:\.\d{1,2}){0,4}\.?\s+[A-Z][a-zA-Z]/.test(s) &&
        !/\.{3}|\.?\s+\d{1,3}$/.test(s)
      )
        list.push({ section, quote: s })
    }
  }
  return list
}

const common = new Set(
  'this that with patients patient will their they when were have been what according analysis study should these only which some data identify primary question each from treatment using answer criteria rule placebo received your trial into after following explain trial group assigned assignment section design rationale prompt efficacy'.split(
    ' ',
  ),
)
// Local retrieval returns candidates, never evidence until the author adds one.
export function findPassages(sections: Section[], input: string) {
  const translations = [
    ['安全', 'safety'],
    ['错药', 'incorrect'],
    ['用药错误', 'incorrect'],
    ['疗效', 'efficacy fas'],
    ['期中', 'interim'],
    ['中期', 'interim'],
    ['样本量', 'sample size power'],
    ['随机', 'randomized'],
    ['终点', 'endpoint'],
    ['删失', 'censor'],
    ['多重', 'multiplicity'],
    ['缺失', 'missing'],
  ]
  input +=
    ' ' +
    translations
      .filter(([zh]) => input.includes(zh))
      .map(([, en]) => en)
      .join(' ')
  const words = Array.from(
    new Set(
      input
        .toLowerCase()
        .match(/\b[a-z]{4,}\b|\b(?:itt|pfs|fas|os|sap|sae|hr)\b|\b\d{1,2}(?:\.\d{1,2})+\b/g) || [],
    ),
  )
    .filter((w) => !common.has(w))
    .slice(0, 50)
  const terms = words.length
    ? words
    : singleLine(input)
        .toLowerCase()
        .split(' ')
        .filter((w) => w.length >= 4)
        .slice(0, 12)
  if (!terms.length) return []
  return sections
    .map((s) => {
      const hay = s.text.toLowerCase()
      let score = 0,
        at = 0,
        best = 0
      for (const w of terms) {
        const i = /^\d+(?:\.\d+)*$/.test(w)
          ? hay.search(new RegExp('(?<![\\d.])' + w.replaceAll('.', '\\.') + '(?!\\d|\\.\\d)'))
          : /^[a-z]{2,3}$/.test(w)
            ? hay.search(new RegExp('\\b' + w + '\\b'))
            : hay.indexOf(w)
        if (i < 0) continue
        const weight = /^\d/.test(w) ? 8 : w.length > 6 ? 3 : 1
        score += weight
        if (weight > best) {
          at = i
          best = weight
        }
      }
      const a = at < 500 ? 0 : at - 390
      const quote = s.text.slice(a, a + 1650).trim()
      if ((s.text.match(/\.{5}/g)?.length || 0) > 4) score *= 0.3
      return { score, sectionId: s.id, quote }
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ sectionId, quote }) => ({ sectionId, quote }))
}

// Topic labels come from actual headings. Suggestions are navigation aids, never accepted rules.
export function sourceTopics(t: Trial) {
  const all = t.sourceUrl
    ? t.sections.map((section) => ({ section, quote: section.title }))
    : headings(t.sections)
  const topics: { label: string; idea: string; evidence: Evidence }[] = []
  for (const [pattern, idea] of [
    [
      /analysis set|analysis population/i,
      'How is treatment group assignment determined for this population? Include an edge case.',
    ],
    [
      /interim|early stopping/i,
      'When does the interim analysis occur, and what decisions are permitted?',
    ],
    [
      /sample size|statistical power/i,
      'Which assumptions determine the sample size? Ask for a reproducible calculation if supported.',
    ],
    [
      /multiplicity|multiple testing/i,
      'Which hypotheses can be tested, and how is the type I error controlled?',
    ],
    [/censor|missing data/i, 'Test how the specified rule handles a boundary case.'],
    [
      /primary (outcome|endpoint|variable|analysis)|^primary pfs/i,
      'Test the definition of the primary outcome using a concrete participant scenario.',
    ],
  ] as const) {
    const found = all.find(
      (h) =>
        pattern.test(h.quote) && h.section.text.trim() && !topics.some((x) => x.label === h.quote),
    )
    if (!found) continue
    const { section, quote } = found
    const start = Math.max(0, section.text.indexOf(quote))
    topics.push({
      label: quote,
      idea,
      evidence: { sectionId: section.id, quote: section.text.slice(start, start + 1900).trim() },
    })
  }
  return topics
}

type ComposeQuestion = Pick<Question, 'label' | 'element' | 'kind' | 'prompt'> & {
  criteria: Pick<Criterion, 'text' | 'importance' | 'dimension'>[]
  evidenceIndex: number
}
type Composition = Pick<Content, 'title' | 'rule' | 'category' | 'scope' | 'exceptions'> & {
  referenceAnswer?: string
  quotes: { sourceIndex: number; quote: string }[]
  question: ComposeQuestion
}
export function fromComposition(
  item: Composition,
  inputs: Evidence[],
  receipt: DraftSource,
): Content {
  const { title, category, scope, rule, exceptions, question: q } = item
  const { id, model, time } = receipt
  const source = { id, model, time }
  const evidence = item.quotes.map(({ sourceIndex, quote }) => {
    const input = inputs[sourceIndex]
    if (!Number.isInteger(sourceIndex) || !input || !quote.trim() || !input.quote.includes(quote))
      throw new Error('This excerpt could not be verified. Check the selected passages.')
    return { sectionId: input.sectionId, quote, aiSource: source }
  })
  if (!Number.isInteger(q.evidenceIndex) || !evidence[q.evidenceIndex])
    throw new Error('The question has no matching source.')
  return {
    title,
    category,
    scope,
    rule,
    exceptions,
    evidence,
    questions: [
      {
        id: crypto.randomUUID(),
        label: q.label,
        kind: q.kind,
        prompt: q.prompt,
        ...(item.referenceAnswer && { referenceAnswer: item.referenceAnswer }),
        element: q.element,
        aiSource: { ...source, evidenceIndex: q.evidenceIndex },
        criteria: q.criteria.map((c) => ({ ...c, id: crypto.randomUUID(), scoring: 'Add' })),
      },
    ],
  }
}

// Only offer the worked example when both rules occur in this actual SAP, including the continuation.
export function dapaPassages(t: Trial): Evidence[] {
  if (!/dapa[- ]?hf|10\.1056[\/_]nejmoa1911303/i.test(t.name + ' ' + t.doi)) return []
  const i = t.sections.findIndex(
    (s) =>
      matchRange(s.text, '2.1.1 Full analysis set') &&
      matchRange(s.text, 'irrespective of the treatment actually received') &&
      matchRange(s.text, 'Patients who got both incorrect and correct treatment'),
  )
  if (i < 0) return []
  const first = t.sections[i],
    next = t.sections[i + 1]
  const start = matchRange(first.text, '2.1.1 Full analysis set')![0]
  const split = matchRange(first.text, '2.1.2 Safety analysis set')?.[0]
  if (
    !split ||
    split <= start ||
    !next ||
    !matchRange(
      first.text.slice(start, split),
      'Patients will be analysed according to their randomized IP assignment, irrespective of the treatment actually received',
    )
  )
    return []
  const end = matchRange(
    next.text,
    'randomized treatment. Patients who got only the incorrect treatment will be analyzed according to that treatment.',
  )
  if (
    !end ||
    !matchRange(
      first.text.slice(split),
      'Patients who got both incorrect and correct treatment will be analyzed according to their',
    )
  )
    return []
  return [
    { sectionId: first.id, quote: first.text.slice(start, split).trim() },
    { sectionId: first.id, quote: first.text.slice(split).trim() },
    { sectionId: next.id, quote: next.text.slice(...end) },
  ]
}
export const exampleIdea =
  'Compare efficacy and safety groups for two patients randomized to dapagliflozin. One took only placebo. The other took placebo for a week and then dapagliflozin.'
export function workedExample(evidence: Evidence[]): Content {
  const answers = [
    'Assigns Patient 001 to Dapagliflozin for efficacy analysis.',
    'Assigns Patient 001 to Placebo for safety analysis.',
    'Assigns Patient 002 to Dapagliflozin for efficacy analysis.',
    'Assigns Patient 002 to Dapagliflozin for safety analysis.',
    'Explains the group assignments using SAP sections 2.1.1 and 2.1.2.',
  ]
  return {
    title: 'Treatment groups after a dosing error',
    category: 'Analysis populations',
    rule: 'Use the randomized group for efficacy. For safety, use the treatment received if the patient took only the incorrect treatment.',
    scope:
      'DAPA-HF participants with a known randomized group and a documented history of incorrect study treatment.',
    exceptions: 'For safety, use the randomized group if the participant took both treatments.',
    evidence,
    questions: [
      {
        id: crypto.randomUUID(),
        label: 'Incorrect treatment assignment',
        referenceAnswer:
          'Patient\tTreatment history\tEfficacy\tSafety\n001\tPlacebo only\tDapagliflozin\tPlacebo\n002\tPlacebo then dapagliflozin\tDapagliflozin\tDapagliflozin',
        element: 'Analysis populations',
        kind: 'extraction_only',
        prompt:
          'Two hypothetical DAPA-HF participants were randomized to dapagliflozin. Patient 001 took only placebo throughout the study. Patient 002 took placebo for one week and then dapagliflozin for the rest of the study.\n\nWhich group should each patient be assigned to for primary efficacy and for safety? Explain each choice and cite the relevant SAP sections.',
        criteria: answers.map((text, i) => ({
          id: crypto.randomUUID(),
          text,
          dimension: '',
          importance: i === 4 ? 'Medium' : 'High',
          scoring: 'Add',
        })),
      },
    ],
  }
}
