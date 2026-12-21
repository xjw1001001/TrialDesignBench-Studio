import { designElementFields } from './domain'
import type { MapTopic, TopicId } from './studyCoverage'
import type { Decision, Evidence, Trial } from './types'

export type Finding = {
  status: 'present' | 'absent' | 'uncertain' | 'conflict'
  summary: string
  evidence: Evidence[]
  related: { decisionId: string; questionId: string; label: string }[]
  scanned: number
}

// Broken glyph spacing and line wraps are common in extracted SAPs. Normalize
// for searching only. An evidence quote must be a contiguous original substring.
const compact = (s: string) => s.toLowerCase().replace(/[\s\u00ad\u200b‐‑-]+/g, '')
const topics: Record<TopicId, RegExp> = {
  endpoints:
    /primary(?:efficacy)?(?:endpoint|outcome|hypothes|objective|variable)|keysecondary|primaryestimand|主要终点|主要假设/,
  multiplicity:
    /multiplicity|multiple(?:hypothesis)?testing|testinghierarchy|hierarchicaltest|familywise|type(?:i|1)error|alphaspending|bonferroni|多重性/,
  'sample-size':
    /samplesize|statisticalpower|target(?:numberof)?events|(?:\d+%power|powerof\d+%)|样本量|把握度/,
  interim: /interim|groupsequential|earlystopping|stoppingbound|futility|期中分析|中期分析/,
  others:
    /analysis(?:sets?|population)|safetypopulation|randomi[sz]ation|stratification|treatmentemergent|censoring|missingdata|分析集|随机化/,
}
function monitoring(raw: string, normalized: string) {
  // Check acronym boundaries before joining letters ("valid SMBG" contains "dsmb").
  return (
    /data(?:and)?(?:safety)?monitoring(?:committee|board)|数据监查委员会/.test(normalized) ||
    /\b(?:i?dmc|dsmb)\b/i.test(raw) ||
    /\b(?:I\s*)?D\s*M\s*C\b|\bD\s*S\s*M\s*B\b/.test(raw)
  )
}
const references = /^(?:\d+(?:\.\d+)*\.?)?(?:references|bibliography|literaturecited|参考文献):?$/

function relatedItems(trial: Trial, topic: MapTopic, decisions: Decision[]) {
  const related: Finding['related'] = []
  for (const d of decisions) {
    if (d.trialId !== trial.id) continue
    for (const q of d.questions) {
      if (!q.prompt.trim()) continue
      const named = designElementFields(q.element, d.category).design_element === topic.name
      const raw = [q.element, q.label, q.prompt, ...q.criteria.map((c) => c.text)].join('|')
      const text = compact(raw)
      if (named || topics[topic.id].test(text) || (topic.id === 'interim' && monitoring(raw, text)))
        related.push({
          decisionId: d.id,
          questionId: q.id,
          label: (q.label.trim() || q.prompt.trim()).slice(0, 100),
        })
    }
  }
  return related
}

type Signal = 'absent' | 'present' | 'monitor' | 'candidate'
type Hit = { signal: Signal; evidence: Evidence }

// Require explicit prospective language. A committee review, a literature
// reference, an exploratory look or a keyword on its own cannot establish a plan.
function interimSignals(sentence: string, text: string): Signal[] {
  if (
    /[?？]$/.test(sentence) ||
    /\b(?:hypothetical|if|unless|whether|suppose|except|(?:prior|previous|other|another|earlier) (?:stud(?:y|ies)|trials?))\b/i.test(
      sentence,
    )
  )
    return ['candidate']
  const signs: Signal[] = []
  for (const match of text.matchAll(
    /interim(?:(?:efficacy|futility|statistical)(?:andfutility)?)?(?:analys[ie]s|looks?)/g,
  )) {
    const before = text.slice(0, match.index)
    const tail = text.slice(match.index! + match[0].length)
    if (
      /(?:unplanned|unscheduled|safety|exploratory|additional|further)$/.test(before) ||
      /^(?:for|of)safety/.test(tail)
    )
      continue
    const after = tail.replace(
      /^(?:for|of)(?:efficacy|futility|(?:the)?primaryendpoint|os|pfs)/,
      '',
    )
    const plan =
      /^(?:(?:is|are|hasbeen|havebeen)(?:planned|scheduled|prespecified)|(?:is|are)to(?:beconducted|beperformed|occur|takeplace)|will(?:be(?:conducted|performed|carriedout|undertaken)|occur|takeplace)|plannedat)/
    if (/(?:no|zero)(?:formal|efficacy|futility|statistical){0,2}$/.test(before)) {
      if (plan.test(after) || /^(?:planned)?(?:forthis(?:study|trial))?[.,;:]?$/.test(after))
        signs.push('absent')
    } else if (
      /no(?:formal)?(?:planned|prespecified|scheduled)(?:formal|efficacy|futility)?$/.test(
        before,
      ) ||
      /(?:willnot(?:perform|conduct)|doesnot(?:include|plan))(?:a|an|any)?(?:formal)?$/.test(
        before,
      ) ||
      /^(?:isnot|arenot|isn't|aren't|hasnotbeen|havenotbeen)(?:planned|scheduled)|^willnotbe(?:performed|conducted)/.test(
        after,
      )
    ) {
      signs.push('absent')
    } else if (
      plan.test(after) ||
      /(?:will(?:perform|conduct)|therewillbe|plans?to(?:perform|conduct)|protocol(?:prespecifies|specifies)|studyplans)(?:an?|one|two|three|\d+)?(?:formal)?$/.test(
        before,
      )
    )
      signs.push('present')
  }
  if (signs.length) return signs
  return [monitoring(sentence, text) ? 'monitor' : 'candidate']
}

function inspect(sectionId: string, source: string, topic: TopicId): Hit[] {
  const hits: Hit[] = []
  const interim = topic === 'interim'
  // Keep original offsets even for CRLF, and never span excluded table-of-contents lines.
  let text = source
  for (const line of source.matchAll(/^.+$/gm)) {
    if (references.test(compact(line[0]))) {
      text = source.slice(0, line.index)
      break
    }
  }
  for (const sentence of text.split(
    /(?<=[.!?;])\s+|\n\s*\n|(?<=[。！？；])|(?<=\.{3,}\s*\d{1,4})\r?\n/,
  )) {
    const quote = sentence.trim()
    if (quote.length > 1100) continue
    const normalized = compact(sentence)
    if (!topics[topic].test(normalized) && !(interim && monitoring(sentence, normalized))) continue
    if (/\.{3}|…/.test(normalized) || normalized.length < 12) continue
    const signals: Signal[] = interim ? interimSignals(sentence.trim(), normalized) : ['candidate']
    for (const signal of signals) hits.push({ signal, evidence: { sectionId, quote } })
  }
  return hits
}

function conclusion(hits: Hit[]) {
  const yes = hits.find((h) => h.signal === 'present')
  const no = hits.find((h) => h.signal === 'absent')
  const status: Finding['status'] =
    yes && no ? 'conflict' : no ? 'absent' : yes ? 'present' : 'uncertain'
  return { yes, no, status }
}

// Recheck only the excerpts the author kept. Dropping the key passage must also drop its claim.
export function interimStatus(evidence: Evidence[]): Finding['status'] {
  return conclusion(evidence.flatMap((e) => inspect(e.sectionId, e.quote, 'interim'))).status
}

export function investigate(trial: Trial, topic: MapTopic, decisions: Decision[]): Finding {
  const sections = trial.sections.filter((s) => s.text.trim())
  const hits = sections.flatMap((s) =>
    references.test(compact(s.title)) ? [] : inspect(s.id, s.text, topic.id),
  )
  const { yes, no, status } = conclusion(hits)
  const monitor =
    hits.find(
      (h) => h.signal === 'monitor' && h.evidence.sectionId === (no ?? yes)?.evidence.sectionId,
    ) ?? hits.find((h) => h.signal === 'monitor')
  const evidence: Evidence[] = []
  // Keep both sides of a conflict, then context. Never allow repeated mentions
  // on one page to displace a contrary finding on another page.
  for (const hit of [no, yes, monitor, ...hits]) {
    if (!hit) continue
    if (
      evidence.some((e) => e.sectionId === hit.evidence.sectionId && e.quote === hit.evidence.quote)
    )
      continue
    evidence.push(hit.evidence)
    if (evidence.length === 3) break
  }
  const summary =
    status === 'conflict'
      ? 'The source contains both positive and negative statements about interim analyses. Check the scope and amendment dates before drafting.'
      : status === 'absent'
        ? 'The source explicitly states that no interim analysis is planned. Confirm the scope of the statement.'
        : status === 'present'
          ? 'The source describes a planned interim analysis. Check its trigger and purpose against the cited passage.'
          : !evidence.length
            ? 'No clear passage was found in the available text. Check the original document before drawing a conclusion.'
            : monitor
              ? 'A monitoring committee is mentioned. This alone does not establish a planned interim analysis.'
              : 'Related passages found. Check the design and its scope in the source before drafting.'
  return {
    status,
    summary,
    evidence,
    related: relatedItems(trial, topic, decisions),
    scanned: sections.length,
  }
}
