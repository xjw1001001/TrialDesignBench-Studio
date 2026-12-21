import { categoryElements, designElementFields } from './domain'
import { agentEvidence } from './agentEvidence'
import type { Decision, Question, Studio } from './types'

// Match the intake form. Custom design elements stay visible in the drill-down.
export const mapTopics = [
  {
    id: 'endpoints',
    name: 'Hypotheses/Endpoints',
    label: 'Hypotheses & endpoints',
    hint: 'Find the primary objective and endpoint definition. Which outcome counts, and over what period?',
  },
  {
    id: 'multiplicity',
    name: 'Multiplicity control',
    label: 'Multiplicity control',
    hint: 'Look for a testing hierarchy or alpha allocation. Which hypothesis can be tested next, and under what condition?',
  },
  {
    id: 'sample-size',
    name: 'Sample size and power',
    label: 'Sample size & power',
    hint: 'Find the sample size justification. Which assumptions determine the planned enrollment or event target?',
  },
  {
    id: 'interim',
    name: 'Interim analyses',
    label: 'Interim analyses',
    hint: 'Check whether an interim look was planned. If so, what triggers it and what decisions can follow?',
  },
  {
    id: 'others',
    name: 'Others',
    label: 'Other topics',
    hint: 'Look for a rule on analysis populations, safety or another design choice. Specify the topic when drafting.',
  },
] as const
export type MapTopic = (typeof mapTopics)[number]
export type TopicId = MapTopic['id']
export const topicCategory = (topic: MapTopic) =>
  Object.keys(categoryElements).find((k) => categoryElements[k] === topic.name) ?? 'Other'
export type MapItem = {
  d: Decision
  q: Question
  topic: TopicId
  detail: string
  needsEvidence: boolean
  reportId?: string
}
export const mapStages = [
  { id: 'all', label: 'All questions', matches: () => true },
  { id: 'review', label: 'In review', matches: (i: MapItem) => i.d.status === 'review' },
  { id: 'approved', label: 'Approved', matches: (i: MapItem) => i.d.status === 'approved' },
  { id: 'tested', label: 'Agent tested', matches: (i: MapItem) => !!i.reportId },
] as const
export type MapStage = (typeof mapStages)[number]

export function studyCoverage(data: Studio, projectId: string, trialId = '') {
  const project = data.projects.find((p) => p.id === projectId)
  const trials = data.trials.filter(
    (t) => project?.trialIds.includes(t.id) && (!trialId || trialId === t.id),
  )
  const allowed = new Set(trials.map((t) => t.id))
  const evidence = agentEvidence(data, projectId)
  const items: MapItem[] = []
  const represented = new Set<string>()
  let blank = 0
  for (const d of data.decisions) {
    if (d.projectId !== projectId || !allowed.has(d.trialId)) continue
    for (const q of d.questions) {
      if (!q.prompt.trim()) {
        blank++
        continue
      }
      const fields = designElementFields(q.element, d.category)
      const topic = mapTopics.find((t) => t.name === fields.design_element) ?? mapTopics[4]
      const index = q.aiSource?.evidenceIndex
      items.push({
        d,
        q,
        topic: topic.id,
        detail: fields.design_element_other,
        needsEvidence:
          !d.evidence.length ||
          d.evidence.some((e) => !e.sectionId.trim() || !e.quote.trim()) ||
          index === null ||
          (index !== undefined && !d.evidence[index]),
        reportId: evidence.get(q)?.reportId,
      })
      represented.add(d.trialId)
    }
  }
  return { trials, items, blank, represented: represented.size }
}

export function mapCells(items: MapItem[], stage: MapStage) {
  const cells = new Map<string, { items: MapItem[]; shown: MapItem[] }>()
  function get(trialId: string, topic: TopicId | 'all') {
    const key = JSON.stringify([trialId, topic])
    let cell = cells.get(key)
    if (!cell) {
      cell = { items: [], shown: [] }
      cells.set(key, cell)
    }
    return cell
  }
  for (const item of items) {
    for (const trial of [item.d.trialId, '']) {
      for (const topic of [item.topic, 'all'] as const) {
        const cell = get(trial, topic)
        cell.items.push(item)
        if (stage.matches(item)) cell.shown.push(item)
      }
    }
  }
  return get
}
