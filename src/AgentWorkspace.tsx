import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  FileSearch,
  Plus,
  Sparkles,
} from 'lucide-react'
import { useApp, nav, Modal, urlD, ErrorBox } from './core'
import { Sources } from './editor'
import { AgentDiscussion } from './AgentDiscussion'
import { AgentPlan } from './AgentPlan'
import { investigate, type Finding } from './investigate'
import { mapTopics, type MapTopic, type TopicId } from './studyCoverage'
import {
  activePlan,
  agentPath,
  answerIssue,
  choices,
  confirmAnswer,
  findings,
  proposedAnswer,
  publicPrompts,
  recommended,
  sessionFor,
  topicFor,
  updateSession,
  type AgentSession,
  type Answer,
} from './agentSession'
import { mergeQuotes, sectionName } from './authoring'
import type { Trial, Evidence, Decision } from './types'
import type { Direction } from './agentProposals'
import './agentWorkspace.css'

export type SaveSession = (apply: (s: AgentSession) => AgentSession) => void

function Scope({
  t,
  work,
  save,
  ds,
}: {
  t: Trial
  work: AgentSession
  save: SaveSession
  ds: Decision[]
}) {
  const list = useMemo(
    () => mapTopics.map((topic) => ({ topic, finding: investigate(t, topic, ds) })),
    [t, ds],
  )
  const gaps = list.filter((row) => !row.finding.related.length).map((row) => row.topic.id)
  const suggested = gaps.length ? gaps : mapTopics.map((r) => r.id)
  const [scope, choose] = useState<TopicId[]>(work.scope.length ? work.scope : suggested)
  const all = scope.length === mapTopics.length
  function start() {
    const ordered = mapTopics.map((r) => r.id).filter((id) => scope.includes(id))
    save((s) => ({ ...s, scope: ordered }))
    nav(agentPath(t.id, ordered.find((id) => !activePlan(work, id)) || ordered[0]))
  }
  return (
    <section className="panel ag-panel">
      <div className="ag-eyebrow">
        <FileSearch size={16} /> Study scan · {list[0].finding.scanned} text sections
      </div>
      <h2>
        {ds.some((d) => d.questions.length)
          ? 'Where should we add coverage?'
          : 'Which topics should we start with?'}
      </h2>
      <p>
        I’ll show the supporting passages and ask one question at a time. Choose one or more topics.
      </p>
      <div className="ag-row ag-scope-tools">
        <button className="link" onClick={() => choose(all ? [] : mapTopics.map((t) => t.id))}>
          {all ? 'Clear selection' : 'Select all'}
        </button>
        <button className="link" onClick={() => choose(suggested)}>
          Use recommendation
        </button>
      </div>
      <div className="ag-options">
        {list.map(({ topic, finding }) => (
          <label className="ag-option" key={topic.id}>
            <input
              type="checkbox"
              checked={scope.includes(topic.id)}
              onChange={() =>
                choose(
                  scope.includes(topic.id)
                    ? scope.filter((id) => id !== topic.id)
                    : [...scope, topic.id],
                )
              }
            />
            <span>
              <b>{topic.label}</b>
              <small>
                {finding.evidence.length
                  ? finding.evidence.length + ' possible source passages'
                  : 'Needs a source check'}{' '}
                · {finding.related.length} related questions
              </small>
            </span>
            {activePlan(work, topic.id) ? (
              <em>Reviewed</em>
            ) : !finding.related.length ? (
              <em>Suggested</em>
            ) : null}
          </label>
        ))}
      </div>
      <div className="ag-row ag-end">
        <small>Suggestions favor topics without related questions.</small>
        <button className="btn brandbtn" disabled={!scope.length} onClick={start}>
          Check selected topics <ArrowRight />
        </button>
      </div>
    </section>
  )
}

function optionDetails(topic: MapTopic, f: Finding) {
  const negative = topic.id === 'interim' && f.status === 'absent'
  const monitored =
    negative &&
    f.evidence.some((e) => /idmc|dsmb|datamonitoringcommittee/i.test(e.quote.replace(/\s/g, '')))
  return {
    distinguish: monitored
      ? 'Ask whether committee monitoring implies a planned interim analysis.'
      : negative
        ? 'Distinguish a planned interim analysis from an ad hoc review.'
        : 'Test the difference between the documented rule and a similar concept.',
    scenario: negative
      ? 'A team proposes an early efficacy claim. Ask what the plan allows.'
      : 'Create a hypothetical case where one detail changes the decision.',
    extract: 'Ask for the exact rule, its scope and the supporting passage.',
    custom: 'Use a direction you add or select in the discussion.',
  }
}
function TopicStep({
  t,
  topic,
  work,
  save,
  ds,
}: {
  t: Trial
  topic: MapTopic
  work: AgentSession
  save: SaveSession
  ds: Decision[]
}) {
  const { user } = useApp()
  const f = useMemo(() => investigate(t, topic, ds), [t, topic, ds])
  const a = work.answers[topic.id] ?? proposedAnswer(topic, f)
  const [source, read] = useState<Evidence | null | undefined>()
  const [note, warn] = useState('')
  const scope = work.scope.includes(topic.id) ? work.scope : [...work.scope, topic.id]
  const next = scope.find((id) => id !== topic.id && !activePlan(work, id))
  const update = (patch: Partial<Answer>) => {
    warn('')
    save((s) => ({ ...s, scope, answers: { ...s.answers, [topic.id]: { ...a, ...patch } } }))
  }
  const toggle = (id: Direction) => {
    const selected = !a.recordOnly && a.directions.includes(id)
    update({
      recordOnly: false,
      directions: selected
        ? a.directions.filter((d) => d !== id)
        : a.recordOnly
          ? [id]
          : [...a.directions, id],
    })
  }
  const issue = answerIssue(t, topic, a)
  const ready = a.status === 'present' || a.status === 'absent'
  function confirm() {
    if (issue) return warn(issue)
    save((s) => confirmAnswer(s, topic, a, t, user))
    nav(agentPath(t.id, next || 'plan'))
  }
  const detail = optionDetails(topic, { ...f, status: a.status, evidence: a.evidence })
  const pick = recommended(topic, { ...f, status: a.status })
  const existing = publicPrompts(t, ds, topic)
  function attach(batch: Evidence[]) {
    const checked = batch.filter((e) =>
      t.sections.some((s) => s.id === e.sectionId && e.quote.trim() && s.text.includes(e.quote)),
    )
    const evidence = mergeQuotes(a.evidence, checked)
    if (
      checked.length !== batch.length ||
      evidence.length > 12 ||
      evidence.reduce((n, e) => n + e.quote.length, 0) > 30000
    ) {
      warn(
        'Select a shorter passage from the indexed text. Up to 12 exact excerpts and 30,000 characters can be used.',
      )
      return
    }
    update({ evidence })
  }
  const options: Direction[] = [
    pick,
    ...(['distinguish', 'scenario', 'extract', 'custom'] as Direction[]).filter((k) => k !== pick),
  ]
  const hits = mergeQuotes(f.evidence, a.evidence)
  return (
    <div className="ag-work">
      <div className="ag-main">
        <section className="panel ag-panel ag-finding">
          <div className="ag-row">
            <div className="ag-eyebrow">
              <FileSearch size={16} /> Local scan · {f.scanned} text sections
            </div>
            <button className="link" onClick={() => read(a.evidence[0] || null)}>
              <BookOpen /> Check source
            </button>
          </div>
          <h2>{topic.label}</h2>
          <p>{f.summary}</p>
          <div className="ag-excerpts">
            {hits.map((e, i) => {
              const checked = a.evidence.some(
                (x) => x.sectionId === e.sectionId && x.quote === e.quote,
              )
              return (
                <div className="ag-quote" key={i}>
                  <input
                    type="checkbox"
                    aria-label={'Use passage ' + (i + 1)}
                    checked={checked}
                    onChange={() => {
                      if (!checked) attach([e])
                      else
                        update({
                          evidence: a.evidence.filter(
                            (x) => x.sectionId !== e.sectionId || x.quote !== e.quote,
                          ),
                        })
                    }}
                  />
                  <button onClick={() => read(e)}>
                    <b>
                      {sectionName(t, e.sectionId)} <ChevronRight size={13} />
                    </b>
                    <span>{e.quote}</span>
                  </button>
                </div>
              )
            })}
          </div>
          {f.related.length > 0 && (
            <details className="ag-related">
              <summary>
                {f.related.length} possibly related{' '}
                {f.related.length === 1 ? 'question' : 'questions'} · Check for overlap
              </summary>
              {f.related.map((r) => (
                <a
                  key={r.decisionId + r.questionId}
                  href={'#' + urlD(r.decisionId, 'questions') + '/' + r.questionId}
                >
                  {r.label}
                  <ArrowRight size={13} />
                </a>
              ))}
            </details>
          )}
          <div className="ag-row ag-verdict">
            <label htmlFor="ag-verdict">Your finding</label>
            <select
              className="compact"
              id="ag-verdict"
              value={a.status}
              onChange={(e) => {
                const status = e.target.value as Finding['status']
                update({ status, recordOnly: status === 'conflict' || status === 'uncertain' })
              }}
            >
              {Object.entries(findings).map(([k, label]) => (
                <option value={k} key={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </section>
        <section className="panel ag-panel ag-ask">
          <div className="ag-eyebrow">
            <Sparkles size={16} /> Your choice · {scope.indexOf(topic.id) + 1} of {scope.length}
          </div>
          <h2>
            {!ready
              ? 'How should we handle this finding?'
              : a.status === 'absent'
                ? 'What should we test about this absence?'
                : 'What should the question test?'}
          </h2>
          <p>
            {ready
              ? 'Choose one or more directions. Each selection becomes one proposed question.'
              : 'Review the excerpts above and set your finding to draft a question. You can also leave it open.'}
          </p>
          {!ready && a.evidence.length > 0 && (
            <div className="ag-row ag-resolve">
              <button
                className="btn small soft"
                onClick={() => update({ status: 'present', recordOnly: false })}
              >
                The source supports this topic
              </button>
              <button
                className="btn small"
                onClick={() => update({ status: 'absent', recordOnly: false })}
              >
                Explicitly absent
              </button>
            </div>
          )}
          <div className="ag-options">
            {ready &&
              options.map((k) => (
                <label key={k} className="ag-option">
                  <input
                    type="checkbox"
                    checked={!a.recordOnly && a.directions.includes(k)}
                    onChange={() => toggle(k)}
                  />
                  <span>
                    <b>{choices[k]}</b>
                    <small>{detail[k]}</small>
                  </span>
                  {pick === k && <em>Recommended</em>}
                </label>
              ))}
            <label className="ag-option ag-skip">
              <input
                type="checkbox"
                checked={a.recordOnly || !ready}
                onChange={() => ready && update({ recordOnly: !a.recordOnly })}
                disabled={!ready}
              />
              <span>
                <b>Record finding only</b>
                <small>Keep this conclusion and its evidence without generating a question.</small>
              </span>
            </label>
          </div>
          {(note || issue) && (
            <p role="status" className="ag-warning">
              {note || issue}
            </p>
          )}
          <div className="ag-row ag-end">
            <a className="link" href={'#' + agentPath(t.id)}>
              <ArrowLeft /> Change topics
            </a>
            <button className="btn brandbtn" disabled={!!issue} onClick={confirm}>
              {next ? 'Confirm & continue' : a.recordOnly ? 'Record finding' : 'Review plan'}{' '}
              <ArrowRight />
            </button>
          </div>
        </section>
      </div>
      <aside className="ag-side">
        <AgentDiscussion
          difficulty={work.difficulty ?? 'standard'}
          onDifficulty={(difficulty) => save((s) => ({ ...s, difficulty }))}
          trial={t}
          topic={topic.name}
          evidence={a.evidence}
          existing={existing}
          turns={a.turns}
          onChange={(turns) => update({ turns })}
          onSource={read}
        />
        <div className="panel ag-side-info">
          <b>What happens next?</b>
          <p>
            {next
              ? 'Next topic · ' + topicFor(next).label
              : 'Review your plan, then choose AI drafting or editable local templates.'}
          </p>
          <p>
            Only selected excerpts and previewed inputs go to the model. Questions stay private
            until you save and submit them for review.
          </p>
        </div>
      </aside>
      {source !== undefined && (
        <Modal title={t.name + ' · Source evidence'} wide close={() => read(undefined)}>
          <div className="ag-source">
            <p>Select text to add it to this topic. {a.evidence.length} passages selected.</p>
            <ErrorBox error={note} />
            <Sources t={t} attach={attach} focus={source || undefined} evidenceOnly />
            <button className="btn brandbtn" onClick={() => read(undefined)}>
              Done <Check />
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function Workspace({ t, step }: { t: Trial; step?: string }) {
  const { project, data, edit } = useApp()
  const ds = useMemo(
    () => data.decisions.filter((d) => d.projectId === project.id && d.trialId === t.id),
    [data.decisions, project.id, t.id],
  )
  const work = sessionFor(t.id, project.agentSessions)
  const save: SaveSession = (apply) => edit((s) => updateSession(s, project.id, t.id, apply))
  const topic = mapTopics.find((x) => x.id === step)
  const scope = topic && !work.scope.includes(topic.id) ? [...work.scope, topic.id] : work.scope
  const total = work.scope.filter((id) => activePlan(work, id)).length
  const path = (id = '') => '#' + agentPath(t.id, id)
  return (
    <div className="agent-workspace">
      <div className="ag-row ag-top">
        <a href={'#trial/' + t.id} className="link">
          <ArrowLeft /> {t.name}
        </a>
        <a href={'#map?trial=' + encodeURIComponent(t.id)} className="link">
          Coverage map <ArrowRight />
        </a>
      </div>
      <h1>Agent workspace</h1>
      <p className="ag-subtitle">
        {t.sourceName} · {ds.reduce((n, d) => n + d.questions.length, 0)} existing questions · Local
        planning
      </p>
      <nav className="ag-progress" aria-label="Agent workflow">
        <a href={path()} aria-current={!step ? 'step' : undefined}>
          Topics
        </a>
        {scope.map((id) => (
          <a key={id} href={path(id)} aria-current={id === step ? 'step' : undefined}>
            {activePlan(work, id) && <CheckCircle2 size={14} />}
            {topicFor(id).label}
          </a>
        ))}
        {(scope.length > 0 || work.plans.length > 0) && (
          <a href={path('plan')} aria-current={step === 'plan' ? 'step' : undefined}>
            <ClipboardList size={15} /> Plan{' '}
            {total > 0 ? '· ' + total + (total === 1 ? ' topic' : ' topics') : ''}
          </a>
        )}
      </nav>
      {topic ? (
        <TopicStep
          key={t.id + '/' + topic.id}
          t={t}
          topic={topic}
          work={work}
          save={save}
          ds={ds}
        />
      ) : step === 'plan' ? (
        <AgentPlan t={t} work={work} ds={ds} save={save} />
      ) : (
        <div className="ag-work">
          <Scope t={t} work={work} save={save} ds={ds} />
          <aside className="ag-side">
            <div className="panel ag-panel ag-how">
              <div className="ag-eyebrow">
                <Sparkles size={16} /> How it works
              </div>
              <h3>Check the evidence</h3>
              <p>
                I’ll search the indexed study text and flag related questions. Check the cited pages
                before deciding.
              </p>
              <h3>Choose a direction</h3>
              <p>Pick a suggestion, add your own or ask the model to propose alternatives.</p>
              <h3>Review each draft</h3>
              <p>Nothing enters the question library or review queue automatically.</p>
              {!!work.plans.length && (
                <a className="btn small soft" href={path('plan')}>
                  Resume plan <ArrowRight />
                </a>
              )}
              <a className="link" href={'#trial/' + t.id}>
                <Plus /> Draft manually
              </a>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}

export function AgentWorkspace({ t, step }: { t: Trial; step?: string }) {
  const [pdf, setPdf] = useState<Trial>()
  const [failure, fail] = useState(false)
  useEffect(() => {
    if (!t.sourceUrl) return
    const abort = new AbortController()
    fetch('/api/pages/' + encodeURIComponent(t.id), { signal: abort.signal })
      .then((r) => {
        if (!r.ok) throw Error()
        return r.json()
      })
      .then((body) => {
        const pages: string[] = body.pages
        if (!Array.isArray(pages) || !pages.some((s) => s.trim())) throw Error()
        setPdf({
          ...t,
          sections: pages.map((text, i) => ({
            id: 'page-' + (i + 1),
            page: String(i + 1),
            section: '',
            title: 'Page ' + (i + 1),
            text,
          })),
        })
      })
      .catch(() => {
        if (!abort.signal.aborted) fail(true)
      })
    return () => abort.abort()
  }, [t])
  if (t.sourceUrl && !pdf && !failure) return <p>Reading local study pages…</p>
  return (
    <>
      {failure && (
        <p className="ag-warning">Original pages unavailable. Only study notes can be checked.</p>
      )}
      <Workspace t={pdf ?? t} step={step} />
    </>
  )
}
