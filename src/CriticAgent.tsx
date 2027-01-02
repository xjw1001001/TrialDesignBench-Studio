import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ListChecks, Plus, Save, X } from 'lucide-react'
import { AIAction, supportsCritic } from './ai'
import { findPassages, sectionName, singleLine, type Difficulty } from './authoring'
import { ErrorBox, Marked, Modal, now, stamp, uid, useApp, urlD } from './core'
import {
  actions,
  blocked,
  criticPayload,
  freshProbe,
  readCritique,
  recordCritique,
  reviewKeys,
  verified,
} from './critic'
import type { CriticReport, Critique, Probe } from './critic'
import { criticChecks, type CriticFinding } from './criticChecks'
import { CriticTests, TestCase } from './CriticTests'
import { matchRange } from './search'
import type { Content, Criterion, Decision, Evidence, Question, Trial } from './types'
import './critic.css'
import { CalibrationLink } from './judgeCalibration/Launch'
import { scoringVersion } from './scoringVersion'
import { onProtocol } from './guided/protocol'

type Props = {
  trial: Trial
  content: Content
  question: Question
  decision?: Decision
  difficulty?: Difficulty
}
export function CriticButton(props: Props) {
  const [open, set] = useState(false)
  return (
    <>
      <button type="button" className="btn small" onClick={() => set(true)}>
        <ListChecks />
        Critic Agent
      </button>
      <CalibrationLink decision={props.decision} question={props.question.id} />
      {open &&
        createPortal(
          <CriticDialog key={props.question.id} {...props} close={() => set(false)} />,
          document.body,
        )}
    </>
  )
}

function Findings({ rows, criteria }: { rows: CriticFinding[]; criteria: Criterion[] }) {
  return (
    <div className="ca-box">
      {!rows.length && (
        <p className="hint">No issues flagged by this check. Human review still applies.</p>
      )}
      {rows.map((f, i) => (
        <article key={i} className={'ca-finding ca-' + f.severity}>
          <small>
            {f.severity} · {f.category}
            {f.criterionIndex !== null && ' · C' + (f.criterionIndex + 1)}
            {f.sourceIndex !== null && ' · Passage ' + (f.sourceIndex + 1)}
          </small>
          <p>
            <b>{f.issue}</b>
          </p>
          {f.quote && <blockquote>{f.quote}</blockquote>}
          {f.criterionIndex !== null && <p className="hint">{criteria[f.criterionIndex]?.text}</p>}
          <p>{f.suggestion}</p>
        </article>
      ))}
    </div>
  )
}

function Rubric({ criteria }: { criteria: Criterion[] }) {
  return (
    <details className="ca-rubric">
      <summary>Scoring criteria · {criteria.length}</summary>
      {criteria.map((c, i) => (
        <div key={i}>
          <small>
            C{i + 1} · {c.scoring} · {c.importance} {c.dimension}
            {scoringVersion() === '2' && <> · {c.id}</>}
          </small>
          <p>{c.text}</p>
        </div>
      ))}
    </details>
  )
}

function PassagePicker({
  t,
  q,
  selected,
  change,
}: {
  t: Trial
  q: Question
  selected: Evidence[]
  change: (v: Evidence[]) => void
}) {
  const [search, set] = useState('')
  const options = useMemo(() => {
    if (!search.trim()) return findPassages(t.sections, q.prompt)
    const page = /^(?:page\s*)?([1-9]\d*)$/i.exec(search.trim())?.[1]
    if (page) {
      const pages = t.sections.filter((s) => s.page === page && s.text.trim())
      if (pages.length) return pages.map((s) => ({ sectionId: s.id, quote: s.text.trim() }))
    }
    return t.sections
      .flatMap((s) => {
        const match = matchRange(s.text, search)
        if (!match) return []
        const start = Math.max(0, match[0] - 360)
        return [
          { sectionId: s.id, quote: s.text.slice(start, Math.max(match[1], start + 1650)).trim() },
        ]
      })
      .slice(0, 12)
  }, [search, t, q])
  return (
    <details className="ca-picker">
      <summary>
        {selected.length
          ? 'Review selected passages · ' + selected.length
          : 'Choose source passages'}
      </summary>
      <div className="ca-body">
        <p className="hint">
          Use exact excerpts from {t.sourceName || 'the indexed source'} for this critique only.
          Check tables and symbols against the original. Selections here leave the decision
          unchanged.
        </p>
        {selected.map((e, i) => (
          <div className="ca-quote" key={i}>
            <details>
              <summary>
                Passage {i + 1} · {sectionName(t, e.sectionId)}
              </summary>
              <blockquote>{e.quote}</blockquote>
            </details>
            <button
              className="icon"
              aria-label={'Remove passage ' + (i + 1)}
              onClick={() => change(selected.filter((_, j) => i !== j))}
            >
              <X />
            </button>
          </div>
        ))}
        <input
          type="search"
          value={search}
          onChange={(e) => set(e.target.value)}
          placeholder="Search source text or try a page number"
          aria-label="Search source text"
        />
        <small>
          {search.trim() ? 'Matching excerpts' : 'Suggested excerpts from the question wording'} ·{' '}
          {options.length}
        </small>
        {options.map((e, i) => {
          const picked = selected.some((v) => v.sectionId === e.sectionId && v.quote === e.quote)
          const text = singleLine(e.quote)
          const start = Math.max(0, (matchRange(text, search)?.[0] ?? 0) - 60)
          return (
            <div className="ca-quote" key={e.sectionId + '-' + i}>
              <details>
                <summary>
                  {sectionName(t, e.sectionId)}
                  <p className="ca-preview">
                    {start > 0 && '…'}
                    <Marked text={text.slice(start, start + 170)} needle={search} />
                    {text.length > start + 170 && '…'}
                  </p>
                </summary>
                <blockquote>
                  <Marked text={e.quote} needle={search} />
                </blockquote>
              </details>
              <button
                className="btn small"
                disabled={picked || selected.length >= 12}
                onClick={() => change([...selected, e])}
              >
                {picked ? (
                  'Added'
                ) : (
                  <>
                    <Plus />
                    Use
                  </>
                )}
              </button>
            </div>
          )
        })}
        {!options.length && <p>Try a shorter phrase or check the original source.</p>}
      </div>
    </details>
  )
}

function PastReport({
  report: r,
  keys,
  retest,
  first,
}: {
  report: CriticReport
  keys?: { itemKey: string; taskKey: string }
  retest: () => void
  first: boolean
}) {
  const same = keys?.itemKey === r.itemKey
  return (
    <details className="ca-case" open={first}>
      <summary>
        {actions[r.action]} · {stamp(r.time)} · {r.user}
      </summary>
      <div className="ca-body">
        <small>
          Revision {r.revision} ·{' '}
          {keys
            ? same
              ? 'Current item'
              : 'Earlier version · ratings are historical'
            : 'Checking version…'}
        </small>
        {r.note && <p className="ca-text">{r.note}</p>}
        <details>
          <summary>Saved question and evidence</summary>
          <p className="ca-text">{r.prompt}</p>
          {r.rule && <p className="ca-text">Decision rule · {r.rule}</p>}
          <Rubric criteria={r.criteria} />
          {r.evidence.map((e, i) => (
            <blockquote key={i}>
              Passage {i + 1} · {e.sectionId}
              {'\n'}
              {e.quote}
            </blockquote>
          ))}
        </details>
        <h3>Local checks</h3>
        <Findings rows={r.local} criteria={r.criteria} />
        {r.model && (
          <>
            <h3>Critic · {r.model.receipt.model}</h3>
            <Findings rows={r.model.findings} criteria={r.criteria} />
          </>
        )}
        {!!r.probes.length && (
          <>
            <h3>Saved test answers</h3>
            {r.probes.map((p, i) => (
              <TestCase key={i} probe={p} criteria={r.criteria} />
            ))}
            {keys?.taskKey === r.taskKey ? (
              <button className="btn small" onClick={retest}>
                Retest these answers with the current rubric
              </button>
            ) : (
              keys && (
                <p className="hint">The question or source changed. Create new test answers.</p>
              )
            )}
          </>
        )}
      </div>
    </details>
  )
}

function CriticDialog({
  difficulty,
  trial: original,
  content: d,
  question: q,
  decision,
  close,
}: Props & { close: () => void }) {
  const trial = useMemo(() => onProtocol(original, d.evidence), [original, d.evidence])
  // A saved note and a PDF page can share a page number. Keep the approved source identity.
  const approvedNotes =
    decision?.status === 'approved' &&
    d.evidence.length > 0 &&
    d.evidence.every((e) => !e.sectionId.startsWith('page-')) &&
    verified(trial, d.evidence).length === d.evidence.length
  const readPages = !!trial.sourceUrl && !approvedNotes
  const { ds, user, edit, project } = useApp()
  const [tab, setTab] = useState<'check' | 'tests' | 'history'>('check')
  const [model, setModel] = useState<Critique>()
  const [probes, setProbes] = useState<Probe[]>([])
  const [draftAnswer, writeAnswer] = useState('')
  const [draftTarget, setDraftTarget] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [action, setAction] = useState<CriticReport['action']>('investigate')
  const [error, bad] = useState('')
  const [available, enable] = useState<boolean>()
  const [saved, markSaved] = useState(false)
  const [discard, ask] = useState(false)
  const [keys, setKeys] = useState<{ itemKey: string; taskKey: string }>()
  const [source, setSource] = useState<Trial | undefined>(readPages ? undefined : trial)
  const [lost, failed] = useState(false)
  const [chosen, pick] = useState<Evidence[]>()
  const top = useRef<HTMLDivElement>(null)
  const history = (project.criticReports ?? []).filter(
    (r) => r.decisionId === decision?.id && r.trialId === trial.id && r.questionId === q.id,
  )
  useEffect(() => {
    void supportsCritic().then(enable)
  }, [])
  useEffect(() => {
    if (!readPages) {
      setSource(trial)
      return
    }
    const abort = new AbortController()
    fetch('/api/pages/' + encodeURIComponent(trial.id), { signal: abort.signal })
      .then(async (res) => {
        if (!res.ok) throw Error()
        const pages: string[] = (await res.json()).pages
        if (!Array.isArray(pages) || !pages.some((p) => p.trim())) throw Error()
        setSource({
          ...trial,
          sections: pages.map((text, i) => ({
            text,
            id: 'page-' + (i + 1),
            page: String(i + 1),
            title: 'PDF page ' + (i + 1),
            section: '',
          })),
        })
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          failed(true)
          setSource({ ...trial, sections: [] })
        }
      })
    return () => abort.abort()
  }, [trial, readPages])
  useEffect(() => {
    if (!decision || !source) return
    let active = true
    reviewKeys(source, decision, q)
      .then((k) => {
        if (active) setKeys(k)
      })
      .catch(() => bad('Could not identify this revision. Reopen the question before saving.'))
    return () => {
      active = false
    }
  }, [source, decision, q])
  const t = source ?? trial
  const selected = chosen ?? verified(t, d.evidence)
  const input = { ...criticPayload(q, d, t, selected), difficulty }
  const checks = useMemo(() => criticChecks(q, d, t, ds), [q, d, t, ds])
  const reason =
    blocked(input) ||
    (checks.some((c) => c.category === 'leakage')
      ? 'Remove the suspected answer key from the public prompt before asking the model.'
      : '')
  const incomplete = !!draftAnswer.trim()
  const dirty =
    incomplete ||
    (!saved && (!!model || !!probes.length || !!note.trim() || action !== 'investigate'))
  function jump(next: typeof tab) {
    setTab(next)
    ask(false)
    top.current?.closest('dialog')?.scrollTo(0, 0)
  }
  function update(ps: Probe[]) {
    markSaved(false)
    setProbes(ps)
  }
  function save() {
    if (!decision || !keys || saved || incomplete) return
    const report: CriticReport = {
      id: uid(),
      time: now(),
      user,
      decisionId: decision.id,
      trialId: t.id,
      questionId: q.id,
      revision: decision.revision,
      ...keys,
      prompt: q.prompt,
      rule: d.rule,
      criteria: q.criteria,
      evidence: selected.map(({ quote, sectionId }) => ({ quote, sectionId })),
      local: checks,
      model,
      probes,
      action,
      note: note.trim(),
    }
    edit((s) => recordCritique(s, project.id, report))
    markSaved(true)
    jump('history')
  }
  function reset() {
    setModel(undefined)
    setProbes([])
    setAction('investigate')
    setNote('')
    markSaved(false)
    pick(undefined)
    bad('')
    jump('check')
  }
  return (
    <Modal title="Critic Agent" wide close={() => (dirty ? ask(true) : close())}>
      <div className="ca" ref={top}>
        <div className="ca-id">
          <b>
            {trial.name} · {q.label || 'Question'}
          </b>
          <small>{decision ? 'Revision ' + decision.revision : 'Unsaved draft'}</small>
        </div>
        {scoringVersion() === '2' && decision?.status === 'approved' && (
          <div className="ca-id">
            <small>Uses matching saved test answers. Save your critique and wait for Studio to finish saving first.</small>
            {!dirty && <CalibrationLink decision={decision} question={q.id} />}
          </div>
        )}
        <nav aria-label="Critique sections" className="ca-tabs">
          <button aria-pressed={tab === 'check'} onClick={() => jump('check')}>
            Findings · {checks.length + (model?.findings.length ?? 0)}
          </button>
          <button aria-pressed={tab === 'tests'} onClick={() => jump('tests')}>
            Test answers · {probes.length}
          </button>
          {decision && (
            <button aria-pressed={tab === 'history'} onClick={() => jump('history')}>
              History · {history.length}
            </button>
          )}
        </nav>
        <ErrorBox error={error} />
        {tab !== 'history' && (
          <div className="ca-question">
            <p className="ca-text">{q.prompt || 'No prompt yet.'}</p>
            <Rubric criteria={q.criteria} />
          </div>
        )}
        {tab === 'check' && (
          <>
            {model ? (
              <>
                <div className="ca-id">
                  <h3>Model findings</h3>
                  <small>
                    {model.receipt.model} · {stamp(model.receipt.time)}
                  </small>
                </div>
                <Findings rows={model.findings} criteria={q.criteria} />
                <details>
                  <summary>Passages reviewed · {selected.length}</summary>
                  {selected.map((e, i) => (
                    <blockquote key={i}>
                      {sectionName(t, e.sectionId)}
                      {'\n'}
                      {e.quote}
                    </blockquote>
                  ))}
                </details>
                {!!model.challenges.length && (
                  <button className="btn soft" onClick={() => jump('tests')}>
                    Inspect four synthetic answers
                  </button>
                )}
              </>
            ) : (
              <section className="ca-setup">
                {source && !lost && (
                  <PassagePicker
                    t={t}
                    q={q}
                    selected={selected}
                    change={(es) => {
                      markSaved(false)
                      pick(es)
                    }}
                  />
                )}
                {lost && (
                  <div className="warning">
                    Original pages unavailable. The model can only check internal consistency.
                  </div>
                )}
                <div className="ca-ask">
                  <AIAction
                    operation="critic"
                    label="Ask Critic Agent"
                    payload={input}
                    disabled={!source || !!reason || available !== true}
                    reason={reason}
                    onResult={(result) => {
                      try {
                        const next = readCritique(result, input)
                        setModel(next)
                        update([...next.challenges.map((c) => freshProbe(c)), ...probes])
                        bad('')
                        jump('check')
                      } catch (e) {
                        bad((e as Error).message)
                      }
                    }}
                  />
                  <small>
                    {!source
                      ? 'Reading local PDF pages…'
                      : available === false
                        ? 'Restart the local Studio service to enable model critiques. Local checks still work.'
                        : reason ||
                          (selected.length
                            ? 'Review the selected evidence and generate four test answers. Preview before sending.'
                            : 'Without passages, the model checks wording and scoring only. Select evidence for four test answers.')}
                  </small>
                </div>
              </section>
            )}
            <div className="ca-id">
              <h3>Local checks</h3>
              <small>Original question links · no model call</small>
            </div>
            <Findings rows={checks} criteria={q.criteria} />
          </>
        )}
        {tab === 'tests' && (
          <CriticTests
            q={q}
            rule={d.rule}
            quotes={input.evidence}
            probes={probes}
            change={update}
            draft={draftAnswer}
            target={draftTarget}
            type={(text, target) => {
              writeAnswer(text)
              setDraftTarget(target)
            }}
            allowJudge={!checks.some((c) => c.category === 'leakage')}
          />
        )}
        {tab === 'history' && (
          <>
            <div className="ca-id">
              <h3>{history.length ? 'Saved critiques' : 'No saved critiques yet'}</h3>
              {saved && !dirty && (
                <button className="btn small" onClick={reset}>
                  New critique
                </button>
              )}
            </div>
            {decision && !dirty && (
              <a
                className="link"
                href={'#' + urlD(decision.id, 'questions') + '/' + q.id}
                onClick={close}
              >
                Open question
              </a>
            )}
            {history.map((r, i) => (
              <PastReport
                key={r.id}
                report={r}
                keys={keys}
                first={i === 0}
                retest={() => {
                  update([...r.probes.map((c) => freshProbe(c, r.id)), ...probes])
                  jump('tests')
                }}
              />
            ))}
          </>
        )}
        {tab !== 'history' &&
          (decision ? (
            <footer className="ca-save">
              <div className="ca-ask">
                <label>
                  Your recommendation
                  <select
                    value={action}
                    onChange={(e) => {
                      setAction(e.target.value as typeof action)
                      markSaved(false)
                    }}
                  >
                    {Object.entries(actions).map(([id, text]) => (
                      <option key={id} value={id}>
                        {text}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="btn brandbtn"
                  disabled={!keys || saved || incomplete}
                  onClick={save}
                >
                  <Save />
                  {saved ? 'Critique saved' : 'Save critique'}
                </button>
              </div>
              {incomplete && (
                <small>
                  Add or clear the unfinished response under Test answers to save this critique.
                </small>
              )}
              <label>
                Review note{' '}
                <textarea
                  rows={2}
                  maxLength={4000}
                  value={note}
                  placeholder="What should the author verify or revise?"
                  onChange={(e) => {
                    setNote(e.target.value)
                    markSaved(false)
                  }}
                />
              </label>
              <small>
                Saved locally with your name. The question, approval status and official scores stay
                unchanged.
              </small>
            </footer>
          ) : (
            <small>
              Draft preview only. Save the question first to keep a critique in History.
            </small>
          ))}
        {discard && (
          <Modal title="Discard unsaved critique?" close={() => ask(false)}>
            <p>Closing now will discard the current critique and any unsaved ratings.</p>
            <div className="modalfoot">
              <button className="btn" onClick={() => ask(false)}>
                Keep reviewing
              </button>
              <button className="btn" onClick={close}>
                Discard
              </button>
            </div>
          </Modal>
        )}
      </div>
    </Modal>
  )
}
