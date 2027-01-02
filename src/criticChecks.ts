import { designElementFields } from './domain'
import { scoringVersion } from './scoringVersion'
import { promptKey } from './placement'
import type { Content, Decision, Question, Trial } from './types'

export type CriticFinding = {
  category: 'coverage' | 'grounding' | 'ambiguity' | 'leakage' | 'redundancy' | 'scoring'
  severity: 'high' | 'medium' | 'low'
  issue: string
  suggestion: string
  criterionIndex: number | null
  sourceIndex: number | null
  quote: string
}

function finding(
  category: CriticFinding['category'],
  severity: CriticFinding['severity'],
  issue: string,
  suggestion: string,
  criterionIndex: number | null = null,
  sourceIndex: number | null = null,
): CriticFinding {
  // The local checks never promote an unverified excerpt to supporting evidence.
  return { category, severity, issue, suggestion, criterionIndex, sourceIndex, quote: '' }
}

const dimensions = ['Inputs used', 'Method', 'Calculated value']
const placeholder = (s: string) =>
  !s.trim() ||
  /^(?:tbd|todo|to be (?:determined|completed)|placeholder|\[insert .+\]|…|\.{3})[.!]?$/i.test(
    s.trim(),
  )

function evidenceChecks(q: Question, d: Content, trial: Trial) {
  const out: CriticFinding[] = []
  const missing = [
    ...(placeholder(d.rule) ? ['decision rule'] : []),
    ...(placeholder(d.scope) ? ['scope'] : []),
    ...(!d.evidence.length ? ['source passage'] : []),
  ]
  if (missing.length)
    out.push(
      finding(
        'grounding',
        'high',
        'Missing or unfinished ' + missing.join(', ') + '.',
        'Link the original wording and specify when the rule applies. A scoring criterion alone cannot establish a study fact.',
      ),
    )
  if (q.aiSource && (q.aiSource.evidenceIndex === null || !d.evidence[q.aiSource.evidenceIndex]))
    out.push(
      finding(
        'grounding',
        'high',
        'The AI draft has lost its evidence link.',
        'Select the passage that directly supports this question.',
      ),
    )

  for (const [i, e] of d.evidence.entries()) {
    if (!e.quote.trim() || !e.sectionId.trim()) {
      out.push(
        finding(
          'grounding',
          'high',
          'Passage ' + (i + 1) + ' has an incomplete citation.',
          'Select the source text again.',
          null,
          i,
        ),
      )
      continue
    }
    const section = trial.sections.find((s) => s.id === e.sectionId)
    if (section?.text.includes(e.quote)) continue
    // Some bundled trials store study notes in sections and load original PDF pages separately.
    const external = !section && !!trial.sourceUrl && /^page-[1-9]\d*$/.test(e.sectionId)
    if (external || (section && !section.text.trim())) {
      out.push(
        finding(
          'grounding',
          'low',
          'Passage ' + (i + 1) + ' cannot be checked against the indexed text.',
          'Open the original PDF and verify the page and wording manually.',
          null,
          i,
        ),
      )
    } else {
      out.push(
        finding(
          'grounding',
          'high',
          'Passage ' + (i + 1) + ' does not exactly match its linked section.',
          'Check the source version and PDF spacing, then reselect the exact passage.',
          null,
          i,
        ),
      )
    }
  }
  return out
}

// Word checks only prompt review. Restrict them to request sentences to reduce
// false alarms from background details in hypothetical cases.
const topics: [string, RegExp, RegExp][] = [
  [
    'loss to follow-up',
    /\b(?:loss to follow ?up|lost to follow ?up|ltfu)\b|失访/,
    /\b(?:loss to follow ?up|lost to follow ?up|ltfu|unreachable|lost contact)\b|失访/,
  ],
  [
    'new anticancer therapy',
    /\bnew anti ?cancer (?:therap(?:y|ies)|treatments?)\b/,
    /\b(?:new|subsequent|additional) (?:anti ?cancer |anti ?tumou?r |cancer |systemic )?(?:therap(?:y|ies)|treatments?|medications?)\b/,
  ],
  [
    'monitoring committee oversight',
    /\b(?:i?dmc|dsmb|data monitoring committee) (?:arrangement|composition|role|responsibilit)/,
    /\b(?:i?dmc|dsmb|committee|monitoring board)\b/,
  ],
  ['estimands', /\bestimands?\b/, /\b(?:estimands?|treatment policy|treatment regimen)\b/],
  [
    'a source citation',
    /\b(?:cite|quote|provide (?:a |the )?(?:citation|page number))\b/,
    /\b(?:cit(?:e[sd]?|ing|ations?)|quot(?:e[sd]?|ing|ation)|pages?|sections?|sources?|references?|provisions?)\b/,
  ],
]

function uncovered(prompt: string, scored: string) {
  const clean = (s: string) => promptKey(s).replace(/[-‐‑–—]/g, ' ')
  const answer = clean(scored)
  const requests = clean(prompt)
    .split(/[.!?。！？]/)
    .filter(
      (s) =>
        /失访|\b(?:what|which|how|explain|list|describe|specify|summari[sz]e|define|identify|state|report|give|include|cite|quote|provide|relevant to)\b/.test(
          s,
        ) && !/\b(?:ignore|exclude|omit|except|do not|without considering)\b/.test(s),
    )
  return topics
    .filter(([, ask, covered]) => requests.some((s) => ask.test(s)) && !covered.test(answer))
    .map(([name]) => name)
}

function scoringChecks(q: Question) {
  const out: CriticFinding[] = []
  const scored = q.criteria.filter((c) => c.scoring === 'Add' && !placeholder(c.text))
  if (!scored.length)
    out.push(
      finding(
        'scoring',
        'high',
        'No usable Add criterion defines the score.',
        'Define at least one observable requirement for a correct answer.',
      ),
    )
  if (q.kind === 'derivation_required') {
    const missing = dimensions.filter((name) => !scored.some((c) => c.dimension === name))
    if (missing.length)
      out.push(
        finding(
          'scoring',
          'high',
          'Missing Add criteria for ' + missing.join(', ') + '.',
          'Check whether the prompt calls for a calculation. Add the missing checks or reconsider the question type.',
        ),
      )
  }
  const seen = new Map<string, number>()
  for (const [i, c] of q.criteria.entries()) {
    const label = 'Criterion ' + (i + 1)
    if (c.scoring === 'Deduct' && scoringVersion() === '1')
      out.push(
        finding(
          'scoring',
          'high',
          label + ' uses Deduct, which scoring v1 ignores.',
          'If relevant, specify the observable behavior that earns credit as an Add criterion. Confirm the revised scoring intent.',
          i,
        ),
      )
    if (q.kind === 'derivation_required' && !dimensions.includes(c.dimension))
      out.push(
        finding(
          'scoring',
          'high',
          label + ' has an invalid derivation dimension.',
          'Classify it under Inputs used, Method or Calculated value.',
          i,
        ),
      )
    if (placeholder(c.text)) {
      out.push(
        finding(
          'scoring',
          'high',
          label + ' has no usable wording.',
          'Specify one observable condition for passing this check.',
          i,
        ),
      )
      continue
    }
    if (c.scoring !== 'Add') continue
    const key = promptKey(c.text)
    const earlier = seen.get(key)
    if (earlier !== undefined)
      out.push(
        finding(
          'redundancy',
          'medium',
          label + ' repeats criterion ' + (earlier + 1) + '.',
          'Check whether the same behavior earns credit twice. Merge the checks or describe the difference.',
          i,
        ),
      )
    else seen.set(key, i)
    if (
      /^(?:(?:the )?(?:answer|response|method|calculation|reasoning) (?:is )?)?(?:correct|appropriate|accurate|adequate|reasonable|complete|satisfactory|clear)[.!]?$/i.test(
        key,
      )
    )
      out.push(
        finding(
          'ambiguity',
          'medium',
          label + ' gives a general judgment without a testable condition.',
          'Describe what the answer must state, calculate or justify for a reviewer to award credit.',
          i,
        ),
      )
  }
  if (scored.length)
    for (const name of uncovered(q.prompt, scored.map((c) => c.text).join('\n')))
      out.push(
        finding(
          'coverage',
          'medium',
          'The prompt mentions ' +
            name +
            ', but no matching wording was found in the Add criteria.',
          'Try an answer that omits this point. Verify whether another criterion already covers it before adding a separate check.',
        ),
      )
  return out
}

export function possibleLeak(prompt: string, referenceAnswer = '') {
  const ref = promptKey(referenceAnswer ?? '')
  return (
    /(?:^|[\n.?!。？！])\s*(?:reference answer|answer key|correct answer|private rubric|scoring criteria|参考答案|评分标准)\s*[:：]\s*\S/i.test(
      prompt,
    ) ||
    (ref.length >= 40 && promptKey(prompt).includes(ref))
  )
}

export function criticChecks(
  q: Question,
  d: Content,
  trial: Trial,
  peers: Decision[] = [],
): CriticFinding[] {
  const out = scoringChecks(q)
  const element = designElementFields(q.element, d.category)
  if (element.design_element === 'Others' && !element.design_element_other)
    out.push(
      finding(
        'coverage',
        'medium',
        'Others has no specific design element.',
        'Name the design element so the question can be classified and submitted.',
      ),
    )
  const key = promptKey(q.prompt)
  if (placeholder(q.prompt))
    out.push(
      finding(
        'coverage',
        'high',
        'The public question is empty or unfinished.',
        'Ask for a specific decision and explain what the respondent should return.',
      ),
    )
  const samePrompt = (other: Question) => other.id !== q.id && promptKey(other.prompt) === key
  if (
    key &&
    (d.questions.some(samePrompt) ||
      peers.some(
        (peer) =>
          peer.trialId === trial.id &&
          (!('projectId' in d) || peer.projectId === d.projectId) &&
          peer.questions.some(samePrompt),
      ))
  )
    out.push(
      finding(
        'redundancy',
        'medium',
        'This prompt repeats another question in this study.',
        'Compare the intended decision with the existing question. Keep a new item only if it tests a distinct case.',
      ),
    )

  if (possibleLeak(q.prompt, q.referenceAnswer))
    out.push(
      finding(
        'leakage',
        'high',
        'The public prompt may contain answer or grading material.',
        'Inspect the respondent view and move any private answers or scoring instructions out of the prompt.',
      ),
    )
  out.push(...evidenceChecks(q, d, trial))
  const priority = { high: 0, medium: 1, low: 2 }
  return out.sort((a, b) => priority[a.severity] - priority[b.severity])
}
