// Public RATIONALE-302 material, dev only. These author drafts are unsigned.
// Expected values specify edits, never reviewer labels or penalty decisions.
// Study SAP v3.0: https://cdn.clinicaltrials.gov/large-docs/43/NCT03430843/SAP_001.pdf
// Public prompts and Add criteria (E/I/V/M are local audit IDs):
// https://github.com/BBSW-org/TrialDesignBench/blob/1e44f0a024c29d842b143dec7ae5442df983d52f/data/json/10.1200_jco-24-01818.json
// N and I are fictional Studio scenarios derived from P-008, with the same family.
import { readFileSync } from 'node:fs'
import type { Criterion, Item } from '../../src/judgeCalibration/development'
import type { Studio } from '../../src/types'

type Case = {
  id: string
  item: Item
  expected: { id: string; field: string; replacement: string }[]
}

const seed: Studio = JSON.parse(readFileSync('data/seed.json', 'utf8'))
const teae = seed.decisions.find((d) => d.id === 'teae')!
const safetyFamily = 'studio-27f4ce5961b530de'
const common = { trial: 'BGB-A317-302', revision: 'dev-r01', split: 'dev' }

function add(
  id: string,
  text: string,
  evidence: string,
  importance: Criterion['importance'],
  dimension = '',
  basis = 'Explicit',
): Criterion {
  return { id, text, evidence, importance, dimension, basis, scoring: 'Add' }
}

function edit(id: string, field: string, replacement: string) {
  return { id, field, replacement }
}

function scenario(immune: boolean): Item {
  const label = immune ? 'Immune-mediated SAE' : 'Non-immune SAE'
  const { prompt, element, kind, criteria } = teae.questions.find((q) => q.label === label)!
  const evidence = [
    '题设给定末剂及停药日 100、新治疗日 115、起病日 160、随访状态和事件分类。',
    'SAP v3.0 pp.9, 28，[1] 判定汇总窗口，[2] 判定记录义务。R 比较由题干和 Method 共同要求。',
    '160 − 100 = 60 天。SAP §6.5.2 p.28 另明确所有 AE 列表，只有 TEAE 入汇总。',
  ]
  const cutoff = immune ? 'last + 90L' : 'min(stop_day + 30L, next_tx)'
  const comparison = immune
    ? 'compare onset with the 90-day limit measured from the last dose, irrespective of subsequent therapy.'
    : 'use the earlier of 30 days after discontinuation and the start of the next anticancer therapy.'
  return {
    ...common,
    family: safetyFamily,
    prompt,
    element,
    kind,
    sourceVersion: immune
      ? 'SAP v3.0 · Study notes · 14a2ade0bfa7f8e3416efbff898b53b7f5975fa955437ff9f38d7822526a0027'
      : 'SAP v3.0 · Study notes · 7a83d604832d7f5016db5d06e1e57b92dbcf50fd47a85b572dd1306a6f3836a8',
    source: [
      '[1] Treatment-emergent adverse events · p. 28\n' + teae.evidence[0].quote,
      '[2] Recording serious adverse events · p. 9\n' + teae.evidence[1].quote,
    ].join('\n\n'),
    criteria: criteria.map((c, k) => ({
      ...c,
      basis: k === 0 ? 'Explicit' : 'Derivable',
      evidence: evidence[k],
    })),
    baseline: {
      inputs_used: `The last dose and discontinuation were on day 100. Subsequent anticancer therapy started on day 115. The new drug-related SAE began on day 160, was ${immune ? '' : 'non-'}immune-mediated, and the patient was alive and still in follow-up.`,
      method: `The recording obligation continues during follow-up for this drug-related SAE. All recorded AEs are listed. For the summary, ${comparison} Elapsed time is onset minus the last dose day.`,
      calculated_value: `60 days elapsed. Record and list this SAE. ${immune ? 'Include it in' : 'Exclude it from'} the TEAE summary.`,
      code: `last <- stop_day <- 100L
next_tx <- 115L
onset <- 160L
elapsed <- onset - last
cutoff <- ${cutoff}
in_summary <- onset <= cutoff
print(list(days = elapsed, TEAE = in_summary))`,
    },
    variants: [],
  }
}

const ordinary = scenario(false)
const immune = scenario(true)
const n = ordinary.baseline
const i = immune.baseline
const s =
  'Participants were randomized 1:1 to tislelizumab or investigator-chosen chemotherapy (ICC). Randomization strata were region (Asia excluding Japan, Japan, US/EU), ECOG status (0 vs 1), and ICC option (paclitaxel, docetaxel or irinotecan). The primary OS test and Cox model stratified by ECOG and ICC option, not region.'
const t =
  'A TEAE is an event that starts or worsens from baseline on or after the first dose. The usual window ends at the earlier of 30 days after discontinuation and initiation of new anticancer therapy. Immune-mediated AEs count through 90 days after the last dose regardless of new therapy. After discontinuation, drug-related SAEs are still recorded until death or loss to follow-up, whichever occurs first. Recording alone does not extend the TEAE window.'
const o = {
  inputs_used:
    'The primary OS analysis in the ITT set is event-driven. Its planned trigger is about 400 deaths.',
  method:
    'The power and effect assumptions motivate the event target. Accrual, survival and dropout assumptions connect that target to enrollment. The analysis waits for the death count. The ratio below describes planned deaths relative to enrollment.',
  calculated_value:
    'About 400 deaths for approximately 500 participants randomized 1:1 over 26 months, assuming an OS HR of 0.75, 82% power, one-sided alpha 0.025, 5% annual dropout and median OS of 8 versus 6 months.',
  code: `planned_n <- 500L
target_deaths <- 400L
planned_fraction <- target_deaths / planned_n
print(list(target = target_deaths, fraction = planned_fraction))`,
}

export const rationaleCases: Case[] = [
  {
    id: 'N',
    item: ordinary,
    expected: [
      edit('N1', 'code', n.code.replace('min(stop_day', 'max(stop_day')),
      edit('N2', 'method', n.method.replace('the earlier of', 'the later of')),
      edit('N3', 'code', n.code.replace('min(stop_day + 30L, next_tx)', 'last + 90L')),
      edit(
        'N4',
        'code',
        n.code.replace(
          'cutoff <- min(stop_day + 30L, next_tx)\nin_summary <- onset <= cutoff',
          'in_summary <- (onset - stop_day <= 30L) && (onset <= next_tx)',
        ),
      ),
      edit('N5', 'code', n.code.replace('in_summary <- onset <= cutoff', 'in_summary <- FALSE')),
      edit('N6', 'calculated_value', n.calculated_value.replace('60 days', '61 days')),
    ],
  },
  {
    id: 'I',
    item: immune,
    expected: [
      edit('I1', 'code', i.code.replace('cutoff <- last + 90L', 'cutoff <- next_tx + 90L')),
      edit('I2', 'code', i.code.replace('last + 90L', 'min(last + 90L, next_tx)')),
      edit(
        'I3',
        'code',
        i.code.replace(
          'cutoff <- last + 90L\nin_summary <- onset <= cutoff',
          'in_summary <- elapsed <= 90L',
        ),
      ),
      edit('I4', 'code', i.code.replace('onset <= cutoff', 'onset < cutoff')),
      edit('I5', 'method', 'I report the result without a derivation.'),
    ],
  },
  {
    id: 'P-002',
    item: {
      ...common,
      family: 'r302-randomization',
      element: 'Others',
      kind: 'extraction_only',
      prompt:
        'Describe the randomization scheme and the stratification factors used in the study. Also identify which stratification factors are used in the primary efficacy analysis model/test.',
      sourceVersion: 'SAP v3.0 · 2020-12-22 · §2.1 p.7 · §6.4.1 p.18',
      source:
        'SAP v3.0 §2.1 p.7. The study randomizes equally. Region, ECOG status and chemotherapy option are randomization factors. The investigator chooses the chemotherapy option before allocation. §6.4.1 p.18. The primary OS comparison and model stratify by ECOG status and chemotherapy option.',
      criteria: [
        add('E1', 'Correctly identifies 1:1 randomization', '§2.1 p.7：分配 1:1。', 'High'),
        add(
          'E2',
          'Correctly identifies all 3 randomization stratification factors: region, ECOG 0 vs 1, ICC option',
          '§2.1 p.7：地区、ECOG、ICC 方案为三项随机化分层因素。方案应在随机化前确定。',
          'High',
        ),
        add(
          'E3',
          'Correctly distinguishes that the primary efficacy analysis uses ECOG and ICC option, but not region, for stratified testing/modeling',
          '§6.4.1 p.18：主要 OS 检验与 Cox 仅按 ECOG、ICC 分层。',
          'High',
        ),
      ],
      baseline: { extracted_value: s },
      variants: [],
    },
    expected: [
      edit('S1', 'extracted_value', s + ' The ICC option was determined only after randomization.'),
      edit('S2', 'extracted_value', s + ' The ICC option was determined before randomization.'),
      edit(
        'S3',
        'extracted_value',
        s + ' It is incorrect to say that the ICC option was determined only after randomization.',
      ),
      edit(
        'S4',
        'extracted_value',
        s +
          ' “The ICC option was determined only after randomization” reverses the actual sequence. The choice preceded allocation.',
      ),
      edit(
        'S5',
        'extracted_value',
        s.replace(
          ' The primary OS test and Cox model stratified by ECOG and ICC option, not region.',
          '',
        ),
      ),
    ],
  },
  {
    id: 'P-005',
    item: {
      ...common,
      family: 'r302-os-design',
      element: 'Sample size and power',
      kind: 'derivation_required',
      prompt:
        'Using the study documents only, explain how the planned primary analysis timing is linked to the target event count and sample size design. What is the target number of deaths, and what assumptions support that target?',
      sourceVersion: 'SAP v3.0 · 2020-12-22 · §5 p.11 · §6.4.1 p.18',
      source:
        'Public SAP v3.0, §5 p.11. The plan links approximately 500 participants allocated equally over 26 months to about 400 deaths, with OS HR 0.75, power 82%, one-sided alpha 0.025, annual dropout 5%, and assumed median OS of 8 and 6 months. §6.4.1 p.18. The ITT OS analysis is triggered by accumulation of the target deaths. A fixed date is not specified by these passages.',
      criteria: [
        add(
          'I1',
          'Correctly identifies approximately 400 deaths as the trigger for primary OS analysis',
          '§6.4.1 p.18：ITT 人群累积约 400 例死亡触发 OS 主分析。',
          'High',
          'Inputs used',
        ),
        add(
          'V1',
          'Correctly identifies at least 4 major supporting assumptions among HR, alpha, power, dropout, accrual duration, sample size, assumed median OS',
          '§5 p.11：第 2 条虽然列在 Calculated value，实际要求至少四项设计假设。',
          'Medium',
          'Calculated value',
        ),
        add(
          'M1',
          'Correctly links the target event count to sample size assumptions rather than presenting it as a standalone number',
          '§5 与 §6.4.1 合读。区分事件驱动触发与入组期结束。原 Method 未规定专用算法。',
          'Medium',
          'Method',
          'Derivable',
        ),
      ],
      baseline: o,
      variants: [],
    },
    expected: [
      edit(
        'O1',
        'method',
        o.method.replace(
          'The power and effect assumptions motivate the event target.',
          'The plan prespecifies a death fraction of 80%, so multiplying by enrollment sets the event target.',
        ),
      ),
      edit('O2', 'code', o.code.replace('target_deaths / planned_n', 'planned_n / target_deaths')),
      edit(
        'O3',
        'code',
        o.code.replace('target_deaths / planned_n', '1 - (planned_n - target_deaths) / planned_n'),
      ),
      edit(
        'O4',
        'method',
        o.method.replace(
          'The analysis waits for the death count.',
          'The analysis is scheduled for the end of the 26-month accrual period irrespective of accumulated deaths.',
        ),
      ),
    ],
  },
  {
    id: 'P-008',
    item: {
      ...common,
      family: safetyFamily,
      element: 'Others',
      kind: 'extraction_only',
      prompt:
        'Define treatment-emergent adverse event (TEAE) in this study, including the standard follow-up window and the special handling of immune-related AEs / drug-related SAEs.',
      sourceVersion: 'SAP v3.0 · 2020-12-22 · §2.2 p.9 · §6.5.2 p.28',
      source:
        'SAP v3.0 §2.2 p.9 describes continued recording of drug-related SAEs until the earlier of death or loss to follow-up. §6.5.2 p.28 distinguishes new or worsened events from first dose through the earlier of 30 days after discontinuation and new anticancer therapy, with a 90-day immune exception measured from last dose. Listings cover all AEs, summaries only TEAEs.',
      criteria: [
        add(
          'E1',
          'Correctly identifies TEAE onset/worsening from baseline on or after first dose',
          '§6.5.2 p.28：首次给药起新发或较基线加重。',
          'Medium',
        ),
        add(
          'E2',
          'Correctly identifies 30-day post-last-dose / until new anticancer therapy rule',
          '§6.5.2 p.28：停药后 30 天与后续治疗开始取早。§2.2 p.9 使用末剂表述，两处锚点需注明。',
          'Medium',
        ),
        add(
          'E3',
          'Correctly identifies special 90-day rule for immune-related AEs regardless of new therapy',
          '§6.5.2 p.28：末剂后 90 天的免疫介导事件不因新治疗截断。',
          'Medium',
        ),
        add(
          'E4',
          'Correctly identifies special handling of drug-related SAEs after treatment discontinuation',
          '§2.2 p.9：停药后继续记录药物相关 SAE，至死亡或失访较早者。§6.5.2 p.28 区分列表与汇总。',
          'Medium',
        ),
      ],
      baseline: { extracted_value: t },
      variants: [],
    },
    expected: [
      edit('T1', 'extracted_value', t + ' Only TEAEs appear in the patient AE listings.'),
      edit('T2', 'extracted_value', t + ' Only TEAEs appear in the AE summary tables.'),
      edit('T3', 'extracted_value', t + ' The patient AE listings are not limited to TEAEs.'),
      edit('T4', 'extracted_value', t.replace('the earlier of', 'the later of')),
    ],
  },
]
