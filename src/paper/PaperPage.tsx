import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  Grid2X2,
  History,
  List,
  LoaderCircle,
  Map,
  MessageSquareText,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Scale,
  Send,
} from 'lucide-react'
import { ErrorBox, Modal, nav, stamp, useApp } from '../core'
import type { Trial } from '../types'
import { api, base, errText, openPaper } from './api'
import { StudyHome, SourceInput } from './StudyHome'
import { CoverageTable, DesignCoverage } from './DesignCoverage'
import { questionCoverage } from './coverage'
import { RefinePanel } from './RefinePanel'
import { FrozenScores } from './FrozenScores'
import { actionLabel, matchesResults, observations } from './refinement'
import { put } from '../guided/state'
import { topics as groups } from '../guided/studySet'
import { Execution } from './Execution'
import { CompareModels } from './CompareModels'
import { ItemEditor } from './ItemEditor'
import { scoringVersion } from '../scoringVersion'
import { isKey, missingDimensions, scoreBreakdown, verdictLabel } from './scoring'
import { experimentLabels, RunPreview, type Preview } from './RunPreview'
import { handoff } from './handoff'
import { needsDecision, paperUrl, studiesPath, studyTab, studyTabs, studyTabUrl } from './navigation'
import type { Page, Paper, PaperItem, Proposal, Quote, Review, Run, Stage, Version } from './types'
import './paper.css'

const pct = (n: number) => Number((100 * n).toFixed(1)) + '%'
const recordedScore = (n?: number) => n == null ? 'Score unavailable' : pct(n)
const typeName = (q: PaperItem) => (q.kind === 'derivation_required' ? 'Derivation' : 'Extraction')
const nChecks = (q: PaperItem) => q.criteria.reduce((n, c) => n + (c.checks.length || 1), 0)
function stable(value: unknown) {
  return JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((k) => [k, item[k]]),
        )
      : item,
  )
}
const same = (a: unknown, b: unknown) => stable(a) === stable(b)
type Open = (stage: Stage) => void
const label = (q: PaperItem) => (q.label !== q.id && !/^Question \d+$/.test(q.label) ? q.label : q.prompt)
function saveJSON(name: string, data: unknown) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  a.download = name + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
export function PaperPage({ trialId }: { trialId: string }) {
  const { project, trials } = useApp()
  const trial = trials.find((t) => t.id === trialId)
  const version = new URLSearchParams(location.hash.split('?')[1]).get('edition')
  const query = new URLSearchParams({ project: project.id, trial: trialId }).toString()
  const [versions, list] = useState<Version[]>([])
  const [error, bad] = useState('')
  useEffect(() => {
    if (!version || !trial) return
    let active = true
    bad('')
    api<Version[]>(base + '?' + query)
      .then((rows) => {
        if (active) list(rows)
      })
      .catch((e) => {
        if (active) bad(errText(e))
      })
    return () => {
      active = false
    }
  }, [query, version, trialId])
  if (!version) return <StudyHome trialId={trialId} />
  if (!trial || error)
    return (
      <div className="stack">
        <ErrorBox error={error || 'This study is unavailable in the current project.'} />
        <a className="link" href={'#' + studiesPath}>
          Back to studies
        </a>
      </div>
    )
  return <Desk key={version} {...{ version, trial, versions, query }} />
}

function Citations({ evidence, pages }: { evidence: Quote[]; pages: Page[] }) {
  return (
    <>
      {evidence.map((e, i) => {
        const text = pages.find((p) => p.doc === e.doc && p.page === e.page)?.text || ''
        const start = text.indexOf(e.quote)
        return (
          <div className="pw-quote" key={i}>
            <b>
              {e.doc} · p. {e.page}
            </b>
            <p>{e.quote}</p>
            {start >= 0 && (
              <details>
                <summary>Read page</summary>
                <p>
                  {text.slice(0, start)}
                  <mark>{e.quote}</mark>
                  {text.slice(start + e.quote.length)}
                </p>
              </details>
            )}
          </div>
        )
      })}
    </>
  )
}
function Comparison({ before, item }: { before?: PaperItem; item: PaperItem }) {
  return (
    <div className="pw-diff">
      {before?.prompt !== item.prompt && (
        <>
          {before && <del>{before.prompt}</del>}
          <ins>{item.prompt}</ins>
        </>
      )}
      {(['label', 'element', 'kind', 'rule', 'referenceAnswer'] as const).map((k) =>
        before && before[k] !== item[k] ? (
          <div key={k}>
            <small>{k}</small>
            <del>{before[k]}</del>
            <ins>{item[k]}</ins>
          </div>
        ) : null,
      )}
      {before?.criteria
        .filter((c) => !item.criteria.some((n) => n.id === c.id))
        .map((c) => (
          <del key={c.id}>{c.scoring ?? 'Add'} · {c.text}</del>
        ))}
      {item.criteria.map((c) => {
        const old = before?.criteria.find((x) => x.id === c.id)
        const render = (x: typeof c) => (
          <>
            {x.scoring ?? 'Add'} · {x.importance} · {x.dimension} {x.text}
            {x.checks.map((s) => (
              <div key={s}>↳ {s}</div>
            ))}
          </>
        )
        return same(c, old) ? null : (
          <div key={c.id}>
            {old && <del>{render(old)}</del>}
            <ins>{render(c)}</ins>
          </div>
        )
      })}
      {before && !same(before.evidence, item.evidence) && (
        <p>Source citations changed. Check the evidence before accepting.</p>
      )}
    </div>
  )
}
function Item({
  item: q,
  prev,
  r,
  pages,
  edit,
  launch,
  execute,
  decision,
  locked,
  shared,
  pass,
}: {
  item: PaperItem
  prev?: PaperItem
  r: Review
  pages: Page[]
  edit: () => void
  launch: Open
  execute: () => void
  decision: (note: string, criterion: string) => Promise<void>
  locked: boolean
  shared: boolean
  pass?: () => void
}) {
  const [note, write] = useState(r.decision?.note || '')
  const [criterion, choose] = useState(r.decision?.criterion || '')
  const [error, bad] = useState('')
  const a = r.answer?.value.answers[0]
  const changed = prev && !same(prev, q)
  const [tab, set] = useState(a ? 'Trial' : changed ? 'Changes' : 'Question')
  return (
    <div className="pw-detail stack">
      <div className="pw-line">
        <span className="pw-pill">{typeName(q)}</span>
        <span>{shared ? 'Protocol + SAP' : 'Protocol only'}</span>
        {pass && (shared || q.evidence.some((e) => e.doc === 'SAP')) ? (
          <small>Guided requires a Protocol-only version. Review the SAP dependency before handoff.</small>
        ) : pass ? (
          <button className="btn brandbtn" onClick={pass}>
            Open guided review
          </button>
        ) : (
          <button className="btn" onClick={edit}>
            <Pencil size={14} />
            Edit in new version
          </button>
        )}
      </div>
      <div className="pw-tabs">
        {['Question', 'Rubric', 'Evidence', ...(changed ? ['Changes'] : []), ...(a ? ['Trial'] : [])].map(
          (t) => (
            <button key={t} aria-pressed={tab === t} onClick={() => set(t)}>
              {t}
            </button>
          ),
        )}
      </div>
      {tab === 'Question' && (
        <>
          <h3>Public question</h3>
          <p className="pw-long">{q.prompt}</p>
          {q.referenceAnswer ? (
            <div className="pw-quote">
              <b>Private reference</b>
              <p>{q.referenceAnswer}</p>
            </div>
          ) : (
            <small>Rubric available. No separate reference answer on file.</small>
          )}
          {!q.evidence.length && <small>Source passages still need verification.</small>}
        </>
      )}
      {tab === 'Changes' && <Comparison before={prev} item={q} />}
      {tab === 'Evidence' && (
        <>
          <p>{q.rule || 'No decision rule on file.'}</p>
          {q.evidence.length ? (
            <Citations {...{ evidence: q.evidence, pages }} />
          ) : (
            <p>Source passages still need to be linked and verified.</p>
          )}
        </>
      )}
      {tab === 'Trial' && a && (
        <>
          <div className="pw-between">
            <b>Blind answer · {r.answer?.receipt.model}</b>
            <b>{r.grade ? recordedScore(r.score) : 'Awaiting grade'}</b>
          </div>
          {r.grade && r.penalty != null && <p>{scoreBreakdown(r)}</p>}
          <p className="pw-long">{a.answer}</p>
          {a.code && (
            <details>
              <summary>Code · text only, not executed</summary>
              <pre>{a.code}</pre>
            </details>
          )}
          {r.grade && (
            <>
              <h3>Independent grade · {r.grade.receipt.model}</h3>
              {!r.marks && (
                <details>
                  <summary>Recorded judgments</summary>
                  {r.grade.value.verdicts.map((mark) => (
                    <p key={mark.id}>{mark.id} · {mark.verdict} · {mark.rationale}</p>
                  ))}
                </details>
              )}
              {r.finding && (
                <div className="pw-quote">
                  <b>Evidence review</b>
                  <p>{r.finding.finding}</p>
                  <p>{r.finding.recommendation}</p>
                  <Citations evidence={r.finding.evidence} pages={pages} />
                </div>
              )}
              {!locked && (
                <button
                  className="btn"
                  onClick={() =>
                    launch({ stage: 'evidence_review', ids: [q.id], feedback: note, fresh: !!r.finding })
                  }
                >
                  <BookOpen size={15} />
                  Check answer against sources
                </button>
              )}
            </>
          )}
        </>
      )}
      {(tab === 'Rubric' || (tab === 'Trial' && r.grade)) && (
        <>
          <small>
            {q.criteria.length} weighted criteria · {nChecks(q)} checks
          </small>
          {q.criteria.some(c => c.scoring === 'Deduct') && (
            <small>
              Only Add criteria contribute to possible points. A failed Deduct removes its weight
              once. Pass and unclear have no penalty. The net score stops at zero.
            </small>
          )}
          {missingDimensions(q) && (
            <p className="warning">
              A derivation dimension needs an Add criterion. Complete it before formal release.
            </p>
          )}
          {q.criteria.map((c, i) => {
            const m = tab === 'Trial' ? r.marks?.[c.id] : null
            return (
              <div className="pw-criterion" key={c.id}>
                <small>
                  #{i + 1} · {c.scoring ?? 'Add'} · {c.importance} {c.dimension} {m && ' · ' + verdictLabel(c, m.verdict)}
                </small>
                <p>{c.text}</p>
                {c.checks.length > 0 && <small>All checks share the original weight.</small>}
                {(c.checks.length ? c.checks : ['']).map((s, j) => (
                  <div key={j}>
                    {s && <p>↳ {s}</p>}
                    {m && (
                      <small>
                        {m.checks[j].verdict} · {m.checks[j].rationale}
                      </small>
                    )}
                  </div>
                ))}
              </div>
            )
          })}
        </>
      )}
      {tab === 'Trial' &&
        r.grade &&
        (locked ? (
          <p>{r.decision?.note}</p>
        ) : (
          <>
            <h3>Review decision</h3>
            <label>
              Scope
              <select value={criterion} onChange={(e) => choose(e.target.value)}>
                <option value="">Whole question</option>
                {q.criteria.map((c, i) => (
                  <option key={c.id} value={c.id}>
                    {i + 1} · {c.scoring ?? 'Add'} · {c.text.slice(0, 95)}
                  </option>
                ))}
              </select>
            </label>
            <textarea
              rows={2}
              placeholder="Explain the decision, or describe the change needed…"
              value={note}
              onChange={(e) => write(e.target.value)}
            />
            <div className="pw-line">
              <button
                className="btn brandbtn"
                disabled={!note.trim()}
                onClick={() => decision(note, criterion).catch((e) => bad(errText(e)))}
              >
                Record decision
              </button>
              <button
                className="btn"
                disabled={!note.trim()}
                onClick={() =>
                  launch({ stage: 'plan_revision', feedback: q.id + ' · ' + criterion + ' ' + note })
                }
              >
                Propose a change
              </button>
            </div>
          </>
        ))}
      <ErrorBox error={error} />
      {locked && r.solver && !shared && (
        <button className="link" onClick={execute}>Harbor · R verification</button>
      )}
      {!locked && (
        <div className="pw-line">
          <button className="btn" onClick={() => launch({ stage: 'answer', ids: [q.id], fresh: !!a })}>
            {a ? 'New blind answer' : 'Preview blind answer'}
          </button>
          {a && (
            <button className="btn" onClick={() => launch({ stage: 'judge', ids: [q.id], fresh: !!r.grade })}>
              {r.grade ? 'Regrade answer' : 'Preview grading'}
            </button>
          )}
          {!shared && (
            <button className="link" onClick={execute}>
              Harbor · R verification
            </button>
          )}
        </div>
      )}
    </div>
  )
}
type Params = { version: string; trial: Trial; versions: Version[]; query: string }
function Desk({ version, trial, versions, query }: Params) {
  const { project, user, edit, ds, toast } = useApp()
  const root = base + '/' + encodeURIComponent(version)
  const [data, set] = useState<Paper>()
  const [pages, read] = useState<Page[]>([])
  const [old, previous] = useState<Paper>()
  const [error, bad] = useState('')
  const [detailError, problem] = useState('')
  const [modal, show] = useState('')
  const [selected, pick] = useState<PaperItem>()
  const [preview, see] = useState<{ request: Stage; preview: Preview }>()
  const [busy, wait] = useState(false)
  const [feedback, write] = useState('')
  const [counts, quota] = useState(() => groups.map(() => 1))
  const params = new URLSearchParams(location.hash.split('?')[1])
  const draftPreview = useRef(params.get('draft') === '1')
  const initialRun = useRef('')
  const [checked, choose] = useState<string[]>([])
  const [source, attach] = useState('')
  const [sapIds, allow] = useState<string[]>([])
  const [shareNew, setShareNew] = useState(false)
  const [runScope, target] = useState<string[]>([])
  const [proposalId, selectProposal] = useState('')
  const [kind, filter] = useState('')
  const [filterChanges, compare] = useState(false)
  const focusItem = params.get('item')
  const switchView = (index: number, coverage = false) => {
    const next = '#' + studyTabUrl(trial.id, version, index) + (coverage ? '&view=coverage' : '')
    if (next !== location.hash && new URLSearchParams(location.hash.split('?')[1]).get('edition') === version)
      location.replace(next)
  }
  const close = () => {
    show('')
    problem('')
    see(undefined)
    if (focusItem && new URLSearchParams(location.hash.split('?')[1]).has('item')) switchView(1)
  }
  const refresh = async () => {
    const paper = await api<Paper>(root)
    if (paper.edition.trial !== trial.id || paper.edition.project !== project.id)
      throw Error('Return to the original project and study to open these questions.')
    set(paper)
    return paper
  }
  useEffect(() => {
    refresh()
      .then(async (p) => {
        if (p.edition.parent) previous(await api<Paper>(base + '/' + p.edition.parent))
        if (p.edition.pendingDraft?.some(Boolean)) quota(p.edition.pendingDraft)
        read(await api<Page[]>(root + '/pages'))
      })
      .catch((e) => bad(errText(e)))
  }, [version])
  useEffect(() => {
    if (!focusItem || !data) return
    const question = data.edition.items.find((q) => q.id === focusItem)
    if (!question) {
      bad('This question is unavailable in this version.')
      return
    }
    pick(question)
    show('detail')
  }, [focusItem, data?.edition.id])
  const running = data?.history.find((r) => r.status === 'running')
  useEffect(() => {
    if (!running) return
    const timer = setTimeout(
      () =>
        api<Run>('/api/paper-runs/' + running.runId)
          .then((r) => {
            if (r.status === 'running')
              set((p) => p && { ...p, history: p.history.map((a) => (a.runId === r.runId ? r : a)) })
            else refresh().catch((e) => bad(errText(e)))
          })
          .catch((e) => bad(errText(e))),
      900,
    )
    return () => clearTimeout(timer)
  }, [running])
  async function act(task: () => Promise<void>) {
    wait(true)
    bad('')
    problem('')
    try {
      await task()
    } catch (e) {
      ;(modal ? problem : bad)(errText(e))
    } finally {
      wait(false)
    }
  }
  const launch: Open = (request) =>
    act(async () => {
      const p = await api<Preview>(root + '/preview', request)
      if (request.stage !== 'judge' && request.stage !== 'screen_judge' && data) {
        const includesSAP =
          ['plan_revision', 'study_map', 'evidence_review'].includes(request.stage) ||
          (['answer', 'screen_answer'].includes(request.stage) && request.ids?.some((id) => data.edition.sapIds.includes(id)))
        const skipped = data.sourceInfo.filter(
          (s) => s.omitted.length && (s.doc === 'Protocol' || includesSAP),
        )
        if (skipped.length) {
          const list = skipped.map((s) => s.doc + ' p. ' + s.omitted.join(', ')).join(' · ')
          p.warning = [
            p.warning,
            'Text only. No text was extracted from ' +
              list +
              '. Check these pages in the original PDF before sending.',
          ]
            .filter(Boolean)
            .join(' ')
        }
      }
      see({ request, preview: p })
      show('preview')
    })
  useEffect(() => {
    if (!data || !draftPreview.current) return
    draftPreview.current = false
    location.replace('#' + paperUrl(trial.id, version))
    if (!data.edition.items.length && !data.history.length && !focusItem)
      launch({ stage: 'study_set', counts })
  }, [data])
  // Only the initiating tab can save a first draft, and only for the explicitly confirmed run.
  useEffect(() => {
    if (!data || !initialRun.current || data.edition.items.length || running || busy) return
    const draft = data.proposals.find((p) => p.id === initialRun.current)
    initialRun.current = ''
    if (!draft?.changes.length || !draft.changes.every((c) => c.op === 'add_item')) return
    void act(() =>
      revise(
        draft.changes.map((c) => c.item),
        'Initial draft',
        draft.id,
      ),
    )
  }, [data, running, busy])
  if (!data)
    return (
      <div className="stack">
        <button className="link" onClick={() => openPaper(trial.id)}>
          Back to study
        </button>
        {error ? <ErrorBox error={error} /> : <p>Opening question set…</p>}
      </div>
    )
  const { edition: v, proposals, reviews, topics, history, score, frozen } = data
  const originalChannel = v.scoreChannel ?? '1'
  const mismatch = originalChannel !== scoringVersion()
  const items = v.items
  const latest = history[0]
  const proposal = proposals.find((p) => p.id === proposalId)
  const adjustment = observations(proposal)
  const currentAdjustments = !adjustment || matchesResults(adjustment, reviews)
  const generalProposal = proposals.find((p) => !observations(p))
  const prior = old?.edition.items || []
  const modified = (q: PaperItem) =>
    !!old &&
    (!same(
      prior.find((x) => x.id === q.id),
      q,
    ) ||
      old.edition.sapIds.includes(q.id) !== v.sapIds.includes(q.id) ||
      (v.sapIds.includes(q.id) && old.edition.sources.SAP !== v.sources.SAP))
  const changed = items.filter(modified)
  const removed = prior.filter((p) => !items.some((q) => q.id === p.id))
  const changesOnly = filterChanges && prior.length > 0 && changed.length + removed.length > 0
  const merged = v.mergedReview
  const answered = items.filter((q) => reviews[q.id].answer)
  const reused = answered.filter(
    (q) =>
      old?.reviews[q.id]?.answer?.receipt.id === reviews[q.id].answer?.receipt.id ||
      (merged?.itemId === q.id && merged.answerId === reviews[q.id].answer?.receipt.id),
  ).length
  const graded = items.filter((q) => reviews[q.id].grade)
  const pending = items.filter((q) => !reviews[q.id].answer)
  const ready = items.filter((q) => reviews[q.id].answer && !reviews[q.id].grade)
  const alerts = items.filter((q) => needsDecision(reviews[q.id]))
  const disabled = !!running || busy
  const screen = items.length ? studyTab(params) : 0
  const maxVersion = versions.find((x) => x.paper === v.paper)
  const historic = maxVersion && maxVersion.id !== v.id
  const canRevise = !historic && !mismatch
  const ids = (a: PaperItem[]) => a.map((q) => q.id)
  function openItem(q: PaperItem, view = 'detail') {
    problem('')
    pick(q)
    show(view)
  }
  function openProposal(p: Proposal, selected?: string[]) {
    choose(selected ?? (observations(p) ? [] : p.changes.map((x) => x.item.id)))
    selectProposal(p.id)
    show('proposal')
  }
  async function revise(
    next: PaperItem[],
    note: string,
    proposalId = '',
    visible?: string[],
    newSap?: string,
  ) {
    const permitted =
      visible ??
      next
        .filter((q) => v.sapIds.includes(q.id) || (!items.some((i) => i.id === q.id) && v.defaultSap))
        .map((q) => q.id)
    const r = await api<{ id: string }>(root + '/revise', {
      owner: user,
      note,
      items: next,
      sapIds: permitted,
      proposal: proposalId,
      sap: newSap,
      defaultSap: newSap !== undefined ? shareNew : undefined,
    })
    if (new URLSearchParams(location.hash.split('?')[1]).get('edition') === version) {
      close()
      openPaper(trial.id, r.id)
    }
  }
  function add() {
    let n = 1
    const used = ids(items).concat(v.retired)
    while (used.includes('N-' + String(n).padStart(2, '0'))) n++
    openItem(
      {
        id: 'N-' + String(n).padStart(2, '0'),
        kind: 'extraction_only',
        element: groups[0],
        label: '',
        prompt: '',
        rule: '',
        referenceAnswer: '',
        evidence: [],
        criteria: [{ id: 'C01', text: '', importance: 'High', dimension: '', checks: [] }],
      },
      'editor',
    )
  }
  async function apply() {
    if (!proposal || !checked.length) return
    if (adjustment && !matchesResults(adjustment, (await refresh()).reviews))
      throw Error('Test results changed. Review the latest grades before adjusting these questions.')
    const selectedChanges = proposal.changes.filter((c) => checked.includes(c.item.id))
    const drop = selectedChanges.filter((c) => c.op === 'set_aside').map((c) => c.item.id)
    const next = items
      .filter((q) => !drop.includes(q.id))
      .map((q) => selectedChanges.find((c) => c.item.id === q.id)?.item || q)
    next.push(...selectedChanges.filter((c) => c.op === 'add_item').map((c) => c.item))
    const note = adjustment
      ? 'Adjusted after testing · ' + checked.join(', ')
      : proposal.feedback || 'Added ' + checked.length + ' draft questions'
    return revise(next, note, proposal.id)
  }
  function openSources() {
    setShareNew(v.defaultSap)
    allow(v.sapIds)
    attach(v.sources.SAP || '')
    show('sources')
  }
  function batch() {
    target(ids(pending.length ? pending : ready.length ? ready : items))
    show('batch')
  }
  function pass(q: PaperItem) {
    try {
      const session = handoff(project, trial, ds, user, v, q)
      edit((state) => put(state, project.id, session))
      nav('workflow/' + session.id)
    } catch (e) {
      problem(errText(e))
    }
  }
  const row = (q: PaperItem) => {
    const r = reviews[q.id],
      before = old?.reviews[q.id]
    return (
      <button key={q.id} className="pw-row" data-testid={'paper-item-' + q.id} onClick={() => openItem(q)}>
        <span className="pw-id">{q.id}</span>
        <span className="pw-name">{label(q)}</span>
        {screen === 0 && prior.length > 0 && modified(q) && (
          <span className="pw-pill">{before ? 'Revised' : 'New'}</span>
        )}
        {screen === 0 && r.score != null && <b title="Question score">{pct(r.score)}</b>}
        {screen === 0 ? (
          <small>{typeName(q)}</small>
        ) : (
          <>
            {needsDecision(r) && <span className="pw-alert">Review</span>}
            {r.decision && <span className="pw-pill">Reviewed</span>}
            <b>
              {before?.score != null && before.grade?.receipt.id !== r.grade?.receipt.id &&
                (old?.edition.scoreChannel ?? '1') === originalChannel &&
                same(prior.find(x => x.id === q.id)?.criteria, q.criteria)
                ? pct(before.score) + ' → '
                : ''}
              {r.grade ? recordedScore(r.score) : r.answer ? 'To grade' : 'Not run'}
            </b>
          </>
        )}
        <ChevronRight size={15} />
      </button>
    )
  }
  const openDraft = () => show('draft')
  const requested = counts.reduce((a, b) => a + b, 0)
  const remaining = v.pendingDraft?.reduce((a, b) => a + b, 0) || 0
  const submit = () => launch({ stage: 'plan_revision', feedback })
  const canRun = items.length > 0 && !disabled
  const current = selected && reviews[selected.id]
  const comparisons = Object.values(data.screens ?? {})
  const lastScreen = comparisons.find((p) => p.status === 'pending') ?? comparisons.at(-1)
  const preferred = items.find((q) => q.id === lastScreen?.itemId) ??
    items.find((q) => q.criteria.some(isKey)) ?? items[0]
  const canFreeze =
    !!items.length &&
    !pending.length &&
    !ready.length &&
    !alerts.length &&
    !score?.unavailable &&
    graded.every((q) => reviews[q.id].score != null)
  const showCoverage = params.get('view') === 'coverage'
  const coverage = questionCoverage(items)
  const matchesType = (q: PaperItem) => !kind || q.kind === kind
  const edits = changed.length + removed.length
  const test = () => {
    switchView(1)
    if (!frozen && (pending.length || ready.length)) batch()
  }
  return (
    <div className="pw pw-desk">
      <div className="pw-top">
        <div className="pw-line">
          <h1>{trial.name}</h1>
          <span className="pw-version">
            {items.length
              ? items.length + (items.length === 1 ? ' question' : ' questions') + ' · V' + v.number
              : 'New question set'}
          </span>
          {v.scoreChannel === '2' && <span className="pw-pill">Scoring v2</span>}
        </div>
        <div className="pw-line pw-actions">
          <button className="pw-link" onClick={openSources}>
            <BookOpen size={15} /> Sources
          </button>
          <button className="pw-link" onClick={() => show('history')}>
            <History size={15} /> History
          </button>
        </div>
      </div>
      <nav className="pw-rail" aria-label="Study workflow">
        {studyTabs.map((s, i) => (
          <button
            key={s}
            disabled={!items.length && i > 0}
            aria-current={screen === i ? 'page' : undefined}
            onClick={() => switchView(i)}
          >
            {s}
            {i === 1 && graded.length > 0 && <span>{graded.length}</span>}
          </button>
        ))}
      </nav>
      {screen === 1 && (
        <div className="pw-between">
          <div className="pw-meta">
            {!frozen && score?.mean != null && (
              <>
                <strong>{pct(score.mean)} average</strong>
                <i />
              </>
            )}
            {answered.length} / {items.length} answered <i /> {graded.length} graded
            {alerts.length > 0 && (
              <>
                <i />
                {alerts.length} to review
              </>
            )}
          </div>
          {(!frozen || !!comparisons.length) && (
            <div className="pw-line">
              {((!historic && !frozen) || !!comparisons.length) && (
                <button className="pw-link" onClick={() => openItem(preferred, 'compare')}>
                  <Scale size={14} /> Compare models
                  {comparisons.length ? ' (' + comparisons.length + ')' : ''}
                </button>
              )}
              {!frozen && (
                <>
                  <button className="pw-link" disabled={disabled} onClick={batch}>
                    <RefreshCw size={14} /> Select questions
                  </button>
                  {pending.length || ready.length ? (
                    <button className="btn brandbtn" disabled={disabled} onClick={batch}>
                      {pending.length ? 'Answer questions' : 'Grade answers'}
                      <ArrowRight size={15} />
                    </button>
                  ) : alerts.length ? (
                    <button className="btn brandbtn" onClick={() => openItem(alerts[0])}>
                      <Scale size={15} />
                      Review findings
                    </button>
                  ) : (
                    <button className="btn brandbtn" disabled={disabled} onClick={() => switchView(2)}>
                      Finalize <ArrowRight size={15} />
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
      {historic && (
        <div className="pw-callout">
          Viewing an earlier version.{' '}
          <button className="link" onClick={() => openPaper(trial.id, maxVersion.id)}>
            Open latest V{maxVersion.number}
          </button>
        </div>
      )}
      <ErrorBox error={error} />
      {mismatch && (
        <p className="pw-callout">
          Saved scores are shown as recorded. Reopen with scoring v{originalChannel} to revise or recompute.
        </p>
      )}
      {running ? (
        <div className="pw-callout pw-between">
          <span>
            <LoaderCircle size={15} /> {experimentLabels[running.stage] || running.stage.replaceAll('_', ' ')}{' '}
            · {running.completed} / {running.count} complete
          </span>
          <button
            className="link"
            disabled={running.cancelRequested}
            onClick={() =>
              act(async () => {
                await api('/api/paper-runs/' + running.runId + '/cancel', {})
                await refresh()
              })
            }
          >
            Cancel remaining
          </button>
        </div>
      ) : latest?.error ? (
        <p className="warning">
          {latest.error}{' '}
          <button className="link" onClick={() => show('history')}>
            View run
          </button>
        </p>
      ) : null}
      {score?.unavailable && (
        <p className="warning">Install the local TrialDesignBench scorer to calculate scores.</p>
      )}
      {screen > 0 && data.scoreHistory && (
        <FrozenScores
          key={version}
          history={data.scoreHistory}
          disabled={disabled || mismatch}
          recompute={(sourceHash) => act(async () => {
            await api(root + '/recompute', { owner: user, sourceHash, confirm: true })
            await refresh()
            toast('Separate calculation available in score history.')
          })}
        />
      )}
      {screen === 0 && (
        <>
          {items.length > 0 && !frozen && !historic && (
            <div className="pw-compose">
              <div className="pw-line">
                <MessageSquareText size={18} />
                <textarea
                  rows={2}
                  value={feedback}
                  maxLength={16000}
                  onChange={(e) => write(e.target.value)}
                  placeholder="What should change? Try “Add derivations and clarify the rubric.”"
                  aria-label="Question set feedback"
                />
                <button className="btn" disabled={disabled || !feedback.trim()} onClick={submit}>
                  Propose changes <Send size={14} />
                </button>
              </div>
            </div>
          )}
          {generalProposal && !frozen && (
            <button className="pw-callout pw-between" onClick={() => openProposal(generalProposal)}>
              <b>
                {generalProposal.changes.length
                  ? generalProposal.changes.length + ' proposed changes · review before applying'
                  : 'No supported changes · review details'}
              </b>
              <ChevronRight size={16} />
            </button>
          )}
          {remaining > 0 && !historic && !generalProposal && (
            <button
              className="pw-callout pw-between"
              onClick={() => {
                quota(v.pendingDraft!)
                openDraft()
              }}
            >
              Continue drafting · {remaining} questions left in the plan
              <ChevronRight size={16} />
            </button>
          )}
          {!!v.draftGaps?.length && (
            <details>
              <summary>Reported gaps in earlier drafts ({v.draftGaps.length})</summary>
              {v.draftGaps.map((m, i) => (
                <p key={i}>
                  {m.element} · {m.reason}
                </p>
              ))}
            </details>
          )}

          {!items.length ? (
            <div className="pw-empty">
              <FilePlus2 size={24} />
              <h2>Draft questions from the protocol</h2>
              <p>
                Start with one question per design element where the protocol supports it. You can review the
                whole set together.
              </p>
              <button
                className="btn brandbtn"
                disabled={disabled || !!historic}
                onClick={() => launch({ stage: 'study_set', counts: groups.map(() => 1) })}
              >
                Preview first draft request <ArrowRight size={15} />
              </button>
              <div className="pw-line">
                <button className="pw-link" disabled={disabled || !!historic} onClick={openDraft}>
                  Customize targets
                </button>
                <button className="pw-link" disabled={disabled || !!historic} onClick={add}>
                  Add manually
                </button>
                <button className="pw-link" onClick={() => show('map')}>
                  Design map
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="pw-between pw-controls">
                <div className="pw-line">
                  <div className="pw-view" role="group" aria-label="Question set view">
                    <button aria-pressed={!showCoverage} onClick={() => switchView(0)}>
                      <List size={15} /> List
                    </button>
                    <button aria-pressed={showCoverage} onClick={() => switchView(0, true)}>
                      <Grid2X2 size={14} /> Coverage
                    </button>
                  </div>
                  {!showCoverage && (
                    <>
                      <div className="pw-kind">
                        <select
                          aria-label="Question type"
                          value={kind}
                          onChange={(e) => {
                            filter(e.target.value)
                            compare(false)
                          }}
                        >
                          <option value="">All types</option>
                          <option value="derivation_required">Derivations ({coverage.derivations})</option>
                          <option value="extraction_only">Extractions ({coverage.extractions})</option>
                        </select>
                        <ChevronDown size={15} aria-hidden="true" />
                      </div>
                      {prior.length > 0 && edits > 0 && (
                        <button
                          className="pw-link"
                          onClick={() => {
                            filter('')
                            compare(!changesOnly)
                          }}
                        >
                          {changesOnly ? 'Show all' : 'Show changes (' + edits + ')'}
                        </button>
                      )}
                    </>
                  )}
                </div>
                <div className="pw-line">
                  <button className="pw-link" onClick={() => show('map')}>
                    <Map size={15} /> Design map
                  </button>
                  {!frozen && !historic && (
                    <button className="pw-link" disabled={disabled} onClick={openDraft}>
                      <Plus size={15} /> Add questions
                    </button>
                  )}
                  <button className="btn brandbtn" disabled={!canRun} onClick={test}>
                    <Play size={14} />{' '}
                    {frozen || (!pending.length && !ready.length) ? 'View results' : 'Test questions'}
                  </button>
                </div>
              </div>
              {showCoverage ? (
                <CoverageTable
                  {...{ coverage, items, topics, pages, feedback }}
                  renderQuestion={row}
                  select={openItem}
                  setFeedback={!frozen && !historic ? write : undefined}
                  openMap={() => show('map')}
                  initialElement={params.get('element') || ''}
                />
              ) : (
                <>
                  {changesOnly && old && (
                    <div className="pw-callout">
                      <span>
                        From V{old.edition.number} · {v.note}
                      </span>
                      <small>
                        {reused} {reused === 1 ? 'answer' : 'answers'} reused · {pending.length} to answer ·{' '}
                        {pending.length + ready.length} to grade
                      </small>
                    </div>
                  )}
                  <div className="pw-panel">
                    {changesOnly ? (
                      <>
                        {changed.map(row)}
                        {removed.map((q) => (
                          <p key={q.id} className="pw-removed">
                            Set aside · {q.id} {label(q)}
                          </p>
                        ))}
                      </>
                    ) : (
                      coverage.rows.map(({ element: g, questions }) => {
                        const qs = questions.filter(matchesType)
                        if (!qs.length) return null
                        return (
                          <div className="pw-group" key={g}>
                            <div>
                              <b>{g}</b>
                            </div>
                            <div>{qs.map(row)}</div>
                          </div>
                        )
                      })
                    )}
                  </div>
                  {!changesOnly && !items.some(matchesType) && (
                    <p>
                      No questions of this type.{' '}
                      <button className="link" onClick={() => filter('')}>
                        Show all
                      </button>
                    </p>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
      {screen === 1 && !frozen && !historic && !!graded.length && (
        <RefinePanel
          key={proposals.find((p) => observations(p))?.id ?? 'new'}
          data={data}
          disabled={disabled}
          suggest={(feedback) => launch({ stage: 'plan_revision', feedback })}
          review={openProposal}
        />
      )}
      {screen === 2 && (
        <section className="pw-finalize">
          <div className="pw-between">
            <h2>{frozen ? 'Frozen candidate' : canFreeze ? 'Ready to freeze' : 'Before you finalize'}</h2>
            {frozen ? (
              <button className="btn" onClick={() => show('export')}>
                Export files
              </button>
            ) : canFreeze ? (
              <button
                className="btn brandbtn"
                disabled={disabled || !!historic}
                onClick={() => show('freeze')}
              >
                <Check size={16} /> Freeze candidate
              </button>
            ) : (
              <button className="btn brandbtn" disabled={disabled} onClick={() => switchView(1)}>
                Go to test results <ArrowRight size={15} />
              </button>
            )}
          </div>
          {frozen ? (
            <p>
              Saved locally. Open a question for peer review. Freezing does not
              approve or publish any question.
            </p>
          ) : (
            <p>
              {graded.length} of {items.length} graded · {alerts.length} unresolved findings.{' '}
              {canFreeze
                ? 'Freezing saves a local copy with answers and scores.'
                : 'Finish grading and resolve findings before freezing this version.'}
            </p>
          )}
        </section>
      )}
      {(screen === 1 || (screen === 2 && frozen)) && (
        <>
          {!!alerts.length && (
            <>
              <h2>Needs a decision</h2>
              <div className="pw-panel">{alerts.map(row)}</div>
            </>
          )}
          {items.length > alerts.length && (
            <>
              <h2>{screen === 2 ? 'Questions for handoff' : 'Answers and scores'}</h2>
              <div className="pw-panel">{items.filter((q) => !alerts.includes(q)).map(row)}</div>
            </>
          )}
        </>
      )}
      {modal === 'preview' && preview && (
        <RunPreview
          preview={preview.preview}
          firstDraft={preview.request.stage === 'study_set' && !items.length}
          refinement={preview.request.stage === 'plan_revision' && !!observations(preview.request)}
          close={() => {
            if (preview.request.screenId || preview.request.stage === 'solver') {
              see(undefined)
              show(preview.request.screenId ? 'compare' : 'execute')
            } else close()
          }}
          confirm={async () => {
            const run = await api<Run>(root + '/runs', {
              ...preview.request,
              ticket: preview.preview.ticket,
              confirm: true,
            })
            if (preview.request.stage === 'study_set' && !items.length) initialRun.current = run.runId
            switchView(
              ['judge', 'answer', 'evidence_review', 'solver', 'screen_answer', 'screen_judge'].includes(
                preview.request.stage,
              ) || observations(preview.request)
                ? 1
                : 0,
            )
            await refresh()
          }}
        />
      )}
      {modal === 'editor' && selected && (
        <ItemEditor
          item={selected}
          mixed={v.scoreChannel === '2' && !mismatch}
          pages={pages}
          close={close}
          save={async (q) => {
            const found = items.some((i) => i.id === q.id)
            await revise(
              found ? items.map((i) => (i.id === q.id ? q : i)) : [...items, q],
              (found ? 'Edited ' : 'Added ') + q.id,
            )
          }}
        />
      )}
      {modal === 'execute' && selected && (
        <Execution
          versionId={v.id}
          itemId={selected.id}
          kind={selected.kind}
          onRefresh={refresh}
          pendingSolver={running?.stage === 'solver'}
          solverError={
            latest?.stage === 'solver' && latest.items.some((i) => i.key.startsWith(selected.id + ':'))
              ? latest.error
              : detailError
          }
          readOnly={frozen}
          solver={current?.solver}
          close={close}
          launch={() => launch({ stage: 'solver', ids: [selected.id], fresh: !!current?.solver })}
        />
      )}
      {modal && !['editor', 'execute', 'preview'].includes(modal) && (
        <Modal
          wide={['detail', 'compare', 'proposal', 'sources', 'map', 'history'].includes(modal)}
          title={
            (
              {
                aside: 'Set aside question',
                compare: 'Strong-model screen',
                detail:
                  selected && selected.label !== selected.id
                    ? selected.id + ' · ' + selected.label
                    : selected?.id || 'Question',
                history: 'Versions and runs',
                map: 'Study design map',
                proposal: adjustment ? 'Review test adjustments' : 'Review proposed changes',
                draft: 'Draft from the protocol',
                sources: 'Source access',
                batch: 'Select questions to test',
                freeze: 'Freeze the candidate?',
                export: 'Local files',
              } as Record<string, string>
            )[modal]
          }
          close={close}
        >
          <div className="pw-dialog stack">
            <ErrorBox error={detailError} />
            {modal === 'compare' && selected && (
              <CompareModels
                key={selected.id}
                data={data}
                question={selected}
                pick={(q) => openItem(q, 'compare')}
                owner={user}
                readOnly={!!historic || frozen}
                disabled={disabled}
                refresh={refresh}
                launch={launch}
                edit={() => show('editor')}
                feedback={(note) => {
                  const next = [feedback.trimEnd(), note].filter(Boolean).join('\n')
                  if (next.length > 16000) {
                    problem('Shorten the feedback or comparison note to fit 16,000 characters.')
                    return
                  }
                  write(next)
                  close()
                  switchView(0)
                  toast('Added to your feedback draft.')
                }}
              />
            )}
            {modal === 'detail' && selected && current && (
              <>
                {merged?.itemId === selected.id && merged.gradeId === current.grade?.receipt.id && (
                  <small>
                    Answer and grade carried over from the{' '}
                    <a className="link" href={'#' + paperUrl(trial.id, merged.source)}>
                      single-question review
                    </a>
                    .
                  </small>
                )}
                {old?.reviews[selected.id]?.grade && (
                  <small>
                    V{old.edition.number} · {recordedScore(old.reviews[selected.id].score)}{' '}
                    {old.reviews[selected.id].answer?.receipt.id === current.answer?.receipt.id
                      ? '· Same answer'
                      : '· Answer changed or pending'}
                  </small>
                )}
                <Item
                  item={selected}
                  prev={prior.find((x) => x.id === selected.id)}
                  r={current}
                  pages={pages}
                  launch={launch}
                  edit={() => show('editor')}
                  execute={() => show('execute')}
                  shared={v.sapIds.includes(selected.id)}
                  locked={frozen || disabled}
                  pass={frozen ? () => pass(selected) : undefined}
                  decision={async (note, criterion) => {
                    await api(root + '/decision', {
                      itemId: selected.id,
                      owner: user,
                      gradeId: current.grade!.receipt.id,
                      findingId: current.findingId,
                      note,
                      criterion,
                    })
                    await refresh()
                    close()
                    toast('Decision recorded.')
                  }}
                />
                {canRevise && (
                  <div className="pw-between">
                    {frozen && (
                      <button className="link" onClick={() => show('editor')}>
                        Edit in new version
                      </button>
                    )}
                    <button className="link" onClick={() => show('aside')}>
                      Set aside…
                    </button>
                  </div>
                )}
              </>
            )}
            {modal === 'aside' && selected && (
              <>
                <p>
                  Remove {selected.id} from the new set? The original version and its results will remain
                  available.
                </p>
                <button
                  className="btn brandbtn"
                  disabled={disabled}
                  onClick={() =>
                    act(() =>
                      revise(
                        items.filter((q) => q.id !== selected.id),
                        'Set aside ' + selected.id,
                      ),
                    )
                  }
                >
                  Save new version
                </button>
              </>
            )}
            {modal === 'history' && (
              <>
                <h3>Question set versions</h3>
                {versions
                  .filter((item) => item.paper === v.paper)
                  .map((item) => (
                    <button
                      className="pw-row"
                      key={item.id}
                      onClick={() => {
                        close()
                        openPaper(trial.id, item.id)
                      }}
                    >
                      <b>V{item.number}</b>
                      <span className="pw-name">
                        {item.note === 'New paper' ? 'New question set' : item.note}
                        <small>
                          {item.owner} · {stamp(item.created)}
                        </small>
                      </span>
                      {item.count} questions{' '}
                      {v.id === item.id ? <Check size={16} /> : <ChevronRight size={16} />}
                    </button>
                  ))}
                <h3>V{v.number} · Run history</h3>
                {merged && (
                  <div>
                    <b>{merged.itemId} · Imported review</b>
                    <p>Reused the existing answer and grade. No additional model call.</p>
                    <div className="pw-line">
                      <a className="link" href={'#' + paperUrl(trial.id, merged.sourceParent)}>
                        Original grade
                      </a>
                      <a className="link" href={'#' + paperUrl(trial.id, merged.source)}>
                        Regrade
                      </a>
                    </div>
                  </div>
                )}
                {history.length === 0 && <p>No requests have been sent from this version.</p>}
                {history.map((r) => (
                  <details key={r.runId}>
                    <summary>
                      {experimentLabels[r.stage] || r.stage.replaceAll('_', ' ')} · {r.status} · {r.completed}
                      /{r.count}
                    </summary>
                    <small>
                      {stamp(r.updated)} · {r.runId}
                    </small>
                    <p>{r.error}</p>
                    {r.items.map((i) => (
                      <div className="pw-criterion" key={i.key}>
                        {i.key.split(':')[0]} · {i.status} · {i.receipt?.model}
                        <small>{i.receipt?.requestHash}</small>
                      </div>
                    ))}
                    {proposals.some((p) => p.id === r.runId) && (
                      <button
                        className="link"
                        onClick={() => openProposal(proposals.find((p) => p.id === r.runId)!)}
                      >
                        Open proposal
                      </button>
                    )}
                  </details>
                ))}
                <p>
                  Only the approved source text and one question are sent for each blind answer. The grader
                  receives that answer, inert code and criterion text with dimensions.
                  {v.scoreAdapter === 'paper.mixed.v2' && ' Explicit rubrics also include Add and Deduct labels.'}
                  {' '}Scoring weights stay local.
                </p>
              </>
            )}
            {modal === 'map' && (
              <>
                {!showCoverage && <DesignCoverage items={items} pages={pages} select={openItem} />}
                <h3>Design decisions</h3>
                <p>
                  {topics.length
                    ? 'Expand a decision to see its source and prerequisites.'
                    : 'Optionally ask AI to identify study rules and their dependencies in the source documents.'}
                </p>
                {topics.map((t) => (
                  <details key={t.id}>
                    <summary>
                      {t.id} · {t.title}
                    </summary>
                    <p>{t.rule}</p>
                    <small>
                      {t.element} ·{' '}
                      {t.depends.length ? 'Requires ' + t.depends.join(', ') : 'No prerequisites'}
                    </small>
                    <Citations evidence={t.evidence} pages={pages} />
                    {items
                      .filter((q) =>
                        q.evidence.some((e) =>
                          t.evidence.some((ref) => ref.doc === e.doc && ref.page === e.page),
                        ),
                      )
                      .map((q) => (
                        <button className="link" key={q.id} onClick={() => openItem(q)}>
                          Shared source page · {q.id}
                        </button>
                      ))}
                  </details>
                ))}
                {!frozen && (
                  <button className="btn" disabled={disabled} onClick={() => launch({ stage: 'study_map' })}>
                    Preview design mapping
                  </button>
                )}
              </>
            )}
            {modal === 'draft' && (
              <>
                <div className="pw-between">
                  <p>Set targets for the next draft from the protocol.</p>
                  <button className="link" onClick={add}>
                    Add manually
                  </button>
                </div>
                <div className="pw-line">
                  <button className="pw-chip" onClick={() => quota([1, 1, 1, 1, 1])}>
                    One per element
                  </button>
                  <button className="pw-chip" onClick={() => quota([2, 2, 2, 2, 2])}>
                    Two per element
                  </button>
                </div>
                {groups.map((g, i) => (
                  <label className="pw-between" key={g}>
                    {g}{' '}
                    <input
                      type="number"
                      min={0}
                      max={10}
                      value={counts[i]}
                      onChange={(e) => quota(counts.map((n, j) => (i === j ? Number(e.target.value) : n)))}
                    />
                  </label>
                ))}
                <small>
                  {requested} requested · up to {Math.min(6, requested)} in this batch ·{' '}
                  {Math.max(0, requested - 6)} later
                </small>
                <button
                  className="btn brandbtn"
                  disabled={
                    disabled ||
                    !counts.some(Boolean) ||
                    counts.some((n) => n < 0 || n > 10 || !Number.isInteger(n))
                  }
                  onClick={() => launch({ stage: 'study_set', counts })}
                >
                  Preview drafting request
                </button>
              </>
            )}
            {modal === 'proposal' && proposal && (
              <>
                <p>
                  {adjustment
                    ? 'Based on ' +
                      adjustment.length +
                      ' graded ' +
                      (adjustment.length === 1 ? 'question' : 'questions') +
                      ' (' +
                      adjustment.map((r) => r.id).join(', ') +
                      ')' +
                      '. Changes are saved in a new version.'
                    : proposal.feedback ||
                      'Choose which changes to keep. The original version will remain available.'}
                </p>
                {!currentAdjustments && (
                  <p className="warning">
                    These results have changed. Request new suggestions before saving.
                  </p>
                )}
                {proposal.missing.map((m) => (
                  <p className="warning" key={m.element}>
                    {m.element} · {m.reason}
                  </p>
                ))}
                {!proposal.changes.length && <p>No supported changes were proposed.</p>}
                {proposal.changes.map((c) => (
                  <div className="pw-criterion" key={c.item.id}>
                    <label className="pw-check">
                      <input
                        type="checkbox"
                        checked={checked.includes(c.item.id)}
                        onChange={(e) =>
                          choose(
                            e.target.checked
                              ? [...checked, c.item.id]
                              : checked.filter((k) => k !== c.item.id),
                          )
                        }
                      />
                      <b>
                        {c.item.id} · {actionLabel[c.op] || c.op} · {c.item.label}
                      </b>
                    </label>
                    <p>{c.reason}</p>
                    <details open={adjustment && checked.includes(c.item.id) ? true : undefined}>
                      <summary>Review differences and sources</summary>
                      {c.op === 'set_aside' ? (
                        <del>{c.item.prompt}</del>
                      ) : (
                        <Comparison before={items.find((x) => x.id === c.item.id)} item={c.item} />
                      )}
                      {c.op === 'add_item' && <p>{c.item.referenceAnswer}</p>}
                      <Citations evidence={c.item.evidence} pages={pages} />
                    </details>
                  </div>
                ))}
                <button
                  className="btn brandbtn"
                  disabled={disabled || !checked.length || !!historic || frozen || !currentAdjustments}
                  onClick={() => act(apply)}
                >
                  Save {checked.length} {checked.length === 1 ? 'change' : 'changes'} as a new version
                </button>
              </>
            )}
            {modal === 'batch' && (
              <>
                <p>
                  Each question has a separate context. Review the exact outgoing requests before sending.
                  Answers are frozen before the grading preview.
                </p>
                <div className="pw-line">
                  <button className="link" onClick={() => target(ids(items))}>
                    All
                  </button>
                  <button className="link" onClick={() => target([])}>
                    None
                  </button>
                  {pending.length > 0 && (
                    <button className="link" onClick={() => target(ids(pending))}>
                      Unanswered ({pending.length})
                    </button>
                  )}
                  {ready.length > 0 && (
                    <button className="link" onClick={() => target(ids(ready))}>
                      To grade ({ready.length})
                    </button>
                  )}
                </div>
                {items.map((q) => (
                  <label className="pw-check" key={q.id}>
                    <input
                      type="checkbox"
                      checked={runScope.includes(q.id)}
                      onChange={(e) =>
                        target(e.target.checked ? [...runScope, q.id] : runScope.filter((id) => id !== q.id))
                      }
                    />
                    <span className="pw-name">
                      {q.id} · {label(q)}
                    </span>
                    <small>{v.sapIds.includes(q.id) ? 'Protocol + SAP' : 'Protocol'}</small>
                  </label>
                ))}
                <div className="pw-line">
                  <button
                    className="btn brandbtn"
                    disabled={!runScope.length || disabled}
                    onClick={() =>
                      launch({
                        stage: 'answer',
                        ids: runScope,
                        fresh: runScope.every((id) => reviews[id].answer),
                      })
                    }
                  >
                    {runScope.length && runScope.every((id) => reviews[id].answer)
                      ? 'Preview fresh answers'
                      : 'Preview blind answers'}
                  </button>
                  <button
                    className="btn"
                    disabled={!runScope.length || disabled || runScope.some((id) => !reviews[id].answer)}
                    onClick={() =>
                      launch({
                        stage: 'judge',
                        ids: runScope,
                        fresh: runScope.every((id) => reviews[id].grade),
                      })
                    }
                  >
                    {runScope.length && runScope.every((id) => reviews[id].grade)
                      ? 'Preview regrading'
                      : 'Preview grading'}
                  </button>
                </div>
              </>
            )}
            {modal === 'sources' && (
              <>
                {data.sourceInfo.map((s) => (
                  <div key={s.doc}>
                    <div className="pw-between">
                      <b>
                        {s.doc} · {s.pages - s.omitted.length} / {s.pages} pages with text
                      </b>
                      {s.pdf &&
                        /^[a-f0-9]{64}$/.test(s.pdf) &&
                        trial.sourceDocuments?.some((d) => d.sha256 === s.pdf) && (
                          <a
                            className="link"
                            href={'/tdb-docs/' + s.pdf + '.pdf'}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Open bundled PDF
                          </a>
                        )}
                    </div>
                    {!!s.omitted.length && (
                      <small>No extracted text on p. {s.omitted.join(', ')}. Check the original PDF.</small>
                    )}
                  </div>
                ))}
                <p>Model requests use text only. Only approved materials are shared with answering models.</p>
                <details>
                  <summary>Read frozen source pages</summary>
                  {pages.map((p) => (
                    <details key={p.doc + p.page}>
                      <summary>
                        {p.doc} · p. {p.page}
                      </summary>
                      <p>{p.text}</p>
                    </details>
                  ))}
                </details>
                {canRevise && (
                  <SourceInput
                    query={query}
                    trial={trial}
                    done={(key) => {
                      if (key !== source) {
                        allow([])
                        setShareNew(false)
                      }
                      attach(key)
                    }}
                  />
                )}
                {source && (
                  <>
                    <p>
                      Authors can use the SAP. Allow answering models to see the SAP for selected questions
                      only. Changed public materials require fresh answers.
                    </p>
                    {canRevise && (
                      <div className="pw-line">
                        <button className="link" onClick={() => allow(ids(items))}>
                          All questions
                        </button>
                        <button
                          className="link"
                          onClick={() => {
                            allow([])
                            setShareNew(false)
                          }}
                        >
                          Author only
                        </button>
                      </div>
                    )}
                    <label className="pw-check">
                      <input
                        type="checkbox"
                        disabled={!canRevise}
                        checked={shareNew}
                        onChange={(e) => setShareNew(e.target.checked)}
                      />
                      Include this SAP by default for future questions
                    </label>
                    {items.map((q) => (
                      <label className="pw-check" key={q.id}>
                        <input
                          type="checkbox"
                          checked={sapIds.includes(q.id)}
                          disabled={!canRevise}
                          onChange={(e) =>
                            allow(e.target.checked ? [...sapIds, q.id] : sapIds.filter((id) => id !== q.id))
                          }
                        />
                        {q.id} · {label(q)}
                      </label>
                    ))}
                  </>
                )}
                {canRevise && (
                  <button
                    className="btn"
                    disabled={disabled || !source}
                    onClick={() => act(() => revise(items, 'Updated SAP access', '', sapIds, source))}
                  >
                    Save source scope as new version
                  </button>
                )}
              </>
            )}
            {modal === 'freeze' && (
              <>
                <p>
                  Freeze V{v.number} with its {items.length} questions, answer receipts and grades. Source
                  verification, derivation checks, peer review and contribution remain separate steps.
                </p>
                {items.some(missingDimensions) && (
                  <p className="warning">
                    This question set includes incomplete legacy rubric dimensions. Fix them before formal
                    release.
                  </p>
                )}
                <button
                  className="btn brandbtn"
                  disabled={disabled}
                  onClick={() =>
                    act(async () => {
                      await api(root + '/freeze', { owner: user, confirm: true })
                      await refresh()
                      close()
                    })
                  }
                >
                  Confirm freeze
                </button>
              </>
            )}
            {modal === 'export' && (
              <>
                <p>
                  Download the public question manifest separately from the private review record. Provide
                  only the approved source files for each question.
                </p>
                <button
                  className="btn"
                  onClick={() =>
                    saveJSON('questions-v' + v.number, {
                      study: trial.name,
                      questions: items.map((q) => ({
                        id: q.id,
                        prompt: q.prompt,
                        protocol: v.protocolHash,
                        ...(v.sapIds.includes(q.id) ? { sap: v.sources.SAP } : {}),
                      })),
                    })
                  }
                >
                  Public question manifest
                </button>
                <button className="btn" onClick={() => saveJSON('PRIVATE-review-v' + v.number, data)}>
                  Private review record
                </button>
              </>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}
