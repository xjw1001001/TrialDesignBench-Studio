import { RunHistory } from './ModelRun'
import { WorkflowLinks } from './guided/Hub'
import { paperUrl } from './paper/navigation'
import { StudyMap } from './StudyMap'
import { PublicCatalog, type CatalogItem } from './PublicCatalog'
import { ImportProgress, PublicSummary, SourceLinks, SubmissionDetails } from './Progress'
import { NewQuestionButton } from './QuestionLibrary'
import {
  ListContent,
  TrialSelect,
  questionPath,
  listPath,
  useListGroups,
  useListView,
} from './ListViews'
import { BuildButton, Reports } from './task'
import { useState, useMemo } from 'react'
import {
  Plus,
  ArrowRight,
  Download,
  BookOpen,
  ChevronRight,
  Search,
  FilePlus2,
  Layers3,
  FileText,
  ClipboardCheck,
  FileDown,
  BookMarked,
  Clock3,
  GitFork,
} from 'lucide-react'
import {
  uid,
  nav,
  fmt,
  stamp,
  useApp,
  ErrorBox,
  FileBox,
  Modal,
  PageTitle,
  urlD,
  Badge,
  states,
  statuses,
  Empty,
  download,
} from './core'
import { makeIntake, normalizeTrialId } from './domain'
import { GuideSwitch, TrialGuide, type GuideMode } from './TrialGuide'
import { downloadPublicPdf, type PublicDocument, type TrialInfo } from './trialLookup'
import { attachPdf } from './pdfStorage'
import type { Trial, Decision, Status } from './types'
function TrialLabel({ t }: { t: Trial }) {
  const { trials } = useApp()
  return (
    <span className="trial-label">
      <i className={'trial-dot dot' + (trials.indexOf(t) % 4)} />
      {t.name}
    </span>
  )
}
function Trend() {
  const paths = [
    'M0 20H22V30H46V42H83V57H95V72H120V91H150V107H162V121H190V138H207V150H240V175H262V186H300',
    'M0 20H33V26H54V34H80V45H119V54H144V68H168V78H190V89H218V101H242V109H267V125H300',
  ]
  return (
    <svg className="trend" viewBox="0 0 300 214" preserveAspectRatio="none" aria-hidden="true">
      {Array.from({ length: 11 }, (_, i) => (
        <path
          key={i}
          d={'M' + i * 30 + ' 0V214'}
          stroke="currentColor"
          opacity=".13"
          strokeDasharray="2 4"
        />
      ))}
      {Array.from({ length: 8 }, (_, i) => (
        <path
          key={i}
          d={'M0 ' + (i * 30 + 3) + 'H300'}
          stroke="currentColor"
          opacity=".13"
          strokeDasharray="2 4"
        />
      ))}
      {paths.map((d, i) => (
        <g key={i}>
          <path d={d + 'V214H0Z'} fill={i ? '#35bda5' : '#dcefd7'} opacity=".09" />
          <path
            d={d}
            fill="none"
            stroke={i ? '#12796e' : '#7da39b'}
            strokeWidth="1.6"
            strokeDasharray={i ? '' : '5 3'}
          />
        </g>
      ))}
      {[80, 150, 218].map((x, i) => (
        <circle
          key={x}
          cx={x}
          cy={[45, 68, 101][i]}
          r="3"
          stroke="#157870"
          strokeWidth="1.5"
          fill="#e3f7f1"
        />
      ))}
    </svg>
  )
}
export function Overview({ trialId }: { trialId: string }) {
  const { project, trials, dialog } = useApp()
  const { view, selector } = useListView()
  const selected = trials.filter((t) => !trialId || t.id === trialId)
  const groups = useListGroups(trialId)
  const questions = groups.flatMap(({ d, trial, questions }) =>
    questions.map((q) => ({ d, q, trial })),
  )
  const total = questions.length
  const work =
    questions.find(({ d }) => d.status === 'draft') ||
    questions.find(({ d }) => d.status === 'changes') ||
    questions[0]
  const counts = statuses.map((s) => questions.filter(({ d }) => d.status === s).length)
  const palette = ['#7d91ac', '#e6a347', '#d9705a', '#168571']
  return (
    <>
      <PageTitle title="Project overview" description={project.description || project.name}>
        <button className="btn" onClick={() => dialog('trial')}>
          <FilePlus2 />
          Add trial
        </button>
        <NewQuestionButton trialId={trialId || work?.d.trialId} />
      </PageTitle>
      <WorkflowLinks trialId={trialId} />
      <PublicSummary />
      <a className="loop-banner" href="#feedback">
        <span>
          <b>Feedback loop</b> · Review an agent’s answer, refine the benchmark and test the change
          together.
        </span>
        <ChevronRight size={17} />
      </a>
      <div className="metric-grid">
        <section className="panel pipeline">
          <div className="between">
            <h2>Question status</h2>
            <TrialSelect value={trialId} on={(id) => nav(listPath('home', id))} />
          </div>
          <div className="pipe-content">
            <div className="donut-wrap">
              <svg viewBox="0 0 132 132" aria-hidden="true">
                <circle cx="66" cy="66" r="56" fill="none" stroke="#eff3f3" strokeWidth="14" />
                {counts.map((n, i) => {
                  if (!n) return null
                  const start = (counts.slice(0, i).reduce((a, b) => a + b, 0) / total) * 100,
                    len = (n / total) * 100,
                    gap = total === n ? 0 : Math.min(1.4, len * 0.2)
                  return (
                    <circle
                      key={i}
                      cx="66"
                      cy="66"
                      r="56"
                      pathLength="100"
                      fill="none"
                      stroke={palette[i]}
                      strokeWidth="14"
                      strokeDasharray={len - gap + ' ' + (100 - len + gap)}
                      strokeDashoffset={-start - gap / 2}
                      transform="rotate(-90 66 66)"
                    />
                  )
                })}
              </svg>
              <div>
                <b>{total}</b>
                <span>Question{total === 1 ? '' : 's'}</span>
              </div>
            </div>
            <div className="legend">
              {statuses.map((s, i) => (
                <button key={s} onClick={() => nav(listPath('questions', trialId, s))}>
                  <i style={{ background: palette[i] }} />
                  {states[s]}
                  <b>{counts[i]}</b>
                  <ChevronRight />
                </button>
              ))}
            </div>
          </div>
        </section>
        <section className="continue panel">
          <Trend />
          <div className="continue-text">
            <div className="eyebrow">
              {work ? (
                <>
                  <BookMarked />
                  Continue working
                </>
              ) : (
                <>
                  <BookOpen />
                  Get started
                </>
              )}
            </div>
            <h2>
              {work
                ? (work.d.intake?.promptId !== work.q.label && work.q.label.trim()) ||
                  work.q.prompt.trim() ||
                  'Untitled question'
                : 'Create your first question'}
            </h2>
            <p>
              {work
                ? [work.trial, states[work.d.status]].filter(Boolean).join(' · ')
                : trials.length
                  ? 'Choose a trial and draft a question from the source document.'
                  : 'Add a trial and its source document.'}
            </p>
            <button
              className="btn brandbtn small"
              onClick={() => {
                if (work) nav(questionPath(work.d, work.q))
                else if (trialId) nav('trial/' + trialId)
                else if (trials.length) nav('trials')
                else dialog('trial')
              }}
            >
              {work
                ? 'Open question'
                : trialId
                  ? 'Open source'
                  : trials.length
                    ? 'Choose a trial'
                    : 'Add trial'}
              <ArrowRight />
            </button>
          </div>
        </section>
      </div>
      <StudyMap trialId={trialId} />
      {!!selected.length && (
        <>
          <div className="section-title tree-title">
            <h2>
              {view === 'trial'
                ? 'Questions by trial'
                : view === 'latest'
                  ? 'Latest questions'
                  : 'Questions by status'}
            </h2>
            <div className="actions">
              {selector}
              <a className="link" href={'#' + listPath('questions', trialId)}>
                View all <ArrowRight />
              </a>
            </div>
          </div>
          {view !== 'trial' && !total ? (
            <Empty title="No questions yet" />
          ) : (
            <ListContent
              key={trialId}
              groups={view === 'trial' ? groups : groups.filter((g) => g.questions.length)}
              trials={selected}
              mode="overview"
              view={view}
            />
          )}
        </>
      )}
    </>
  )
}
function DecisionsTable({ rows }: { rows: Decision[] }) {
  const { ds, trials, dialog } = useApp()
  const linkedCounts = new Map<string, number>()
  for (const d of ds) {
    for (const q of d.questions) {
      for (const id of new Set(q.linkedDecisions?.map((link) => link.id))) {
        if (id !== d.id) linkedCounts.set(id, (linkedCounts.get(id) ?? 0) + 1)
      }
    }
  }
  if (!rows.length)
    return (
      <div className="panel">
        <Empty title="No matching decisions">
          <button className="btn" onClick={() => dialog('new')}>
            <Plus />
            New decision
          </button>
        </Empty>
      </div>
    )
  return (
    <div className="panel table-wrap">
      <table>
        <thead>
          <tr>
            <th>Decision</th>
            <th>Trial</th>
            <th className="numcol">Questions</th>
            <th>Status</th>
            <th className="datecol">Updated</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => {
            const t = trials.find((t) => t.id === d.trialId)!
            const href = urlD(d.id)
            const linked = linkedCounts.get(d.id) ?? 0
            const count = d.questions.length + linked
            return (
              <tr key={d.id} onClick={() => nav(href)}>
                <td>
                  <div className="d-title">
                    <span
                      className={
                        'symbol sym' +
                        (d.category === 'Safety'
                          ? 'safe'
                          : d.category === 'Interim analyses'
                            ? 'time'
                            : d.category === 'Analysis populations'
                              ? 'pop'
                              : 'end')
                      }
                    >
                      {d.category === 'Safety' ? (
                        <ClipboardCheck />
                      ) : d.category === 'Interim analyses' ? (
                        <Clock3 />
                      ) : d.category === 'Analysis populations' ? (
                        <Layers3 />
                      ) : (
                        <GitFork />
                      )}
                    </span>
                    <div>
                      <a onClick={(e) => e.stopPropagation()} href={'#' + href}>
                        {d.title || 'Untitled decision'}
                      </a>
                      <small>
                        {d.category} <span>·</span> v{d.revision}
                      </small>
                    </div>
                  </div>
                </td>
                <td>
                  <TrialLabel t={t} />
                </td>
                <td className="numcol">
                  {count ? (
                    <a
                      className="linked-question-count"
                      href={'#questions/' + d.id}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={
                        'View ' +
                        count +
                        (count === 1 ? ' question' : ' questions') +
                        ' for ' +
                        d.title
                      }
                    >
                      {count}
                      <span>{count === 1 ? ' question' : ' questions'}</span>
                      {!!linked && <small>{linked} via other decisions</small>}
                    </a>
                  ) : (
                    count
                  )}
                </td>
                <td>
                  <Badge s={d.status} />
                </td>
                <td className="datecol" title={stamp(d.updated)}>
                  {fmt(d.updated)}
                </td>
                <td>
                  <ChevronRight size={15} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
export function DecisionList({ review, trialId }: { review: boolean; trialId: string }) {
  const { dialog } = useApp()
  const { view, selector } = useListView()
  const initial = location.hash.split('/')[1]?.split('?')[0]
  const [chosen, set] = useState<string | undefined>(
    review ? undefined : (statuses.find((s) => s === initial) ?? ''),
  )
  const filter = chosen ?? (view === 'status' ? '' : 'review')
  const [term, find] = useState('')
  const query = term.trim().toLowerCase()
  const items = useListGroups(trialId).filter(
    ({ trial, d }) =>
      !query ||
      [
        trial,
        d.title,
        d.rule,
        d.category,
        d.author,
        ...d.questions.flatMap((q) => [q.label, q.prompt]),
      ]
        .join(' ')
        .toLowerCase()
        .includes(query),
  )
  const groups = items.filter(({ d }) => !filter || d.status === filter)
  const visible = review ? groups.filter(({ d }) => d.status !== 'draft') : groups
  return (
    <div className="question-catalog">
      <PageTitle
        title={review ? 'Review queue' : 'Decision library'}
        description={
          review
            ? 'Review each decision and its questions together. Tab counts show decisions.'
            : 'Open a decision to review its rule. Select a question count to see all questions that use it.'
        }
      >
        {!review && (
          <button className="btn brandbtn" onClick={() => dialog('new')}>
            <Plus />
            New decision
          </button>
        )}
      </PageTitle>
      {review&&<WorkflowLinks trialId={trialId} />}
      <div className="tabs list-tabs">
        {(review ? ['review', 'changes', 'approved', ''] : ['', ...statuses]).map((s) => (
          <button
            aria-pressed={s === filter}
            className={s === filter ? 'on' : ''}
            key={s}
            onClick={() => set(s)}
          >
            {s ? states[s as Status] : 'All'}
            <span>
              {
                items.filter(({ d }) => (s ? d.status === s : !review || d.status !== 'draft'))
                  .length
              }
            </span>
          </button>
        ))}
      </div>
      <div className="filters">
        <div className="with-icon">
          <Search />
          <input
            type="search"
            value={term}
            onChange={(e) => find(e.target.value)}
            aria-label="Search decisions or questions"
            placeholder="Search decisions or questions…"
          />
        </div>
        <TrialSelect
          value={trialId}
          on={(id) => nav(listPath(review ? 'reviews' : 'decisions', id))}
        />
        {review && selector}
      </div>
      {review && <SubmissionDetails />}
      {!review ? (
        <DecisionsTable rows={visible.map((g) => g.d)} />
      ) : visible.length ? (
        <ListContent
          key={[trialId, filter, query].join('/')}
          groups={visible}
          mode="review"
          view={view}
          searching={!!query}
        />
      ) : (
        <div className="panel">
          <Empty title="No items in this queue" />
        </div>
      )}
    </div>
  )
}
export function Library({ catalogOpen = false }: { catalogOpen?: boolean }) {
  const { trials, ds, dialog, project } = useApp(),
    [term, set] = useState('')
  const [paper, setPaper] = useState<CatalogItem>()
  const list = trials.filter((t) =>
    [t.doi, t.indication, t.name, t.title].join(' ').toLowerCase().includes(term.toLowerCase()),
  )
  return (
    <>
      <PageTitle
        title="Trial library"
        description="Read the source, select evidence and draft a question."
      >
        <ImportProgress />
        <button className="btn brandbtn" onClick={() => dialog('trial')}>
          <Plus />
          Add trial
        </button>
      </PageTitle>
      {project.publicCatalog && <PublicCatalog onAdd={setPaper} initialOpen={catalogOpen} />}
      {paper && <TrialForm paper={paper} close={() => setPaper(undefined)} />}
      <SubmissionDetails />
      <div className="with-icon library-search">
        <Search />
        <input
          type="search"
          placeholder="Search by study, indication or DOI…"
          value={term}
          onChange={(e) => set(e.target.value)}
        />
      </div>
      <div className="trialcards">
        {list.map((t) => (
          <section key={t.id} className="panel trialcard">
            <div className="between">
              <TrialLabel t={t} />
              <span className="phase">{t.phase || 'Study'}</span>
            </div>
            <h2>
              <a className="catalog-trial-source" title="Read source" href={'#trial/' + t.id}>
                {t.title || t.sourceName}
              </a>
            </h2>
            <p>{t.indication}</p>
            <SourceLinks trial={t} />
            <div className="trialmeta">
              <FileText />
              {t.sourceName}
              <i>·</i>
              {ds.filter((d) => d.trialId === t.id).length} decision
              {ds.filter((d) => d.trialId === t.id).length === 1 ? '' : 's'}
            </div>
            <div className="between">
              <button className="btn" onClick={() => nav('trial/' + t.id)}>
                <Plus />
                New question
              </button>
              <button className="link" onClick={() => dialog('new', t.id)}>
                New decision
              </button>
            </div>
          </section>
        ))}
      </div>
      {!list.length && <Empty title="No trials found" />}
    </>
  )
}
export function TrialForm({ close, paper, startPaper = false }: {
  close: () => void
  paper?: CatalogItem
  startPaper?: boolean
}) {
  const { edit, project, data, trials, toast } = useApp()
  const [withAgent, setAgent] = useState(false)
  const [withSet, setWithSet] = useState(
    !paper && location.hash.startsWith('#workflow?') &&
    new URLSearchParams(location.hash.split('?')[1]).get('mode') === 'set',
  )
  const [mode, change] = useState<GuideMode>(''),
    [info, setInfo] = useState<TrialInfo>({
      name: paper?.name ?? '',
      title: paper?.title ?? '',
      doi: paper?.doi ?? '',
      phase: paper?.phase ?? '',
    }),
    [pdf, setPdf] = useState<File>(),
    [remember, setRemember] = useState(false),
    [publicPdfUrl, setPublicPdfUrl] = useState(''),
    [text, S] = useState(''),
    [busy, B] = useState(false),
    [saving, setSaving] = useState(false),
    [error, E] = useState(''),
    [pages, A] = useState<string[]>([]),
    [source, F] = useState('')
  const { name, title, doi, phase } = info
  const link = (id: string, t?: Trial) => {
    edit((s) => ({
      ...s,
      trials: t ? [...s.trials, t] : s.trials,
      projects: s.projects.map((p) =>
        p.id === project.id ? { ...p, trialIds: [...p.trialIds, id] } : p,
      ),
    }))
    close()
    if (startPaper) nav(paperUrl(id))
    else if (withSet) nav('workflow?mode=set&trial=' + encodeURIComponent(id))
    else nav((withAgent ? 'agent/' : 'trial/') + id)
  }
  async function upload(file: File | PublicDocument) {
    E('')
    B(true)
    try {
      const url = 'url' in file ? file.url : ''
      const f = 'url' in file ? await downloadPublicPdf(file) : file
      if (f.size > 25 * 1024 * 1024) throw Error('Choose a file under 25 MB.')
      let ps: string[] = []
      if (/\.pdf$/i.test(f.name)) {
        const r = await fetch('/api/extract', {
          method: 'POST',
          headers: { 'Content-Type': 'application/pdf' },
          body: f,
        })
        const result = await r.json()
        if (!r.ok) throw Error(result.detail)
        ps = result.pages
      } else {
        const raw = await f.text()
        ps = raw.split(/\f/)
      }
      if (!ps.join('').trim() || ps.join('').length > 4_000_000)
        throw Error('Choose a readable document under 4 million characters.')
      A(ps)
      F(f.name)
      setPdf(/\.pdf$/i.test(f.name) ? f : undefined)
      setPublicPdfUrl(url)
      if (
        !name.trim() &&
        !url &&
        !mode &&
        !/^(?:sap|prot(?:ocol)?|prot_sap|icf)[\s_-]*\d*\./i.test(f.name)
      )
        setInfo((v) => ({ ...v, name: v.name || f.name.replace(/\.[^.]+$/, '') }))
    } catch (e) {
      E(
        'url' in file && e instanceof TypeError
          ? 'Could not fetch the public PDF. Open the document link, save a copy and upload it here.'
          : (e as Error).message,
      )
    } finally {
      B(false)
    }
  }
  async function submit() {
    if (!name.trim() || (!text.trim() && !pages.length))
      return E('Add a trial identifier and a source document.')
    if (
      trials.some(
        (t) =>
          t.name.toLowerCase() === name.trim().toLowerCase() ||
          (doi.trim() && normalizeTrialId(t.doi) === normalizeTrialId(doi)),
      )
    )
      return E('This project already contains that trial or DOI.')
    const id = uid(),
      sections = (pages.length ? pages : [text]).map((s, i) => ({
        id: 'p' + (i + 1),
        title: pages.length ? 'Page ' + (i + 1) : 'Source notes',
        page: '' + (i + 1),
        section: '' + (i + 1),
        text: s,
      }))
    if (pdf) {
      setSaving(true)
      try {
        await attachPdf(id, pdf, pages, remember)
      } catch (e) {
        toast((e as Error).message)
      }
    }
    link(id, {
      id,
      name: name.trim(),
      title: title.trim() || name.trim(),
      phase,
      doi: doi.trim(),
      indication: paper?.indication ?? '',
      sourceName: source || 'Pasted text',
      sourceUrl: '',
      ...(publicPdfUrl && { publicPdfUrl }),
      sections,
    })
  }
  const other = data.trials.filter((t) => !project.trialIds.includes(t.id))
  return (
    <Modal title={startPaper ? 'Add study' : 'Add trial'} close={() => !saving && close()} wide={!!mode}>
      <fieldset disabled={busy || saving} className={'trial-intake' + (mode ? ' with-guide' : '')}>
        {paper ? (
          <div className="catalog-docs">
            <p>
              Choose a public document to load, or upload a saved copy below. Loading a document
              contacts Hugging Face.
            </p>
            {paper.protocolUrl && (
              <button
                className="btn"
                type="button"
                onClick={() =>
                  upload({
                    name: 'Protocol.pdf',
                    label: 'Protocol',
                    date: '',
                    url: paper.protocolUrl!,
                  })
                }
              >
                Load protocol
              </button>
            )}
            {paper.sapUrl && (
              <button
                className="btn"
                type="button"
                onClick={() =>
                  upload({
                    name: 'Study-document.pdf',
                    label: 'Source',
                    date: '',
                    url: paper.sapUrl!,
                  })
                }
              >
                Load {paper.sapType || 'SAP'}
              </button>
            )}
          </div>
        ) : (
          <GuideSwitch mode={mode} change={change} />
        )}
        <TrialGuide
          mode={mode}
          current={info}
          setInfo={setInfo}
          importDocument={upload}
          hasSource={!!pages.length || !!text.trim()}
        />
        <div className="stack trial-form">
          {!paper && other.length > 0 && (
            <label>
              Link a local trial
              <select value="" onChange={(e) => e.target.value && link(e.target.value)}>
                <option value="">Select an existing trial…</option>
                {other.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="form-pair">
            <label>
              Trial identifier
              <input
                required
                value={name}
                onChange={(e) => setInfo({ ...info, name: e.target.value })}
                placeholder="Study name or ID"
              />
              {mode === 'example' && <span className="hint trial-narrow-tip">Use DAPA-HF.</span>}
            </label>
            <label>
              Phase
              <select value={phase} onChange={(e) => setInfo({ ...info, phase: e.target.value })}>
                <option value="">Optional</option>
                {Array.from(
                  new Set([
                    'Phase I',
                    'Phase II',
                    'Phase III',
                    'Phase IV',
                    'Other',
                    ...(paper?.phase ? [paper.phase] : []),
                  ]),
                ).map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              {mode === 'example' && (
                <span className="hint trial-narrow-tip">Choose Phase III.</span>
              )}
            </label>
          </div>
          <label>
            Study title
            <input
              value={title}
              placeholder="Optional"
              onChange={(e) => setInfo({ ...info, title: e.target.value })}
            />
          </label>
          <label>
            DOI
            <input
              value={doi}
              placeholder="Optional, e.g. 10.1056/…"
              onChange={(e) => setInfo({ ...info, doi: e.target.value })}
            />
            {mode === 'example' && (
              <span className="hint trial-narrow-tip">Paper DOI · 10.1056/NEJMoa1911303</span>
            )}
          </label>
          <p className="hint">
            A trial identifier and public source are required. Text is saved locally. Use synthetic
            data and verify tables and symbols against the original.
          </p>
          {pages.length ? (
            <div className="trial-source-ready">
              <div className="between">
                <small role="status">
                  {source} · {pages.length} {pages.length === 1 ? 'page' : 'pages'}
                </small>
                <button
                  className="link"
                  onClick={() => {
                    A([])
                    F('')
                    setPdf(undefined)
                    setPublicPdfUrl('')
                    setRemember(false)
                  }}
                >
                  Remove
                </button>
              </div>
              {pdf && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                  />
                  <span>
                    Remember original PDF in this browser
                    <span className="hint">
                      Otherwise, the PDF is available only until you reload this tab.
                    </span>
                  </span>
                </label>
              )}
            </div>
          ) : (
            <>
              <FileBox
                accept=".pdf,.txt,.md"
                label={busy ? 'Preparing source…' : 'Choose a PDF, TXT or Markdown file'}
                onText={upload}
              />
              <label>
                Or paste source text
                <textarea
                  rows={3}
                  placeholder="Paste a section of the SAP or protocol…"
                  value={text}
                  onChange={(e) => S(e.target.value)}
                />
              </label>
            </>
          )}
          <ErrorBox error={error} />
        </div>
        <div className="modalfoot">
          <button className="btn" onClick={close}>
            Cancel
          </button>
          {!startPaper && (
            <div className="study-after-add">
              <label className="agent-after-add">
                <input
                  type="checkbox"
                  checked={withAgent}
                  onChange={(e) => {
                    setAgent(e.target.checked)
                    if (e.target.checked) setWithSet(false)
                  }}
                />
                Plan questions with Agent
              </label>
              <label className="agent-after-add">
                <input
                  type="checkbox"
                  checked={withSet}
                  onChange={(e) => {
                    setWithSet(e.target.checked)
                    if (e.target.checked) setAgent(false)
                  }}
                />
                Generate a question set after adding this trial
              </label>
            </div>
          )}
          <button className="btn brandbtn" disabled={busy || saving} onClick={submit}>
            {saving ? 'Adding…' : startPaper ? 'Add study' : 'Add trial'}
          </button>
        </div>
      </fieldset>
    </Modal>
  )
}
export function Exports() {
  const { ds, trials, user, data, project } = useApp(),
    [id, set] = useState(
      trials.find((t) => t.id === location.hash.split('/')[1])?.id || trials[0]?.id || '',
    ),
    [skip, exclude] = useState<string[]>([]),
    [preview, view] = useState(false)
  const t = trials.find((t) => t.id === id),
    rows = data.decisions.filter((d) => d.projectId === project.id && d.trialId === id),
    selected = rows.filter((d) => !skip.includes(d.id) && d.status === 'approved')
  const content = useMemo(() => {
    try {
      return t && selected.length ? makeIntake(t, selected, user) : null
    } catch (e) {
      return (e as Error).message
    }
  }, [t, user, selected.map((d) => d.id).join(' '), ds.length])
  const file = t?.name.replace(/[^\p{L}\p{N}_-]/gu, '_') + '_intake.json'
  return (
    <>
      <PageTitle
        title="Exports"
        description="Assemble approved decisions into one TrialDesignBench intake per study."
      >
        <button className="btn" onClick={() => download('studio-backup.json', data)}>
          <DatabaseIcon />
          Workspace backup
        </button>
      </PageTitle>
      {!t ? (
        <Empty title="Add a trial to export questions" />
      ) : (
        <div className="export-grid">
          <section className="panel block">
            <div className="between">
              <h2>Choose decisions</h2>
              <TrialSelect
                value={id}
                on={(v) => {
                  set(v)
                  exclude([])
                }}
                setAll={false}
              />
            </div>
            <p className="hint pad">
              Only approved decisions can be included. Editing an approved revision will return it
              to draft.
            </p>
            {rows.map((d) => (
              <div className="exportitem" key={d.id}>
                <label className="check">
                  <input
                    type="checkbox"
                    disabled={d.status !== 'approved'}
                    checked={selected.includes(d)}
                    onChange={(e) =>
                      exclude(e.target.checked ? skip.filter((x) => x !== d.id) : [...skip, d.id])
                    }
                  />
                  <div>
                    {d.title || 'Untitled decision'}
                    <small>
                      v{d.revision} · {d.questions.length} question
                      {d.questions.length === 1 ? '' : 's'}
                    </small>
                  </div>
                </label>
                <Badge s={d.status} />
              </div>
            ))}
            {!rows.length && <Empty title="No decisions yet" />}
          </section>
          <aside className="panel block exportinfo">
            <h2>Intake JSON</h2>
            <small>{t.name}</small>
            <div className="between">
              <span>Decisions</span>
              <b>{selected.length}</b>
            </div>
            <div className="between">
              <span>Questions</span>
              <b>{selected.flatMap((d) => d.questions).length}</b>
            </div>
            <div className="between">
              <span>Scored criteria</span>
              <b>{selected.flatMap((d) => d.questions).flatMap((q) => q.criteria).length}</b>
            </div>
            <p className="hint">
              Contains hidden rubrics. Keep this file with reviewers. Supply the reviewed source
              separately for evaluation.
            </p>
            {selected.some(
              (d) =>
                d.author === 'Demo Author' ||
                data.reviews.some((r) => r.decisionId === d.id && r.reviewer === 'Demo Reviewer'),
            ) && (
              <div className="warning">
                Includes demonstration material. Verify against the original before research use.
              </div>
            )}
            {typeof content === 'string' ? (
              <ErrorBox error={content} />
            ) : content ? (
              <>
                <button className="btn" onClick={() => view(true)}>
                  Preview JSON
                </button>
                <button className="btn" onClick={() => download(file, content)}>
                  <Download />
                  Download intake
                </button>
                <BuildButton key={content.submissionId} intake={content} trial={t} ds={selected} />
              </>
            ) : (
              <p className="hint">Select an approved decision.</p>
            )}
          </aside>
        </div>
      )}
      {t && <RunHistory trial={t} />}
      {t && <Reports trial={t} />}
      {preview && (
        <Modal title="Intake preview" wide close={() => view(false)}>
          <pre>{JSON.stringify(content, null, 2)}</pre>
          <div className="modalfoot">
            <button className="btn brandbtn" onClick={() => download(file, content)}>
              <Download />
              Download intake
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
function DatabaseIcon() {
  return <FileDown />
}
