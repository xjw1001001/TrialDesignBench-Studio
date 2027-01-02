import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { matchRange } from '../src/search'
import { setScoringVersion } from '../src/scoringVersion'
import {
  defaultDesignElement,
  designElementFields,
  intakeIdentity,
  generateQuestions,
  makeIntake,
  parseIntake,
  seedRules,
  suggestRule,
  validateDecision,
} from '../src/domain'
import type { Decision, Trial } from '../src/types'

const trial: Trial = {
  id: 'bgb',
  name: 'BGB-A317-302',
  doi: 'https://doi.org/10.1200/JCO-24-01818',
  title: 'Demo',
  sourceName: 'Test SAP',
  sourceUrl: '',
  phase: 'Phase III',
  indication: 'ESCC',
  sections: [
    { id: 'pfs', title: 'New treatment', page: '20', section: '6.4.2.3', text: 'Private note' },
  ],
}

const titles = {
  pfs: 'Primary PFS censoring at new therapy',
  teae: 'TEAE reporting after discontinuation',
  missed: 'PFS after missed assessments',
}

function seeded(key: keyof typeof titles = 'pfs'): Decision {
  const d: Decision = {
    id: key,
    title: titles[key],
    category: 'Endpoints',
    scope: 'In scope',
    exceptions: 'Out of scope',
    evidence: [{ sectionId: 'pfs', quote: 'Private note' }],
    projectId: 'demo',
    trialId: key === 'missed' ? 'kn189' : 'bgb',
    rule: seedRules[key],
    status: 'approved',
    revision: 1,
    author: 'Test',
    updated: '',
    history: [],
    questions: [],
  }
  d.questions = generateQuestions(d)
  return d
}

test('seeded case pairs have correct control and boundary classifications', () => {
  for (const key of ['pfs', 'teae', 'missed'] as const) {
    const d = seeded(key)
    assert.equal(d.questions.length, 3)
    assert.deepEqual(validateDecision(d), [])
    assert.equal(d.questions[0].kind, 'extraction_only')
    assert.equal(d.questions[1].kind, 'derivation_required')
  }
  const results = (key: keyof typeof titles) =>
    seeded(key)
      .questions.slice(1)
      .map((q) => q.criteria.find((c) => c.dimension === 'Calculated value')!.text)
  assert.match(results('pfs')[0], /censoring on study day 42/)
  assert.match(results('pfs')[1], /censoring on study day 60/)
  assert.match(results('teae')[0], /includes it in/)
  assert.match(results('teae')[1], /excludes it from/)
  assert.match(results('missed')[0], /day 210 in all three analyses/)
  assert.match(
    results('missed')[1],
    /day 210 for primary PFS and sensitivity analysis 2.*analysis 1 censors on day 42/,
  )
})

test('custom rules never reuse the answer key of a previous example', () => {
  const d = seeded()
  d.rule = 'Follow a different window.'
  const q = generateQuestions(d)
  assert.equal(q.length, 1)
  assert.ok(q[0].prompt.includes(d.title))
  assert.ok(!q[0].prompt.includes(d.rule))
  assert.ok(q[0].criteria.some((c) => c.text.includes(d.rule)))
  assert.ok(q[0].criteria.some((c) => c.text.includes(d.scope)))
  assert.ok(q[0].criteria.some((c) => c.text.includes(d.exceptions)))
  assert.ok(!JSON.stringify(q).includes('day 60'))
  assert.throws(() => generateQuestions({ ...d, rule: '  ' }))
})

test('every bundled section suggests an editable draft with no fabricated source quote', () => {
  const trials = [
    ['bgb', ['pfs', 'teae', 'missed', 'methods', 'followup']],
    ['kn189', ['kn-pfs', 'kn-info', 'kn-pop', 'kn-ia2', 'kn-alpha']],
  ] as const
  for (const [trialId, sections] of trials) {
    for (const sectionId of sections) {
      const suggestion = suggestRule(trialId, sectionId)
      assert.ok(suggestion)
      assert.deepEqual(suggestion.questions, [])
      assert.deepEqual(suggestion.evidence, [])
      const expected = ['pfs', 'teae', 'missed', 'kn-pfs', 'kn-info'].includes(sectionId) ? 3 : 1
      const questions = generateQuestions(suggestion)
      assert.equal(questions.length, expected)
      assert.deepEqual(
        validateDecision({ ...suggestion, questions, evidence: [{ sectionId, quote: 'Example' }] }),
        [],
      )
      suggestion.title = 'An independent edit'
      assert.notEqual(suggestRule(trialId, sectionId)?.title, suggestion.title)
    }
  }
  assert.equal(suggestRule('bgb', 'kn-pfs'), null)
  assert.equal(suggestRule('unknown', 'teae'), null)
  assert.equal(suggestRule('kn189', 'page-97'), null)
  const unrelatedTrial = { ...seeded('pfs'), trialId: 'kn189' }
  assert.equal(generateQuestions(unrelatedTrial).length, 1)
})

test('additional controlled examples respect elapsed-time boundaries and endpoint-specific fractions', () => {
  const gap = generateQuestions(suggestRule('bgb', 'missed')!)
  assert.match(gap[1].criteria[2].text, /91 days.*event on day 133/)
  assert.match(gap[2].criteria[2].text, /92 days.*Censor on day 42/)
  const fractions = generateQuestions(suggestRule('kn189', 'kn-info')!)
  assert.match(fractions[1].criteria[2].text, /0\.7906/)
  assert.match(fractions[2].criteria[2].text, /0\.5817/)
  const strata = generateQuestions(suggestRule('bgb', 'methods')!)
  assert.match(strata[0].criteria[2].text, /ECOG.*chemotherapy/)
  const ia2 = generateQuestions(suggestRule('kn189', 'kn-ia2')!)
  assert.match(ia2[0].criteria[1].text, /332 deaths as a projection/)
  const safety = generateQuestions(suggestRule('kn189', 'kn-pop')!)
  assert.match(safety[0].criteria[2].text, /single incorrect cycle.*narrates events/)
})

test('only approved trial-specific content crosses the export boundary', () => {
  const decisions = [seeded(), seeded('teae'), seeded('missed')]
  decisions[0].questions[0].referenceAnswer = 'Reviewer-only reference answer'
  for (const status of ['draft', 'review', 'changes'] as const) {
    const draft = seeded()
    draft.status = status
    draft.questions[0].prompt = 'HIDDEN'
    decisions.push(draft)
  }
  const output = makeIntake(trial, decisions, 'Example')
  const prompts = output.comparison.prompts
  assert.equal(output.trial_id, '10.1200_jco-24-01818')
  assert.equal(output.comparison.trial_id, output.trial_id)
  assert.equal(prompts.length, 6)
  assert.deepEqual(
    prompts.map((p) => p.id),
    ['P-001', 'P-002', 'P-003', 'P-004', 'P-005', 'P-006'],
  )
  assert.equal(prompts.flatMap((p) => p.rubrics.flatMap((r) => r.criteria)).length, 18)
  assert.ok(!JSON.stringify(output).includes('Private note'))
  assert.ok(!JSON.stringify(output).includes('Reviewer-only reference answer'))
  assert.ok(!JSON.stringify(output).includes('referenceAnswer'))
  assert.ok(!JSON.stringify(output).includes('HIDDEN'))
  assert.throws(() => makeIntake(trial, decisions.slice(2), 'Example'))
})

test('draft validation gives actionable failures before release', () => {
  const d = seeded()
  d.evidence = []
  d.questions[1].criteria.pop()
  d.questions[0].prompt = ' '
  const errors = validateDecision(d).join(' ')
  assert.match(errors, /source/)
  assert.match(errors, /prompt/)
  assert.match(errors, /Calculated value/)
  assert.throws(() => makeIntake(trial, [d], 'Tester'))
})

test('Others defaults to the owning decision category without modifying existing drafts', () => {
  const population = seeded()
  const safety = seeded('teae')
  population.category = 'Analysis populations'
  safety.category = 'Safety'
  population.questions[0].element = 'Others'
  safety.questions[0].element = 'Others'
  const before = structuredClone([population, safety])
  const output = makeIntake(trial, [population, safety], 'Tester')
  const prompts = output.comparison.prompts
  assert.deepEqual([population, safety], before)
  assert.equal(prompts[0].design_element, 'Others')
  assert.equal(prompts[0].design_element_other, 'Analysis populations')
  assert.equal(prompts[3].design_element_other, 'Safety')
  assert.equal(prompts[3].id, 'P-004')
  assert.ok(prompts.every((p) => p.design_element !== 'Others' || p.design_element_other.trim()))
  const questions = parseIntake(output)
  assert.equal(questions[0].element, 'Analysis populations')
  assert.equal(questions[3].element, 'Safety')
  const roundTrip = makeIntake(trial, [{ ...population, questions }], 'Tester')
  assert.deepEqual(roundTrip.comparison, output.comparison)
})

test('new manual and generated questions use the nearest intake category', () => {
  const d = { ...seeded(), rule: 'Custom rule', category: 'Analysis populations' }
  const element = defaultDesignElement(d.category)
  assert.equal(generateQuestions(d)[0].element, element)
  assert.deepEqual(designElementFields(element, d.category), {
    design_element: 'Others',
    design_element_other: 'Analysis populations',
  })
  assert.equal(defaultDesignElement('Multiplicity'), 'Multiplicity control')
  assert.equal(defaultDesignElement('Endpoints'), 'Hypotheses/Endpoints')
  assert.equal(defaultDesignElement('Sample size'), 'Sample size and power')
  assert.equal(defaultDesignElement('Other'), 'Others')
})

test('custom design elements override defaults, including on intake imports', () => {
  const d = seeded()
  const incoming = makeIntake(trial, [d], 'Tester')
  const q = incoming.comparison.prompts[0]
  q.design_element = 'others'
  q.design_element_other = 'Treatment assignment'
  d.questions = parseIntake(incoming)
  assert.equal(d.questions[0].element, 'Treatment assignment')
  d.category = 'Analysis populations'
  d.questions[1].element = 'Sample size and power'
  const prompts = makeIntake(trial, [d], 'Tester').comparison.prompts
  assert.equal(prompts[0].design_element_other, 'Treatment assignment')
  assert.equal(prompts[1].design_element, 'Sample size and power')
  assert.equal(prompts[1].design_element_other, '')
  assert.deepEqual(designElementFields('  Dosing errors  ', 'Safety'), {
    design_element: 'Others',
    design_element_other: 'Dosing errors',
  })
})

test('unresolved, cleared and oversized custom elements identify the affected question', () => {
  const d = seeded()
  d.questions[1].element = 'Others'
  for (const category of ['Other', 'Others', '  ']) {
    d.category = category
    assert.match(validateDecision(d).join(' '), /Question 2 needs a specific design element/)
    assert.throws(() => makeIntake(trial, [d], 'Tester'), /Question 2.*Others/)
  }
  d.category = 'Analysis populations'
  d.questions[1].element = '   '
  assert.throws(() => makeIntake(trial, [d], 'Tester'), /Question 2.*Others/)
  d.questions[1].element = 'x'.repeat(513)
  assert.throws(() => makeIntake(trial, [d], 'Tester'), /Question 2.*512/)
})

test('all intake envelopes round trip and preserve unsupported Deduct for review', () => {
  const d = seeded()
  const original = makeIntake(trial, [d], 'Tester')
  for (const input of [original, original.comparison, original.comparison.prompts]) {
    const questions = parseIntake(input)
    assert.notEqual(questions[0].id, d.questions[0].id)
    const next = makeIntake(trial, [{ ...d, questions }], 'Tester')
    assert.deepEqual(next.comparison, original.comparison)
  }
  original.comparison.prompts[0].rubrics[0].criteria[1].scoring = 'Deduct'
  d.questions = parseIntake(original)
  assert.equal(d.questions[0].criteria[1].scoring, 'Deduct')
  assert.match(validateDecision(d).join(' '), /Deduct/)
  assert.throws(() => makeIntake(trial, [d], 'Tester'), /Deduct/)
})

test('v2 mixed drafts preserve polarity while retaining the Add requirement for each dimension', (t) => {
  const d = seeded()
  const [extract, derive] = d.questions
  extract.criteria[0].scoring = 'Deduct'
  const method = derive.criteria.find((c) => c.dimension === 'Method')!
  derive.criteria.unshift({ ...method, id: 'penalty', text: 'Counts a visit twice.', scoring: 'Deduct' })
  t.after(() => setScoringVersion('1'))
  setScoringVersion('2')
  const raw = makeIntake(trial, [d], 'Tester')
  const parsed = parseIntake(raw)
  assert.equal(parsed[0].criteria[0].scoring, 'Deduct')
  assert.deepEqual(parsed[1].criteria.filter((c) => c.dimension === 'Method').map((c) => c.scoring),
    ['Deduct', 'Add'])
  assert.deepEqual(makeIntake(trial, [{ ...d, questions: parsed }], 'Tester').comparison, raw.comparison)
  method.scoring = 'Deduct'
  assert.throws(() => makeIntake(trial, [d], 'Tester'), /Add criteria for Method/)
  extract.criteria.forEach((c) => { c.scoring = 'Deduct' })
  assert.match(validateDecision(d).join(' '), /at least one Add/)
})

test('source matches are literal, handle wrapped PDF text and preserve offsets', () => {
  const s = 'Intro  ($5)  \n  study day [60] – positive'
  const range = matchRange(s, '($5) study DAY [60]')!
  assert.equal(s.slice(...range), '($5)  \n  study day [60]')
  assert.equal(matchRange('gap > 13 weeks', 'gap >= 13'), null)
  assert.deepEqual(matchRange('   a   b', 'a b'), [3, 8])
  assert.equal(matchRange('ok', '('), null)
})

test('import checks the trial across both intake envelopes', () => {
  assert.equal(intakeIdentity({ trial_id: '10.1200_jco-24-01818' }, trial).mismatch, false)
  assert.equal(intakeIdentity({ comparison: { trial_id: 'another-trial' } }, trial).mismatch, true)
  assert.throws(
    () => intakeIdentity({ trial_id: 'BGB-A317-302', comparison: { trial_id: 'other' } }, trial),
    /conflicting/,
  )
  assert.equal(intakeIdentity([], trial).source, '')
})

test('duplicate items cannot inflate the question count', () => {
  const d = seeded()
  assert.throws(() => makeIntake(trial, [d, d], 'QA'), /repeat/)
  d.questions.push(d.questions[0])
  assert.match(validateDecision(d).join(' '), /repeats/)
})

test('unsupported intake shapes are rejected without dropping information silently', () => {
  for (const invalid of [
    null,
    false,
    [],
    { prompts: [] },
    [42],
    [{ question: 'Sample', question_type: 'unknown' }],
  ]) {
    assert.throws(() => parseIntake(invalid))
  }
  const original = makeIntake(trial, [seeded()], 'Tester')
  original.comparison.prompts[0].rubrics[0].artifact = 'output.other'
  assert.throws(() => parseIntake(original), /artifact/)
})
