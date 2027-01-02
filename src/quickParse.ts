import { categoryElements } from './domain'
import { scoringVersion } from './scoringVersion'
import type { Content, Criterion, Importance, Question } from './types'

export type QuickParseResult = Omit<Content, 'evidence' | 'questions'> & {
  question: Question
  answer: string
  warnings: string[]
}

type RubricResult = { criteria: Criterion[]; warnings: string[] }

const fields = {
  title: ['decision title', 'title', '决策标题', '标题'],
  category: ['category', '类别', '分类'],
  rule: ['decision rule', 'rule', 'statistical rule', '决策规则', '规则'],
  scope: ['when it applies', 'scope', 'applies to', '适用条件', '适用范围'],
  exceptions: ['exceptions and missing information', 'exceptions', '例外情况', '例外'],
  label: ['question label', 'label', '题目标签', '问题标签'],
  kind: ['type', 'question type', '题型', '问题类型'],
  element: ['design element', '设计要素'],
  custom: ['design element other', 'specify other', '其他设计要素'],
  prompt: ['prompt shown to the agent', 'prompt', 'question', 'q', '题干', '问题', '题目'],
  answer: [
    'answer',
    'reference answer',
    'correct answer',
    'expected answer',
    'model answer',
    'answer key',
    'reference response',
    'a',
    '答案',
    '参考答案',
    '标准答案',
  ],
  rubric: [
    'scoring rubric',
    'grading rubric',
    'rubric',
    'rubrics',
    'scoring criteria',
    'criteria',
    '评分标准',
    '评分项',
  ],
  skip: [
    'linked evidence',
    'evidence',
    'source',
    'sources',
    'notes',
    '原文',
    '证据',
    '来源',
    '备注',
    'decision 页面',
    'questions 页面',
  ],
}
type Field = keyof typeof fields
const aliases = new Map<string, Field>()
for (const key of Object.keys(fields) as Field[]) {
  for (const name of fields[key]) aliases.set(name, key)
}

// Only strip formatting surrounding a value. Preserve symbols, including inequalities in a SAP.
function clean(s: string) {
  return s
    .trim()
    .replace(/^(\*\*|__|\x60)([\s\S]+)\1$/, '$2')
    .trim()
}

function heading(line: string) {
  const text = line
    .trim()
    .replace(/^#{1,6}\s+/, '')
    .replace(/^(?:\d+[.)、]|[-*])\s+/, '')
  const match = /^([^:：\t]{1,65})(?:[:：\t]\s*(.*))?$/.exec(text)
  if (!match) return
  const label = clean(match[1].replace(/^(\*\*|__)/, '').replace(/(\*\*|__)$/, ''))
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/^(question|q)\s*\d+$/, '$1')
  const key = aliases.get(label)
  if (!key) return
  let value = match[2] ?? ''
  if (/^(\*\*|__)/.test(match[1]) && !/(\*\*|__)$/.test(match[1])) {
    value = value.replace(/^(\*\*|__)\s*/, '')
  }
  return { key, value }
}

function cells(line: string) {
  if (line.includes('\t')) return line.split('\t').map(clean)
  if (!line.includes('|')) return []
  const text = line.trim()
  const body = text.startsWith('|') && text.endsWith('|') ? text.slice(1, -1) : text
  return body.split(/(?<!\\)\|/).map((s) => clean(s.replace(/\\\|/g, '|')))
}

function columns(c: string[]) {
  const names = c.map((s) => s.toLowerCase().replace(/[_-]/g, ' ').trim())
  const find = (pattern: RegExp) => names.findIndex((s) => pattern.test(s))
  const text = find(
    /^(?:criterion(?: text)?|criteria|rubric|scoring criteri(?:on|a)|评分标准|评分项|得分点)$/,
  )
  if (text >= 0) {
    return {
      kind: 'rubric' as const,
      text,
      weight: find(/^(?:importance|weight|points?|priority|重要性|权重|分值)$/),
      scoring: find(/^(?:scoring|scoring type|加减分)$/),
      dim: find(/^(?:dimension|维度)$/),
    }
  }
  const patient = find(/^(?:patient|participant|subject|case|scenario|患者|病人)(?: id|编号)?$/)
  const efficacy = find(/^(?:.*\befficacy\b.*|疗效.*|有效性.*)$/)
  const safety = find(/^(?:.*\bsafety\b.*|安全性.*)$/)
  if (patient >= 0 && efficacy >= 0 && safety >= 0 && efficacy !== safety) {
    const history = find(
      /^(?:treatment history|actual treatment|treatment received|治疗史|用药史)$/,
    )
    return { kind: 'answer' as const, patient, efficacy, safety, history }
  }
}

// Only expose the grid when every non-blank line belongs to one rectangular table.
export function answerGrid(input: string) {
  const rows = input
    .split(/\r?\n/)
    .filter((s) => s.trim())
    .map(cells)
    .filter((row) => !row.length || !row.every((c) => /^:?-+:?$/.test(c)))
  const header = columns(rows[0] || [])
  if (
    header?.kind !== 'answer' ||
    rows.length < 2 ||
    rows.some(
      (r) =>
        r.length !== rows[0].length ||
        !r[header.patient] ||
        !r[header.efficacy] ||
        !r[header.safety],
    )
  )
    return null
  return { rows, patient: header.patient, editable: [header.efficacy, header.safety] }
}

export function assignmentCriterion(patient: string, value: string, label: string) {
  const name = /^\d+$/.test(patient) ? 'Patient ' + patient : patient
  return value.trim()
    ? 'Assigns ' + name + ' to ' + value.trim() + ' for ' + label + ' analysis.'
    : ''
}

const weights: Record<string, Importance> = {
  high: 'High',
  '3': 'High',
  高: 'High',
  medium: 'Medium',
  '2': 'Medium',
  中: 'Medium',
  low: 'Low',
  '1': 'Low',
  低: 'Low',
}
const dimensions = ['Inputs used', 'Method', 'Calculated value']
const normalizeWeight = (s: string) => s.toLowerCase().replace(/\s*(?:points?|pts?\.?|分)$/, '')
const marker = /^(?:[-*+•]\s+|\d+\.\s+|\d+[)、]\s*)/

/** Read independent rubric rows from Markdown, spreadsheet cells or a text list. */
export function parseRubric(input: string): RubricResult {
  const criteria: Criterion[] = []
  const warnings = new Set<string>()
  let table: ReturnType<typeof columns>
  function add(text: string, weight = '', scoring = '', dimension = '') {
    if (!text.trim()) {
      warnings.add('An empty criterion was skipped. Check the pasted rows.')
      return
    }
    const w = normalizeWeight(weight)
    const importance = Object.hasOwn(weights, w) ? weights[w] : 'Medium'
    if (w && !Object.hasOwn(weights, w)) warnings.add('Unrecognized weights defaulted to Medium.')
    if (scoring && !/^(add|deduct)$/i.test(scoring))
      warnings.add('Unrecognized scoring defaulted to Add.')
    const deduct = /^deduct$/i.test(scoring)
    if (deduct && scoringVersion() === '1')
      warnings.add('Deduct is unsupported in scoring v1. Review before submitting.')
    const dim = dimensions.find(
      (d) => d.toLowerCase() === dimension.toLowerCase().replace(/_/g, ' '),
    )
    if (dimension && !dim) warnings.add('Review unrecognized rubric dimensions.')
    criteria.push({
      id: crypto.randomUUID(),
      text: clean(text),
      importance,
      scoring: deduct ? 'Deduct' : 'Add',
      dimension: dim ?? '',
    })
  }
  for (const raw of input.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || /^(?:\x60{3}|~~~|点击|总分|填完|total (?:score|points)\b)/i.test(line)) continue
    const c = cells(raw)
    if (c.length > 1) {
      const header = columns(c)
      if (header) {
        table = header
        continue
      }
      if (c.every((s) => /^:?-+:?$/.test(s))) continue
      if (table?.kind === 'rubric') {
        add(c[table.text] ?? '', c[table.weight], c[table.scoring], c[table.dim])
        continue
      }
      if (table?.kind === 'answer') {
        const patient = c[table.patient]
        if (!patient) {
          warnings.add('An answer row without a patient identifier was skipped.')
          continue
        }
        for (const [label, value] of [
          ['efficacy', c[table.efficacy]],
          ['safety', c[table.safety]],
        ]) {
          if (value) add(assignmentCriterion(patient, value, label), 'High')
          else warnings.add('Some patient assignments are missing. Check the answer table.')
        }
        continue
      }
      // Spreadsheet rows copied without a header. Do not mistake a patient number for a weight.
      if (c.length >= 3 && /^\d+$/.test(c[0])) c.shift()
      const weight = c.find((s) => Object.hasOwn(weights, normalizeWeight(s)))
      const scoring = c.find((s) => /^(add|deduct)$/i.test(s))
      const dim = c.find((s) => dimensions.some((d) => d.toLowerCase() === s.toLowerCase()))
      const text = c.filter((s) => s && s !== weight && s !== scoring && s !== dim)
      if (text.length !== 1)
        warnings.add('Check table columns. Include a Criterion header for scoring rows.')
      add(text.join(' | '), weight, scoring, dim)
      continue
    }
    if (table) {
      warnings.add('Text after the table was not included in the rubric.')
      continue
    }
    const label = heading(line)
    if (label?.key === 'rubric' && !label.value) continue
    const text = clean(label?.key === 'rubric' ? label.value : line.replace(marker, '')).replace(
      /^(\*\*|__)(.{1,24}?)\1(?=\s|[:：])/,
      '$2',
    )
    const scoring = /^(add|deduct)\s*[:：]\s*(.+)$/i.exec(text)
    const prefix =
      /^[[(]?(high|medium|low|[123]\s*(?:points?|pts?)|高|中|低)(?:\s*[,/·]\s*(add|deduct))?(?:[\])]\s*[:：-]?|\s*[:：–—]|\s+-)\s*(.+)$/i.exec(
        text,
      )
    const suffix = /^(.+)[[(](high|medium|low|[123]\s*(?:points?|pts?)|高|中|低)[\])]$/i.exec(text)
    if (scoring) add(scoring[2], '', scoring[1])
    else if (prefix) add(prefix[3], prefix[1], prefix[2])
    else if (suffix) add(suffix[1], suffix[2])
    else add(text)
  }
  return { criteria, warnings: [...warnings] }
}

/** Extract one editable draft locally. Source selections are always supplied by the reader. */
export function quickParse(input: string): QuickParseResult {
  const groups: Partial<Record<Field | 'intro', string[]>> = {}
  const warnings = new Set<string>()
  let active: Field | 'intro' = 'intro'
  let fence = ''
  let assignmentTable = false
  for (const raw of input.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim()
    const delimiter = line.match(/^(\x60{3,}|~{3,})/)?.[1]
    if (delimiter && (!fence || delimiter === fence)) {
      fence = fence ? '' : delimiter
      continue
    }
    const header = columns(cells(raw))
    if (header) {
      active = header.kind
      if (header.kind === 'answer' && header.history >= 0) assignmentTable = true
    } else {
      const h = heading(line)
      if (h && !(fence && active === 'prompt' && !h.value)) {
        if (h.key === 'prompt' && groups.prompt?.some((s) => s.trim())) {
          warnings.add(
            'Multiple prompts found. Check the first question and paste the others separately.',
          )
          break
        }
        active = h.key
        if (active === 'skip' && !/页面$/.test(line)) {
          warnings.add('Check any pasted source notes against the linked evidence.')
        }
        if (h.value) (groups[active] ??= []).push(h.value)
        continue
      }
      if (!fence && /^#{1,6}\s/.test(line)) {
        active = 'skip'
        warnings.add(
          'Unrecognized headings were skipped. Check the preview against the pasted text.',
        )
      }
    }
    if (active !== 'skip') (groups[active] ??= []).push(raw)
  }
  const get = (key: Field | 'intro') => (groups[key] ?? []).join('\n').trim()
  const choice = (key: Field) =>
    clean(
      get(key)
        .split('\n')[0]
        .replace(/^(?:选择|choose|select)\s*/i, ''),
    )
  let prompt = get('prompt') || get('intro')
  if (/^[{[]/.test(prompt) && /"(prompts|rubrics|question_type)"\s*:/.test(prompt)) {
    prompt = ''
    warnings.add('This looks like an intake file. Use Import JSON under Questions.')
  }
  const answer = get('answer')
  const rule = get('rule') || answer
  const title = get('title') || get('label') || prompt.split('\n')[0].slice(0, 96)
  const parsed = parseRubric(get('rubric') || answer)
  parsed.warnings.forEach((w) => warnings.add(w))
  if (!get('rubric') && parsed.criteria.length)
    warnings.add('Check scoring rows created from the answer.')
  if (!prompt) warnings.add('Add a question for the agent.')
  if (!parsed.criteria.length) warnings.add('Add a scoring criterion or paste a rubric.')
  const type = choice('kind').toLowerCase().replace(/_/g, ' ')
  const derivation = /^(?:derivation(?: required| with r)?|推导题)$/.test(type)
  if (type && !derivation && !/^(?:extraction(?: only)?|提取题)$/.test(type)) {
    warnings.add('Unrecognized question type. Check the selected type.')
  }
  const kind =
    derivation || (!type && parsed.criteria.some((c) => c.dimension))
      ? 'derivation_required'
      : 'extraction_only'
  if (kind === 'derivation_required' && parsed.criteria.some((c) => !c.dimension)) {
    warnings.add('Check the scoring dimension for each R criterion.')
  }
  const el = choice('custom') || choice('element').replace(/^others?\s*[:：-]\s*/i, '')
  const cat =
    choice('category') ||
    (assignmentTable && (!el || /^others?$/i.test(el)) ? 'Analysis populations' : '')
  const known = Object.keys(categoryElements).find((k) =>
    [k, categoryElements[k]].some((s) => s.toLowerCase() === (cat || el).toLowerCase()),
  )
  const category = known ?? 'Other'
  if (cat && !known) warnings.add('Check the category. A custom category was mapped to Other.')
  const element = el && !/^others?$/i.test(el) ? el : (!known && cat) || categoryElements[category]
  return {
    title,
    category,
    rule,
    scope: get('scope'),
    exceptions: get('exceptions'),
    answer,
    question: {
      id: crypto.randomUUID(),
      label: get('label') || title,
      kind,
      element,
      prompt,
      criteria: parsed.criteria,
    },
    warnings: [...warnings],
  }
}
