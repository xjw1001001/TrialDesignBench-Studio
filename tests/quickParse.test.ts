import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { validateDecision } from '../src/domain'
import { parseRubric, quickParse } from '../src/quickParse'
import { setScoringVersion } from '../src/scoringVersion'

test('v2 accepts explicit pasted deductions with their original polarity', (t) => {
  t.after(() => setScoringVersion('1'))
  setScoringVersion('2')
  const result = parseRubric('- **Deduct:** Invents a date.\n- **High:** Correct day.')
  assert.deepEqual(result.criteria.map((c) => c.scoring), ['Deduct', 'Add'])
  assert.deepEqual(result.warnings, [])
})

test('one chat response with UI instructions, fenced values and a rubric table yields one editable question', () => {
  const result = quickParse(
    [
      '直接照着下面填，我们把疗效和安全性分析的区别做成一道完整的 benchmark 题。',
      '## 1. Decision 页面',
      '**Decision title**',
      '\x60\x60\x60text',
      'Treatment group assignment',
      '\x60\x60\x60',
      '**Category**',
      '选择 \x60Analysis populations\x60',
      '**Decision rule**',
      '\x60\x60\x60text',
      'Use randomized arms for efficacy. Check both exposures for safety.',
      '\x60\x60\x60',
      '**When it applies**',
      'Patients with at least one dose.',
      '**Exceptions and missing information**',
      'If actual exposure is unknown, check the source.',
      '**Linked evidence**',
      '保留刚才选中的证据，并点击 Create questions。',
      '## 2. Questions 页面',
      '点击 **Add question**。',
      '**Question label**',
      'Incorrect treatment assignment',
      '**Type**',
      '选择 \x60Extraction only\x60',
      '**Design element**',
      '选择 \x60Others\x60',
      '**Prompt shown to the agent**',
      '\x60\x60\x60text',
      'In DAPA-HF, consider two patients.',
      '',
      'Give the assignment for each.',
      '1. Efficacy',
      '2. Safety',
      'Cite the SAP.',
      '\x60\x60\x60',
      '## 3. Scoring rubric',
      '点击 **Add criterion**，总共添加以下五条。Scoring 全部选择 \x60Add\x60。',
      '| # | Importance | Criterion |',
      '|---|---|---|',
      '| 1 | High | Assignment for Patient 001, efficacy. |',
      '| 2 | High | Assignment for Patient 001, safety. |',
      '| 3 | High | Assignment for Patient 002, efficacy. |',
      '| 4 | High | Assignment for Patient 002, safety. |',
      '| 5 | Medium | Explains and cites both relevant sections. |',
      '总分 **14 分**。',
      '填完直接点击 Submit for review。',
      '这道题有意思的地方在于……',
    ].join('\r\n'),
  )
  assert.equal(result.title, 'Treatment group assignment')
  assert.equal(result.category, 'Analysis populations')
  assert.equal(result.rule, 'Use randomized arms for efficacy. Check both exposures for safety.')
  assert.equal(result.scope, 'Patients with at least one dose.')
  assert.equal(result.exceptions, 'If actual exposure is unknown, check the source.')
  assert.equal(result.question.label, 'Incorrect treatment assignment')
  assert.equal(result.question.kind, 'extraction_only')
  assert.equal(result.question.element, 'Analysis populations')
  assert.equal(
    result.question.prompt,
    'In DAPA-HF, consider two patients.\n\nGive the assignment for each.\n1. Efficacy\n2. Safety\nCite the SAP.',
  )
  const rows = result.question.criteria
  assert.deepEqual(
    rows.map((r) => r.importance),
    ['High', 'High', 'High', 'High', 'Medium'],
  )
  assert.equal(rows[4].text, 'Explains and cites both relevant sections.')
  assert.ok(rows.every((r) => r.scoring === 'Add' && r.dimension === ''))
  assert.equal(new Set(rows.map((r) => r.id)).size, 5)
  const decision = {
    ...result,
    questions: [result.question],
    evidence: [{ sectionId: 'page-17', quote: 'Source verified separately.' }],
  }
  assert.deepEqual(validateDecision(decision), [])
})

test('prompt-only text preserves wording and does not invent a rule, answer or scoring rows', () => {
  const prompt = 'Explain why the cut-off was 2.5%.\nDoes p ≤ 0.025 qualify?'
  const result = quickParse(prompt)
  assert.equal(result.question.prompt, prompt)
  assert.equal(result.rule, '')
  assert.equal(result.answer, '')
  assert.deepEqual(result.question.criteria, [])
  assert.match(result.warnings.join(' '), /scoring/)
})

test('labeled inline text keeps the answer private and parses lists with weights', () => {
  const result = quickParse(
    [
      '**Title**: Study cutoff',
      '**Question:** What is the p-value cutoff?',
      'Reference answer: 0.025 (one-sided)',
      'Scoring criteria:',
      '1. High: Reports 0.025.',
      '2. [Medium] Specifies one side.',
      '3. Cites the SAP. (Low)',
      '- (High, Add) Gives the test direction.',
    ].join('\n'),
  )
  assert.equal(result.question.prompt, 'What is the p-value cutoff?')
  assert.equal(result.answer, '0.025 (one-sided)')
  assert.equal(result.rule, result.answer)
  assert.deepEqual(
    result.question.criteria.map(({ text, importance }) => [text, importance]),
    [
      ['Reports 0.025.', 'High'],
      ['Specifies one side.', 'Medium'],
      ['Cites the SAP.', 'Low'],
      ['Gives the test direction.', 'High'],
    ],
  )
})

test('two patient rows become four atomic assignments, ignoring the treatment history column', () => {
  const table = [
    '| Patient | Treatment history | Efficacy | Safety |',
    '|---|---|---|---|',
    '| 001 | Placebo only | Dapagliflozin | Placebo |',
    '| 002 | Placebo → Dapagliflozin | Dapagliflozin | Dapagliflozin |',
  ].join('\n')
  const draft = quickParse('Question: Which group?\n' + table)
  assert.equal(draft.question.prompt, 'Which group?')
  assert.equal(draft.answer, table)
  assert.equal(draft.question.element, 'Analysis populations')
  const rows = draft.question.criteria
  assert.equal(rows.length, 4)
  assert.match(rows[0].text, /Patient 001.*Dapagliflozin.*efficacy/)
  assert.match(rows[1].text, /Patient 001.*Placebo.*safety/)
  assert.match(rows[2].text, /Patient 002.*Dapagliflozin.*efficacy/)
  assert.match(rows[3].text, /Patient 002.*Dapagliflozin.*safety/)
  assert.ok(rows.every((r) => r.importance === 'High'))
  assert.equal(
    parseRubric(table.replaceAll(' | ', '\t').replace(/^\| |\s\|$/gm, '')).criteria.length,
    4,
  )
})

test('an explicit rubric wins over auto-created scoring rows', () => {
  const draft = quickParse('题干：如何分组？\n参考答案：按随机分组。\n评分标准：高：解释分组依据。')
  assert.equal(draft.question.prompt, '如何分组？')
  assert.equal(draft.answer, '按随机分组。')
  assert.equal(draft.question.criteria[0].text, '解释分组依据。')
  assert.equal(draft.question.criteria[0].importance, 'High')
  assert.equal(draft.question.criteria.length, 1)
})

test('spreadsheet headers accept alternate order, derivation dimensions and explicit Deduct flags', () => {
  const draft = quickParse(
    [
      'Question: Calculate the sample size.',
      'Type: Derivation with R',
      'Category: Sample size',
      'Dimension\tCriterion\tScoring\tWeight',
      'Inputs used\tLists the alpha.\tAdd\t1',
      'Method\tWrong test.\tDeduct\tHigh',
      'Calculated value\tReports integer N.\tAdd\t2',
    ].join('\n'),
  )
  assert.equal(draft.question.kind, 'derivation_required')
  assert.equal(draft.question.element, 'Sample size and power')
  const rows = draft.question.criteria
  assert.deepEqual(
    rows.map((r) => r.dimension),
    ['Inputs used', 'Method', 'Calculated value'],
  )
  assert.deepEqual(
    rows.map((r) => r.importance),
    ['Low', 'High', 'Medium'],
  )
  assert.equal(rows[1].scoring, 'Deduct')
  assert.match(draft.warnings.join(' '), /Deduct/)
})

test('headerless spreadsheet rows and incomplete markdown tables are surfaced for review', () => {
  const a = parseRubric('Names the primary endpoint\tHigh\tAdd\nMedium\tCites an exact page')
  assert.deepEqual(
    a.criteria.map((c) => c.text),
    ['Names the primary endpoint', 'Cites an exact page'],
  )
  const b = parseRubric('Criterion | Importance\n---|---\nReports A \\| B | Critical\n | High')
  assert.equal(b.criteria[0].text, 'Reports A | B')
  assert.match(b.warnings.join(' '), /weights/)
  assert.match(b.warnings.join(' '), /empty/)
})

test('additional labeled prompts are not silently concatenated', () => {
  const draft = quickParse('Q1: First?\nA: First answer.\nQ2: Second?\nA: Second answer.')
  assert.equal(draft.question.prompt, 'First?')
  assert.equal(draft.rule, 'First answer.')
  assert.match(draft.warnings.join(' '), /Multiple prompts/)
})

test('decimal answers, inequality signs and hyphenated terms are not mistaken for list markers', () => {
  const draft = quickParse('Q: Which threshold?\nA: 0.025 (one-sided)')
  assert.equal(draft.question.criteria[0].text, '0.025 (one-sided)')
  const rubric = parseRubric('- High-dose cohort has p ≤ 0.025.\n2) Verify 5.0 mg.')
  assert.deepEqual(
    rubric.criteria.map((c) => c.text),
    ['High-dose cohort has p ≤ 0.025.', 'Verify 5.0 mg.'],
  )
})

test('explicit custom elements override category defaults and answer notes stay private', () => {
  const result = quickParse(
    'Category: Safety\nDesign element: Others\nSpecify other: Lab data\nPrompt: Which lab?\nAnswer: CPK.\nNotes: Check source.',
  )
  assert.equal(result.question.element, 'Lab data')
  assert.equal(result.question.prompt, 'Which lab?')
  assert.equal(result.rule, 'CPK.')
})

test('does not place private JSON rubric data directly into an agent prompt', () => {
  const draft = quickParse(
    '{"prompts":[{"question":"Which arm?", "rubrics":[{"criterion":"hidden"}]}]}',
  )
  assert.equal(draft.question.prompt, '')
  assert.match(draft.warnings.join(' '), /Import JSON/)
})

test('bold weights and explicit penalties survive clipboard formatting', () => {
  const result = parseRubric('- **High:** Correct arm.\n- **Deduct:** Invents a date.')
  assert.equal(result.criteria[0].text, 'Correct arm.')
  assert.equal(result.criteria[0].importance, 'High')
  assert.equal(result.criteria[1].scoring, 'Deduct')
  assert.match(result.warnings.join(' '), /unsupported/)
})
