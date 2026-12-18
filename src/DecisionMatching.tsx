import { useEffect, useMemo, useState } from 'react'
import { Check, GitFork, ArrowUpRight } from 'lucide-react'
import { AIAction } from './ai'
import { AutoText } from './AutoText'
import { Badge, urlD, useApp } from './core'
import { suggestMatches } from './decisionMatch'
import { coveragePayload, coverageResult } from './matchCoverage'
import { matchingInput, resolveAdvice, type Choice } from './placement'
import type { Content, Decision, Placement } from './types'
import './matching.css'

type Advice = ReturnType<typeof resolveAdvice>
const names = {
  new: 'Create new',
  existing: 'Use existing',
  extend: 'Extend decision',
  multiple: 'Link several',
}
const newChoice: Choice = { kind: 'new', ids: [] }

export function usePlacement(
  draft: Content,
  trialId: string,
  manual: Choice | undefined,
  select: (c: Choice | undefined) => void,
) {
  const { ds } = useApp()
  const [model, setModel] = useState<{ advice: Advice; model: string; key: string }>()
  const local = useMemo(() => {
    const candidates = ds.filter((d) => d.trialId === trialId)
    const suggestion = suggestMatches(draft, candidates)
    const byId = new Map(candidates.map((d) => [d.id, d]))
    const ordered = suggestion.ranked.map((r) => byId.get(r.id)!)
    const packet = matchingInput(draft, ordered)
    const key = JSON.stringify([
      packet.data,
      ordered.map((d) => [d.id, d.updated]),
      draft.questions[0].prompt,
      draft.rule,
      draft.scope,
      draft.exceptions,
    ])
    return { suggestion, ordered, packet, key, byId }
  }, [draft, ds, trialId])
  const ai = model?.key === local.key ? model : undefined
  const suggested = ai?.advice ?? local.suggestion
  // Prefer adding to an editable primary when a question covers more than one rule.
  const recommendation =
    suggested.kind === 'multiple'
      ? {
          ...suggested,
          ids: [...suggested.ids].sort(
            (a, b) =>
              Number(local.byId.get(b)?.status === 'draft') -
              Number(local.byId.get(a)?.status === 'draft'),
          ),
        }
      : suggested
  const { kind, ids, confidence, reason } = recommendation
  const recommended = local.byId.get(ids[0])
  const automatic: Choice | undefined =
    kind === 'new'
      ? newChoice
      : kind === 'existing' &&
          confidence === 'strong' &&
          recommended?.status === 'draft' &&
          (!ai || !local.packet.shortened)
        ? { kind, ids }
        : undefined
  const choice = manual ?? automatic
  const primary = local.byId.get(choice?.ids[0] ?? '')
  const exact = local.suggestion.duplicates.find((d) => d.exact)
  const agrees = choice && choice.kind === kind && choice.ids.join('|') === ids.join('|')
  const placement: Placement = {
    kind: choice?.kind ?? 'new',
    source: !agrees ? 'manual' : ai ? 'ai' : 'local',
    reason: !agrees ? 'The author chose a different placement.' : reason,
    ...(agrees && ai ? { model: ai.model } : {}),
  }
  return {
    ...local,
    ai,
    model,
    setModel,
    recommendation,
    recommended,
    choice,
    primary,
    select,
    placement,
    exact,
    manual,
  }
}

function Rule({ d }: { d: Decision }) {
  return (
    <details className="match-rule">
      <summary>
        Inspect rule · {d.questions.length} {d.questions.length === 1 ? 'question' : 'questions'} ·
        v{d.revision}
      </summary>
      <p>{d.rule || 'Rule not written yet.'}</p>
      {d.scope && (
        <p>
          <b>Scope</b> · {d.scope}
        </p>
      )}
      {d.exceptions && (
        <p>
          <b>Exceptions</b> · {d.exceptions}
        </p>
      )}
      {d.evidence.map((e, i) => (
        <blockquote key={i}>
          {e.sectionId} · {e.quote}
        </blockquote>
      ))}
    </details>
  )
}

type MatchState = ReturnType<typeof usePlacement>
export function DecisionMatching({ match, draft }: { match: MatchState; draft: Content }) {
  const { ordered, packet, ai, recommendation, recommended, select, choice, byId, primary, exact } =
    match
  const [editing, open] = useState(false)
  const [server, support] = useState<'checking' | 'match' | 'coverage' | 'offline'>('checking')
  const [err, fail] = useState('')
  const { ids, kind, confidence, reason } = recommendation
  const hasOptions = !!ordered.length
  useEffect(() => {
    if (!hasOptions) return
    const abort = new AbortController()
    fetch('/api/ai/status', { cache: 'no-store', signal: abort.signal })
      .then((r) => {
        if (!r.ok) throw Error()
        return r.json()
      })
      .then((s) => support(s.supportsMatch ? 'match' : 'coverage'))
      .catch(() => {
        if (!abort.signal.aborted) support('offline')
      })
    return () => abort.abort()
  }, [hasOptions])
  const coverage = server === 'coverage'
  const ready = server === 'match' || coverage
  let payload: object = packet.data,
    message = ''
  if (coverage && draft.questions[0].prompt.trim()) {
    try {
      payload = coveragePayload(packet.data)
    } catch (e) {
      message = (e as Error).message
    }
  }
  const matches = [...match.suggestion.duplicates, ...(ai?.advice.duplicates ?? [])].filter(
    (dup, i, list) =>
      list.findIndex((x) => x.decisionId === dup.decisionId && x.questionId === dup.questionId) ===
      i,
  )
  function choose(mode: Choice['kind'], primaryId = choice?.ids[0] || ids[0] || ordered[0]?.id) {
    const current = choice?.kind === 'multiple' ? choice.ids : ids
    const others =
      mode === 'multiple'
        ? (current.includes(primaryId) ? current : current.slice(1)).filter(
            (id) => id !== primaryId,
          )
        : []
    select(mode === 'new' ? newChoice : { kind: mode, ids: [primaryId, ...others] })
  }
  const shown = choice ? primary : recommended
  const proposed = choice?.kind ?? kind
  const secondary = (choice?.ids ?? ids).slice(1)
  return (
    <div className="match-card">
      <div className="match-head">
        <GitFork size={16} />
        <b>Decision matching</b>
        <span>
          {ai ? 'AI comparison' : 'Local check'} · {ordered.length} in this trial
        </span>
        {hasOptions && (
          <button className="link" aria-expanded={editing} onClick={() => open(!editing)}>
            {editing ? 'Done' : 'Change'}
          </button>
        )}
      </div>
      <div className="match-title">
        <strong>{choice ? names[proposed] : 'Suggested · ' + names[kind]}</strong>
        {shown && <Badge s={shown.status} />}
        {!match.manual && confidence === 'strong' && <span>Strong match</span>}
      </div>
      <b className="match-name">
        {shown ? shown.title || 'Untitled decision' : draft.title || 'Untitled decision'}
      </b>
      {secondary.map((id) => (
        <div key={id} className="match-name">
          + {byId.get(id)?.title}
        </div>
      ))}
      {!match.manual && <p>{reason}</p>}
      {match.manual && ai && (
        <p>
          AI suggestion · {names[kind]}
          {recommended ? ' · ' + recommended.title : ''}. {reason}
        </p>
      )}
      {shown && <Rule d={shown} />}
      {shown && shown.status !== 'draft' && (
        <p className="match-note">
          This starts revision {shown.revision + 1}. Version {shown.revision} stays in history.{' '}
          {shown.status === 'approved'
            ? 'This decision will leave Exports until the new revision is approved.'
            : shown.status === 'review'
              ? 'The current review will be replaced.'
              : ''}
        </p>
      )}
      {match.manual && (
        <button
          className="link"
          onClick={() => {
            select(undefined)
            open(false)
          }}
        >
          {ai ? 'Use AI suggestion' : 'Restore suggestion'}
        </button>
      )}
      {hasOptions && !editing && !choice && (
        <div className="match-actions">
          <button
            className="btn soft small"
            onClick={() => {
              choose(kind, ids[0])
              open(kind !== 'existing')
            }}
          >
            {names[kind]}
          </button>
          <button className="btn small" onClick={() => select(newChoice)}>
            Create new
          </button>
        </div>
      )}
      {editing && (
        <div className="match-edit">
          <label>
            Placement type
            <select
              aria-label="Placement type"
              value={choice?.kind ?? ''}
              onChange={(e) => choose(e.target.value as Choice['kind'])}
            >
              <option value="" disabled>
                Choose where to save
              </option>
              {(['new', 'existing', 'extend', 'multiple'] as const).map((k) => (
                <option key={k} value={k} disabled={k === 'multiple' && ordered.length < 2}>
                  {names[k]}
                </option>
              ))}
            </select>
          </label>
          {choice && choice.kind !== 'new' && (
            <label>
              Primary decision
              <select
                aria-label="Primary decision"
                value={primary?.id}
                onChange={(e) => choose(choice.kind, e.target.value)}
              >
                {ordered.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title || 'Untitled decision'} · v{d.revision} · {d.status}
                  </option>
                ))}
              </select>
            </label>
          )}
          {choice?.kind === 'multiple' && (
            <div className="match-secondary">
              <b>Secondary decisions</b>
              <p>Choose at least one. Only the primary decision owns and exports this question.</p>
              {ordered
                .filter((d) => d.id !== primary?.id)
                .map((d) => (
                  <label key={d.id} className="check">
                    <input
                      type="checkbox"
                      checked={secondary.includes(d.id)}
                      disabled={!d.rule.trim() || !d.title.trim()}
                      onChange={(e) =>
                        select({
                          ...choice,
                          ids: e.target.checked
                            ? [...choice.ids, d.id]
                            : choice.ids.filter((id) => id !== d.id),
                        })
                      }
                    />
                    <span>
                      {d.title || 'Untitled decision'} · v{d.revision}
                      <small>{d.rule || 'Complete the rule before linking.'}</small>
                    </span>
                  </label>
                ))}
            </div>
          )}
        </div>
      )}
      {choice?.kind === 'extend' && (
        <div className="match-edit">
          <label>
            Append to
            <select
              value={choice.extension?.field ?? 'exceptions'}
              onChange={(e) =>
                select({
                  ...choice,
                  extension: {
                    field: e.target.value as 'scope' | 'rule' | 'exceptions',
                    text: choice.extension?.text ?? '',
                  },
                })
              }
            >
              <option value="exceptions">Exceptions</option>
              <option value="scope">Scope</option>
              <option value="rule">Decision rule</option>
            </select>
          </label>
          <label>
            Additional condition
            <AutoText
              placeholder="State only the additional condition supported by your linked passage."
              value={choice.extension?.text ?? ''}
              onChange={(e) =>
                select({
                  ...choice,
                  extension: {
                    field: choice.extension?.field ?? 'exceptions',
                    text: e.target.value,
                  },
                })
              }
            />
          </label>
          <p>The existing text is retained. Review all affected questions before submission.</p>
        </div>
      )}
      {hasOptions && (
        <div className="match-ai">
          <AIAction
            label="Compare with AI"
            className="link"
            coverage={coverage}
            operation={coverage ? 'judge' : 'match'}
            disabled={!ready || !!message || !draft.questions[0].prompt.trim()}
            payload={payload}
            onResult={({ value, receipt }) => {
              try {
                const advice = resolveAdvice(
                  coverage ? coverageResult(value, packet.shortlist.length) : value,
                  packet.shortlist,
                )
                match.setModel({ key: match.key, advice, model: receipt.model })
                fail('')
                open(false)
              } catch (e) {
                fail((e as Error).message)
              }
            }}
          />
          <small>
            {server === 'offline'
              ? 'AI unavailable. Use the local comparison.'
              : (coverage ? 'Rule coverage · ' : '') +
                'Top ' +
                packet.shortlist.length +
                ' · Preview before sending'}
          </small>
        </div>
      )}
      {packet.shortened && hasOptions && (
        <small>
          AI comparison uses excerpts and omits rules copied from reference answers. Check the
          preview.
        </small>
      )}
      {match.model && !ai && (
        <small>This draft changed. Compare again for updated AI advice.</small>
      )}
      {(message || err) && <p role="alert">{message || err}</p>}
      {matches.length > 0 && (
        <div className="match-duplicates" role="status">
          <b>
            {exact
              ? 'Duplicate question · change the prompt to save'
              : 'Similar questions · check the scenario'}
          </b>
          {matches.map((m) => {
            const d = byId.get(m.decisionId)!
            const q = d.questions.find((item) => item.id === m.questionId)!
            return (
              <details key={d.id + ':' + q.id}>
                <summary>{q.label || d.title}</summary>
                <p>{q.prompt}</p>
                {'reason' in m && <p>{m.reason}</p>}
                <a
                  className="link"
                  target="_blank"
                  rel="noreferrer"
                  href={'#' + urlD(d.id, 'questions') + '/' + q.id}
                >
                  Open original <ArrowUpRight size={13} />
                </a>
              </details>
            )
          })}
        </div>
      )}
      {choice && (
        <div className="match-result">
          <Check size={14} />
          {primary
            ? 'Keep ' +
              primary.questions.length +
              ' existing question' +
              (primary.questions.length === 1 ? '' : 's') +
              ' and add one.'
            : 'Save as a separate decision.'}
        </div>
      )}
    </div>
  )
}
