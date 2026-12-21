import { useLayoutEffect, useRef, useState } from 'react'
import { Badge, ErrorBox, Empty, Modal, useApp, content, same, stamp, uid, now, urlD } from './core'
import type { Decision, Content, Trial, Review } from './types'
import { validateDecision } from './domain'
import { ClipboardCheck, MessageSquare, ArrowUpRight } from 'lucide-react'
import { hasChangedLink, placementLabel, RuleSnapshots } from './LinkedRules'
import { CriticButton } from './CriticAgent'

function Summary({ c, questionId, trial }: { c: Content; questionId?: string; trial?: Trial }) {
  const { ds } = useApp()
  const selected = useRef<HTMLDetailsElement>(null)
  useLayoutEffect(() => {
    const details = selected.current
    if (!details) return
    details.open = true
    details.querySelector('summary')?.focus({ preventScroll: true })
    details.scrollIntoView({ block: 'start' })
  }, [questionId])
  return (
    <div className="summary">
      <div className="field">Primary decision · {c.category}</div>
      <p>{c.title || 'Untitled decision'}</p>
      <div className="field">Decision rule</div>
      <p>{c.rule}</p>
      <div className="field">When it applies</div>
      <p>{c.scope}</p>
      {c.exceptions && (
        <>
          <div className="field">Exceptions</div>
          <p>{c.exceptions}</p>
        </>
      )}
      <div className="field">Evidence · {c.evidence.length}</div>
      {c.evidence.map((e, i) => (
        <blockquote key={i}>{e.quote}</blockquote>
      ))}
      <div className="field">Questions & scoring criteria · {c.questions.length}</div>
      {c.questions.map((q, i) => (
        <details
          className="questionDetail"
          key={q.id}
          ref={q.id === questionId ? selected : undefined}
          style={q.id === questionId ? { scrollMarginTop: 72 } : undefined}
        >
          <summary>
            Q{i + 1} · {q.label} ({q.criteria.length})
            {!!q.linkedDecisions?.length && <> · {q.linkedDecisions.length + 1} decisions</>}
            {hasChangedLink(q, ds) && <span className="rule-changed"> · Linked rule changed</span>}
          </summary>
          <p>{q.prompt}</p>
          <RuleSnapshots q={q} />
          {trial && 'id' in c && (
            <CriticButton trial={trial} content={c} question={q} decision={c as Decision} />
          )}
          {q.referenceAnswer && (
            <div className="sample">
              <b>Reference answer · private</b>
              <p style={{ whiteSpace: 'pre-wrap' }}>{q.referenceAnswer}</p>
            </div>
          )}
          {q.criteria.map((a, j) => (
            <div key={a.id} className="sample">
              <b>
                C{j + 1} · {a.importance} · {a.scoring} {a.dimension}
              </b>
              <p>{a.text}</p>
            </div>
          ))}
        </details>
      ))}
    </div>
  )
}
export function ReviewPanel({ d, t }: { d: Decision; t: Trial }) {
  const { patch, data, user, dialog, toast } = useApp(),
    [target, pick] = useState('Decision'),
    [msg, input] = useState(''),
    [error, bad] = useState(''),
    [approve, ask] = useState(false)
  const mine = same(user, d.author)
  const flow=data.projects.find(p=>p.id===d.projectId)?.guided?.find(s=>s.id===d.guidedId&&s.revision===d.revision)
  if(flow&&d.status==='review'&&flow.step===3)return <section className="panel block stack">
    <h2>Independent review · v{d.revision}</h2>
    <p>Open this submission with its protocol evidence, comparison, feedback and three required checks.</p>
    <a className="btn brandbtn" href={'#workflow/'+flow.id}>Continue guided review</a>
  </section>
  const comments = data.reviews.filter((r) => r.decisionId === d.id)
  function send(action: Review['action']) {
    if (!msg.trim() && action !== 'approved') return bad('Write a note before posting.')
    if (action !== 'comment' && (mine || d.status !== 'review'))
      return bad('A different profile must review the submitted revision.')
    if (action === 'approved') {
      const errs = validateDecision(d)
      if (errs.length) return bad(errs.join(' '))
    }
    const r: Review = {
      action,
      reviewer: user,
      note: msg.trim(),
      target: action === 'approved' ? 'Decision' : target,
      revision: d.revision,
      id: uid(),
      decisionId: d.id,
      time: now(),
    }
    patch(d.id, action === 'comment' ? {} : { status: action }, r)
    input('')
    bad('')
    ask(false)
    toast(
      action === 'approved'
        ? 'Revision approved'
        : action === 'changes'
          ? 'Changes requested'
          : 'Comment saved',
    )
  }
  return (
    <div className="review-grid">
      <section className="panel block">
        <div className="between">
          <h2>Review revision {d.revision}</h2>
          <a className="link" href={'#' + urlD(d.id)}>
            Inspect source <ArrowUpRight />
          </a>
        </div>
        <Summary c={d} trial={t} questionId={location.hash.split('?')[0].split('/')[3]} />
      </section>
      <div className="stack">
        <section className="panel block stack">
          <div className="between">
            <h2>Reviewer</h2>
            <button className="link" onClick={() => dialog('profile')}>
              Switch profile
            </button>
          </div>
          <p className="hint">{user} · Local simulation</p>
          {d.status === 'review' && mine && (
            <div className="warning">
              The author cannot approve this revision. Switch to a different reviewer profile to
              simulate an independent review.
            </div>
          )}
          {d.status !== 'review' && (
            <div className="info">
              {d.status === 'approved' ? (
                <>
                  Approved.{' '}
                  <a className="link" href={'#exports/' + t.id}>
                    Build or export this trial <ArrowUpRight size={14} />
                  </a>
                </>
              ) : d.status === 'draft' ? (
                'Submit this draft to enable approval.'
              ) : (
                'Changes requested. Start a revision to address feedback.'
              )}
            </div>
          )}
          <label>
            Comment on
            <select value={target} onChange={(e) => pick(e.target.value)}>
              <option>Decision</option>
              <option>Evidence</option>
              {d.questions.map((q, i) => (
                <optgroup key={q.id} label={'Q' + (i + 1) + ' · ' + q.label}>
                  <option>{'Q' + (i + 1) + ' · Decision placement'}</option>
                  <option>{'Q' + (i + 1) + ' · Prompt'}</option>
                  {q.criteria.map((c, j) => (
                    <option key={c.id}>{'Q' + (i + 1) + ' · Criterion ' + (j + 1)}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <textarea
            aria-label="Review note"
            rows={4}
            placeholder="Explain a change or record your assessment…"
            value={msg}
            onChange={(e) => input(e.target.value)}
          />
          <ErrorBox error={error} />
          <div className="actions">
            <button className="btn" onClick={() => send('comment')}>
              <MessageSquare />
              Comment
            </button>
          </div>
          {d.status === 'review' && !mine && (
            <div className="review-actions">
              <button className="btn" onClick={() => send('changes')}>
                Request changes
              </button>
              <button className="btn brandbtn" onClick={() => ask(true)}>
                <ClipboardCheck />
                Approve
              </button>
            </div>
          )}
        </section>
        <section className="panel block">
          <h2>Activity · {comments.length}</h2>
          {comments.map((r) => (
            <div key={r.id} className="sample">
              <b>{r.reviewer}</b>
              <small>
                {stamp(r.time)} · v{r.revision} · {r.target}
              </small>
              {r.action !== 'comment' && <Badge s={r.action} />}
              <p>{r.note}</p>
            </div>
          ))}
          {!comments.length && <p className="hint pad">No review notes yet.</p>}
        </section>
      </div>
      {approve && (
        <Modal title={'Approve revision ' + d.revision + '?'} close={() => ask(false)}>
          <p>
            This confirms that you reviewed the evidence, rule, decision links and{' '}
            {d.questions.length} question
            {d.questions.length === 1 ? '' : 's'}. The decision becomes eligible for local export.
            Local display names are not authenticated identities.
          </p>
          <div className="modalfoot">
            <button className="btn" onClick={() => ask(false)}>
              Cancel
            </button>
            <button className="btn brandbtn" onClick={() => send('approved')}>
              Confirm approval
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
function flatten(c: Content) {
  const rows: Record<string, string> = {
    Title: c.title,
    Category: c.category,
    Rule: c.rule,
    Scope: c.scope,
    Exceptions: c.exceptions,
  }
  c.evidence.forEach((e, i) => (rows['Evidence ' + (i + 1)] = e.sectionId + ' · ' + e.quote))
  c.questions.forEach((q, i) => {
    const key = 'Q' + (i + 1)
    rows[key + ' · Question'] = [q.label, q.kind, q.element, q.prompt].join(' · ')
    if (q.placement)
      rows[key + ' · Initial placement'] = [placementLabel(q.placement), q.placement.reason]
        .filter(Boolean)
        .join('\n')
    q.linkedDecisions?.forEach((link, j) => {
      rows[key + ' · Additional decision ' + (j + 1)] = [
        link.title + ' · v' + link.revision,
        link.rule,
        link.scope && 'Scope · ' + link.scope,
        link.exceptions && 'Exceptions · ' + link.exceptions,
      ]
        .filter(Boolean)
        .join('\n')
    })
    if (q.referenceAnswer) rows[key + ' · Reference answer'] = q.referenceAnswer
    q.criteria.forEach(
      (v, j) =>
        (rows[key + ' · Criterion ' + (j + 1)] = [v.dimension, v.scoring, v.importance, v.text]
          .filter(Boolean)
          .join(' · ')),
    )
  })
  return rows
}
export function HistoryPanel({ d }: { d: Decision }) {
  const choices = [
    ...d.history.map((h) => ({ ...h, name: 'v' + h.revision + ' · ' + stamp(h.submitted) })),
    ...(d.status === 'draft'
      ? [
          {
            revision: d.revision,
            name: 'v' + d.revision + ' · Working draft',
            content: content(d),
            author: d.author,
          },
        ]
      : []),
  ]
  const [first, a] = useState(Math.max(0, choices.length - 2)),
    [last, b] = useState(choices.length - 1)
  const old = flatten(choices[first].content),
    cur = flatten(choices[last].content)
  const diffs = [...new Set([...Object.keys(old), ...Object.keys(cur)])].filter(
    (k) => old[k] !== cur[k],
  )
  return (
    <div className="panel block versions">
      <h2>Version history</h2>
      <p className="hint pad">
        Each submission saves a locked copy. Compare any two revisions with the current draft
        included.
      </p>
      {choices.length === 1 ? (
        <>
          <div className="info">
            Only one version is available. New submissions create additional snapshots.
          </div>
          <Summary c={choices[0].content} />
        </>
      ) : (
        <>
          <div className="diff-head">
            <label>
              Earlier version
              <select value={first} onChange={(e) => a(+e.target.value)}>
                {choices.map((c, i) => (
                  <option key={i} value={i} disabled={i >= last}>
                    {c.name} · {c.author}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Later version
              <select value={last} onChange={(e) => b(+e.target.value)}>
                {choices.map((c, i) => (
                  <option key={i} value={i} disabled={i <= first}>
                    {c.name} · {c.author}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!diffs.length ? (
            <Empty title="No content changes" />
          ) : (
            diffs.map((k) => (
              <div className="diff" key={k}>
                <b>{k}</b>
                <div>
                  <p>{old[k] || '—'}</p>
                  <p>{cur[k] || '—'}</p>
                </div>
              </div>
            ))
          )}
          {[first, last].map((index) => (
            <details key={index}>
              <summary>
                Full {index === first ? 'earlier' : 'later'} version · v{choices[index].revision}
              </summary>
              <Summary c={choices[index].content} />
            </details>
          ))}
        </>
      )}
    </div>
  )
}
