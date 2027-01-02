import { counterparts } from './agreement'
import { comparisonKey, scorePolicy } from './scoreCompatibility'
import type { Report, Mapping } from './calibration'
import type { Studio, Decision } from './types'

export const causes = {
  answer: 'Incomplete or wrong answer',
  rubric: 'Ambiguous scoring criterion',
  evidence: 'Evidence gap',
  question: 'Unclear question',
  other: 'Other observation',
}
export type FeedbackEvent = {
  id: string
  reportId: string
  questionId: string
  criterionId: string
  author: string
  time: string
  kind: 'note' | 'revision' | 'resolve' | 'reopen'
  cause: keyof typeof causes
  note: string
  before?: string
  after?: string
  agent?: string
  retestId?: string
}
export type Finding = {
  report: Report
  q: Mapping[number]
  c: Mapping[number]['criteria'][number]
  peers: Report[]
  events: FeedbackEvent[]
  disagreement: boolean
  closed: boolean
  flagged: boolean
  key: string
}
const keyOf = (report: string, question: string, criterion: string) =>
  JSON.stringify([report, question, criterion])

export function findings(data: Studio, projectId: string, reportId?: string): Finding[] {
  const history = new Map<string, FeedbackEvent[]>()
  for (const e of data.feedback || []) {
    const key = keyOf(e.reportId, e.questionId, e.criterionId)
    const rows = history.get(key) || []
    rows.push(e)
    history.set(key, rows)
  }
  const rows: Finding[] = []
  for (const report of data.calibrations || []) {
    if (
      report.mode === 'simulation' ||
      report.projectId !== projectId ||
      (reportId && report.id !== reportId)
    )
      continue
    const peers = counterparts(report, data)
    for (const q of report.links)
      for (const c of q.criteria) {
        const key = keyOf(report.id, q.questionId, c.criterionId)
        const events = history.get(key) || []
        const disagreement = peers.some((p) => p.verdicts[c.id] !== report.verdicts[c.id])
        // Keep the human scorecard directly addressable, but surface a paired dispute once.
        if (!reportId && report.mode === 'manual' && peers.length && !events.length) continue
        const closed = events.at(-1)?.kind === 'resolve'
        rows.push({
          report,
          q,
          c,
          peers,
          events,
          disagreement,
          closed,
          key,
          flagged: disagreement || report.verdicts[c.id] !== 'pass' || !!events.length,
        })
      }
  }
  return rows.sort(
    (a, b) =>
      Number(a.closed) - Number(b.closed) ||
      Number(b.disagreement) - Number(a.disagreement) ||
      Number(b.flagged) - Number(a.flagged) ||
      Date.parse(b.report.time) - Date.parse(a.report.time),
  )
}

export function canRevise(d: Decision | undefined, f: Finding) {
  const q = d?.questions.find((q) => q.id === f.q.questionId)
  const c = q?.criteria.find((c) => c.id === f.c.criterionId)
  return !!(
    d &&
    !f.closed &&
    d.projectId === f.report.projectId &&
    d.trialId === f.report.trialId &&
    d.id === f.q.decisionId &&
    d.status === 'approved' &&
    d.revision === f.q.revision &&
    d.history.some((h) => h.revision === d.revision) &&
    q?.prompt.trim() === f.q.prompt &&
    c &&
    c.scoring === (f.c.scoring ?? 'Add') &&
    c.text.trim() === f.c.text &&
    c.importance === f.c.importance &&
    c.dimension === f.c.dimension
  )
}

// Only this explicit authoring request can carry an expert's note to a model.
// The answering agent never sees the private rubric, scorecard or feedback.
export function revisionRequest(f: Finding, note: string) {
  return {
    mode: 'idea',
    text: [
      'Keep the original scenario and question. Refine the target scoring criterion in light of this feedback. Include that criterion first. Ground it only in the supplied evidence.',
      JSON.stringify({
        question: f.q.prompt,
        criterion: f.c.text,
        ...(f.c.scoring && { scoring: f.c.scoring }),
        dimension: f.c.dimension,
        importance: f.c.importance,
        reviewerFeedback: note.trim(),
      }),
    ].join('\n'),
    evidence: f.q.evidence.map((e) => e.quote),
  }
}
function attemptId(r: Report, data: Studio) {
  return r.mode === 'ai' ? data.aiGrades?.find((g) => g.id === r.gradeId)?.attemptId : r.attemptId
}
export function retests(data: Studio, f: Finding) {
  const base = f.report
  const revision = f.events.filter((e) => e.kind === 'revision').at(-1)
  // A later score in a preloaded study isn't a retest of a review that hasn't happened.
  const since =
    f.events.filter((e) => e.kind === 'revision' || e.kind === 'reopen').at(-1) || f.events[0]
  // Only an explicit revision permits tracking a changed rubric by stable IDs.
  // That follow-up records the new verdict, never a score delta.
  const keyFor = revision ? scorePolicy : comparisonKey
  const key = keyFor(base)
  if (!since || !key) return []
  const possible = base.scores.questions.find((row) => row.id === f.q.question)?.possible
  const reviewedAt = Math.max(Date.parse(base.time), Date.parse(since.time))
  const original = attemptId(base, data)
  return (data.calibrations || [])
    .flatMap((r) => {
      if (
        r.id === base.id ||
        r.mode === 'simulation' ||
        r.projectId !== base.projectId ||
        r.trialId !== base.trialId ||
        keyFor(r) !== key ||
        !(Date.parse(r.time) > reviewedAt) ||
        f.peers.some((peer) => peer.id === r.id)
      )
        return []
      const q = r.links.find(
        (q) => q.decisionId === f.q.decisionId && q.questionId === f.q.questionId,
      )
      const c = q?.criteria.find((c) => c.criterionId === f.c.criterionId)
      if (
        !q ||
        !c ||
        c.importance !== f.c.importance ||
        (c.scoring ?? 'Add') !== (f.c.scoring ?? 'Add') ||
        r.scores.questions.find((row) => row.id === q.question)?.possible !== possible ||
        q.revision < f.q.revision ||
        (revision && (q.revision <= f.q.revision || c.text.trim() === f.c.text.trim()))
      )
        return []
      const sameAttempt = !!original && attemptId(r, data) === original
      const publicChanged =
        r.instructionHash !== base.instructionHash ||
        q.prompt !== f.q.prompt ||
        r.taskId !== base.taskId
      if (sameAttempt && (publicChanged || r.answers[q.question] !== base.answers[f.q.question]))
        return []
      const changed = c.text !== f.c.text || c.dimension !== f.c.dimension
      return [{ report: r, q, c, publicChanged, changed, sameAttempt, verdict: r.verdicts[c.id] }]
    })
    .sort((a, b) => Date.parse(b.report.time) - Date.parse(a.report.time))
}

// Update the draft and append the record atomically. Never rewrite the graded snapshot.
export function recordFeedback(data: Studio, f: Finding, e: FeedbackEvent): Studio {
  const prior = data.feedback || []
  if (
    !data.calibrations?.some(
      (r) =>
        r.id === f.report.id &&
        r.projectId === f.report.projectId &&
        r.trialId === f.report.trialId &&
        r.mode !== 'simulation' &&
        r.links.some(
          (q) =>
            q.questionId === f.q.questionId &&
            q.decisionId === f.q.decisionId &&
            q.criteria.some((c) => c.criterionId === f.c.criterionId),
        ),
    ) ||
    !e.note.trim() ||
    !e.author.trim() ||
    e.reportId !== f.report.id ||
    e.questionId !== f.q.questionId ||
    e.criterionId !== f.c.criterionId ||
    f.report.mode === 'simulation' ||
    prior.some((x) => x.id === e.id)
  )
    throw Error('Check the feedback target and note.')
  const current = prior.filter(
    (x) =>
      x.reportId === e.reportId && x.questionId === e.questionId && x.criterionId === e.criterionId,
  )
  if (current.at(-1)?.id !== f.events.at(-1)?.id || f.closed !== (e.kind === 'reopen'))
    throw Error('The review changed. Open it again.')
  const revised = current.some((x) => x.kind === 'revision')
  if (
    (e.kind === 'resolve' && revised && !e.retestId) ||
    (e.retestId &&
      (e.kind !== 'resolve' || !retests(data, f).some((x) => x.report.id === e.retestId)))
  )
    throw Error('Select a matching follow-up scorecard before closing this revision.')
  const next = { ...data, feedback: [...prior, e] }
  if (e.kind !== 'revision') return next
  const d = data.decisions.find((d) => d.id === f.q.decisionId)
  const after = e.after?.trim()
  if (!d || !canRevise(d, f) || !after || after === f.c.text || e.before !== f.c.text)
    throw Error('Only the current approved criterion can start a new revision.')
  const draft: Decision = {
    ...d,
    status: 'draft',
    revision: d.revision + 1,
    author: e.author,
    updated: e.time,
    questions: d.questions.map((q) =>
      q.id !== e.questionId
        ? q
        : {
            ...q,
            criteria: q.criteria.map((c) => (c.id !== e.criterionId ? c : { ...c, text: after })),
          },
    ),
  }
  return { ...next, decisions: data.decisions.map((x) => (x === d ? draft : x)) }
}
