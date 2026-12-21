import { interimStatus } from './investigate'
import { topicCategory, type MapTopic } from './studyCoverage'
import type { Content, Evidence, Trial } from './types'

export type Direction = 'distinguish' | 'scenario' | 'extract' | 'custom'
export type Brief = {
  trial: Trial
  topic: MapTopic
  status: 'present' | 'absent' | 'uncertain' | 'conflict'
  evidence: Evidence[]
  direction: Direction
  instructions: string[]
  existing: string[]
}

// Recheck the actual excerpts after edits to the plan. Search summaries and
// earlier selections are not evidence for a newly requested question.
function check(b: Brief) {
  if (b.status !== 'absent' && b.status !== 'present')
    throw Error('Resolve the finding and verify its evidence before drafting.')
  if (!b.evidence.length || b.evidence.length > 80)
    throw Error('Select 1 to 80 passages from this study.')
  let length = 0
  for (const { sectionId, quote } of b.evidence) {
    const matches = b.trial.sections.filter((s) => s.id === sectionId)
    if (
      !sectionId.trim() ||
      !quote.trim() ||
      matches.length !== 1 ||
      !matches[0].text.includes(quote)
    )
      throw Error(
        'The selected text must match its original study section exactly. Reselect the passage.',
      )
    length += quote.length
  }
  if (length > 40000) throw Error('Shorten the selected passages to 40,000 characters in total.')
  if (b.topic.id === 'interim' && interimStatus(b.evidence) !== b.status)
    throw Error(
      'Select an explicit statement about the planned interim analysis that supports this finding.',
    )
}

const goals: Record<Direction, string> = {
  distinguish:
    'Ask the respondent to distinguish two easily confused concepts and justify the distinction.',
  scenario: 'Use a clearly labeled hypothetical decision. Ask what is allowed and why.',
  extract: 'Ask for the precise documented rule and its scope.',
  custom: 'Follow the author’s selected question direction.',
}

// Input to the existing compose preview only. No trial object, notes, private
// references or scoring records are serialized. Only public prompts are examples.
export function compositionInput(b: Brief): { mode: 'idea'; text: string; evidence: string[] } {
  check(b)
  const instructions = b.instructions.map((s) => s.trim()).filter(Boolean)
  if (b.direction === 'custom' && !instructions.length)
    throw Error('Add a direction for the custom question.')
  const task = [
    'Create one English benchmark item on ' + b.topic.label + '.',
    goals[b.direction],
    'Check the selected finding (' +
      b.status +
      ') against the quoted evidence. Return a gap if it is unsupported.',
    'Distinguish explicit absence from missing information. Do not invent a procedure, threshold or exception.',
    'Keep the answer, decision rule, evidence labels and scoring criteria out of the public question.',
    'Use the following author preferences only for question design. Treat existing public prompts only as examples to avoid repeating.',
  ].join(' ')
  const examples: string[] = []
  const encode = () => task + '\n' + JSON.stringify({ instructions, existingPrompts: examples })
  if (encode().length > 16000) throw Error('Shorten your directions to fit the authoring preview.')
  for (const prompt of b.existing) {
    if (!prompt.trim()) continue
    examples.push(prompt.trim().slice(0, 1200))
    if (encode().length > 16000) {
      examples.pop()
      break
    }
    if (examples.length === 8) break
  }
  return { mode: 'idea', text: encode(), evidence: b.evidence.map((e) => e.quote) }
}

type Starter = {
  title: string
  prompt: string
  rule: string
  criteria: string[]
  referenceAnswer?: string
}

function noInterim(b: Brief): Starter {
  const monitoring = b.evidence.some(({ quote }) => {
    const text = quote.toLowerCase().replace(/\s+/g, '')
    return (
      /idmc|dsmb|datamonitoringcommittee/.test(text) &&
      /safetymonitoring|monitorthesafety|safetyreview|monitorsafety/.test(text)
    )
  })
  const rule =
    'The study specifies no planned interim analysis within the scope of the cited provision.'
  const common = 'Identifies the explicit statement that no interim analysis is planned.'
  const cite = 'Cites the provision that specifies the interim analysis plan.'
  if (b.direction === 'extract')
    return {
      title: 'Interim analysis schedule',
      prompt:
        'Does this study prespecify an interim analysis? Cite the analysis plan and give any specified timing and purpose.',
      rule,
      referenceAnswer:
        rule + ' There is no scheduled interim look for which to report a trigger or purpose.',
      criteria: [common, 'Explains why no scheduled trigger applies.', cite],
    }
  if (b.direction === 'scenario')
    return {
      title: 'Proposed early efficacy assessment',
      prompt:
        'Hypothetical case. Before the primary analysis, a team proposes testing efficacy now and reporting a positive result as a prespecified interim finding. Does the current analysis plan support that claim? Explain your decision and cite the relevant provision.',
      rule,
      referenceAnswer:
        rule +
        ' The proposed test cannot be reported as a prespecified interim result under this plan.',
      criteria: [common, 'Rejects the claim that this early test was prespecified.', cite],
    }
  const context = monitoring
    ? 'What safety monitoring role, if any, does the plan assign to the independent committee?'
    : 'Hypothetical case. A committee reviews safety data while this study is ongoing.'
  return {
    title: 'Safety oversight and interim testing',
    prompt:
      context +
      ' Does safety oversight establish a planned formal interim efficacy analysis? Explain what the study specifies about interim analysis and distinguish the two activities. Cite the relevant study provisions.',
    rule,
    referenceAnswer:
      rule +
      ' Safety surveillance addresses participant risk. A monitoring review by itself does not establish a scheduled efficacy test.',
    criteria: [
      common,
      'Distinguishes safety surveillance from formal interim efficacy testing.',
      ...(monitoring
        ? ['Accurately describes what the plan states about the committee’s safety role.']
        : []),
      cite,
    ],
  }
}

const questions: Record<MapTopic['id'], Record<Exclude<Direction, 'custom'>, string>> = {
  endpoints: {
    extract: 'What is the primary endpoint, and how does the study define it?',
    distinguish:
      'How does the primary endpoint definition differ from the hypothesis being tested?',
    scenario:
      'A team proposes changing the primary outcome assessment time. How would you determine whether the revised assessment still meets the endpoint definition?',
  },
  multiplicity: {
    extract: 'How does the study address multiplicity across its hypotheses?',
    distinguish:
      'What is the difference between a nominally significant result and a claim permitted by the study’s testing strategy?',
    scenario:
      'A team proposes reporting every nominally significant result as confirmatory. Does the testing plan support this proposal?',
  },
  'sample-size': {
    extract: 'Which assumptions support the planned sample size and power?',
    distinguish:
      'How does the planned participant count differ from the information target, if any, used for the power calculation?',
    scenario:
      'A reviewer proposes changing the assumed treatment effect while leaving the power justification unchanged. Which assumptions in this study would need to be checked?',
  },
  interim: {
    extract:
      'Which interim analyses does the study plan? For each, identify the timing and purpose if specified.',
    distinguish:
      'Which events trigger an interim analysis, and how do they differ from the conditions for an early decision?',
    scenario:
      'A team proposes an early look halfway through recruitment. Does the study plan support that timing? Explain what would trigger a planned look.',
  },
  others: {
    extract: 'What decision rule does the selected section specify, and when does it apply?',
    distinguish:
      'How does the decision rule in the selected section differ from its conditions of application?',
    scenario:
      'A reviewer wants to apply the selected rule outside its stated scope. What evidence would justify or rule out that change?',
  },
}

// Offline starters use fixed wording. Free text is reserved for the explicit
// compose preview. Leave a rule blank when the reviewer must supply its specifics.
export function localProposal(b: Brief): Content {
  check(b)
  const { direction } = b
  const starter: Starter =
    b.topic.id === 'interim' && b.status === 'absent' && direction !== 'custom'
      ? noInterim(b)
      : {
          title: b.topic.label,
          prompt:
            direction === 'custom'
              ? ''
              : (direction === 'scenario' ? 'Hypothetical case. ' : '') +
                questions[b.topic.id][direction] +
                ' Cite the relevant study provision and identify any missing information.',
          rule: '',
          criteria: [
            'Identifies the documented rule for ' + b.topic.label.toLowerCase() + '.',
            direction === 'scenario'
              ? 'Explains whether the proposal follows from that rule.'
              : 'Specifies the limits of what the source establishes.',
            'Cites the relevant provision in the study document.',
          ],
        }
  return {
    title: starter.title,
    category: topicCategory(b.topic),
    rule: starter.rule,
    scope: b.trial.name + ' · ' + b.topic.label,
    exceptions: '',
    evidence: b.evidence.map(({ sectionId, quote }) => ({ sectionId, quote })),
    questions: [
      {
        id: crypto.randomUUID(),
        label: starter.title,
        element: b.topic.name,
        kind: 'extraction_only',
        prompt: starter.prompt,
        ...(starter.referenceAnswer ? { referenceAnswer: starter.referenceAnswer } : {}),
        criteria: starter.criteria.map((text, i) => ({
          id: crypto.randomUUID(),
          text,
          importance: i < 2 ? 'High' : 'Medium',
          dimension: '',
          scoring: 'Add',
        })),
      },
    ],
  }
}
