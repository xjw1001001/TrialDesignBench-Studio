import { useRef, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import './style.css'
import {
  LayoutDashboard,
  Route,
  BookOpen,
  MessageSquareText,
  ClipboardCheck,
  Search,
  ChevronsUpDown,
  ChevronRight,
  CheckCheck,
  Loader2,
  CloudOff,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings2,
  Check,
  Menu,
  CircleHelp,
  SlidersHorizontal,
  FlaskConical,
  RefreshCw,
} from 'lucide-react'
import {
  Ctx,
  initials,
  useApp,
  nav,
  urlD,
  newDecision,
  Modal,
  ActionRow,
  Empty,
  uid,
  download,
  ErrorBox,
  personal,
  type Dialog,
  type Shared,
} from './core'
import { listPath } from './ListViews'
import { Overview, Library, DecisionList, Exports, TrialForm } from './overview'
import { QuestionLibrary, questionPath } from './QuestionLibrary'
import { CriticLibrary } from './CriticLibrary'
import { AISettings } from './ai'
import { EvaluationLab } from './EvaluationLab'
import { HarborLab } from './HarborLab'
import { SolverLab } from './SolverLab'
import { Coverage } from './Coverage'
import { StudyMap } from './StudyMap'
import { AgentWorkspace } from './AgentWorkspace'
import { mapTopics } from './studyCoverage'
import { Feedback } from './FeedbackPanel'
import { Editor, Reader } from './editor'
import { Workflow } from './guided/Workflow'
import { onProtocol } from './guided/protocol'
import type { Snapshot, Project } from './types'
const root = createRoot(document.getElementById('root')!)
const workspaceLinks = [
  { id: 'home', name: 'Overview', icon: LayoutDashboard },
  { id: 'workflow', name: 'Guided workflows', icon: Route },
  { id: 'questions', name: 'Questions', icon: MessageSquareText },
  { id: 'reviews', name: 'Review queue', icon: ClipboardCheck },
  { id: 'lab', name: 'Evaluation lab', icon: FlaskConical },
  { id: 'feedback', name: 'Feedback loop', icon: RefreshCw },
]
const otherPages = [
  { id: 'decisions', name: 'Decision library', parent: 'questions' },
  { id: 'exports', name: 'Exports', parent: 'lab' },
  { id: 'coverage', name: 'Coverage', parent: 'lab' },
  { id: 'map', name: 'Coverage map', parent: 'home' },
  { id: 'agent', name: 'Agent workspace', parent: 'questions' },
  { id: 'critic', name: 'Critic Agent', parent: 'questions' },
  { id: 'trials', name: 'Trial library' },
  { id: 'ai', name: 'AI settings' },
]
function Start() {
  const [state, set] = useState<Snapshot>(),
    [err, bad] = useState('')
  useEffect(() => {
    fetch('/api/state')
      .then(async (r) => {
        if (!r.ok) throw Error('Could not open the local workspace.')
        set(await r.json())
      })
      .catch((e) => bad(e.message))
  }, [])
  if (!state)
    return (
      <div className="loading">
        <img width="44" src="/studio.svg" />
        <h2>TrialDesignBench Studio</h2>
        {err ? (
          <>
            <p>{err}</p>
            <button className="btn" onClick={() => location.reload()}>
              Retry
            </button>
          </>
        ) : (
          <Loader2 className="spin" />
        )}
      </div>
    )
  return <App initial={state} />
}
function isPublicRoute() {
  return (
    ['#public', '#public/map', '#public/critic'].includes(location.hash.split('?')[0]) ||
    location.hash.startsWith('#public/agent/') ||
    /^#public\/workflow(?:[/?]|$)/.test(location.hash)
  )
}
function initialProject(projects: Project[]) {
  const source = projects.find((p) => p.publicCatalog)
  if (isPublicRoute() && source) {
    localStorage.studioProject = source.id
    return source.id
  }
  return localStorage.studioProject || ''
}
function App({ initial }: { initial: Snapshot }) {
  const [data, setData] = useState(initial.data),
    snap = useRef(initial),
    busy = useRef(false),
    timer = useRef<number>(0),
    dirty = useRef(false)
  const [status, save] = useState('saved'),
    [failure, setFailure] = useState('')
  const [proj, pick] = useState(() => initialProject(initial.data.projects)),
    [user, set] = useState<string>(localStorage.studioUser || 'Local author')
  const [message, say] = useState(''),
    hide = useRef<number>(0)
  const toast = (msg: string) => {
    say(msg)
    clearTimeout(hide.current)
    hide.current = window.setTimeout(() => say(''), 3300)
  }
  const [route, go] = useState(location.hash.slice(1) || 'home'),
    [modal, open] = useState<Dialog>(null),
    [forTrial, select] = useState(''),
    [collapsed, fold] = useState(() => localStorage.studioNavCollapsed === 'true'),
    [mobile, setMobile] = useState(false)
  function dialog(d: Dialog, t?: string) {
    open(d)
    select(t || '')
    setMobile(false)
  }
  const [path, query] = route.split('?', 2)
  const [page, id, tab, subId] = path.replace(/^public\/(?=map$|critic$|agent\/|workflow(?:\/|$))/, '').split('/')
  const project = data.projects.find((p) => p.id === proj) ?? data.projects[0]
  const trials = data.trials.filter((t) => project.trialIds.includes(t.id))
  const params = new URLSearchParams(query)
  const trialId = trials.find((t) => t.id === params.get('trial'))?.id ?? ''
  const workspacePath = (key: string) =>
    key === 'agent' && page === 'agent'
      ? path
      : listPath(
          key,
          ['home', 'workflow', 'map', 'coverage', 'questions', 'reviews', 'decisions', 'critic'].includes(key)
            ? trialId
            : '',
        )
  const ds = data.decisions
    .filter((d) => d.projectId === project.id)
    .sort((a, b) => b.updated.localeCompare(a.updated))
  const d = ds.find((d) => d.id === id),
    t = trials.find((t) => t.id === (page === 'decision' || page === 'questions' ? d?.trialId : id))
  const selectNav =
    page === 'harbor' || page === 'solver' ? 'lab' : page === 'decision'
      ? tab === 'review'
        ? 'reviews'
        : tab === 'questions'
          ? 'questions'
          : 'decisions'
      : page === 'trial'
        ? 'trials'
        : page === 'public'
          ? 'home'
          : page
  const qcount = ds.filter(
    (d) => (!trialId || trialId === d.trialId) && d.status === 'review',
  ).length
  const editing = page === 'decision' || page === 'trial'
  const changeProject = (p: string) => {
    localStorage.studioProject = p
    pick(p)
    nav('home')
    dialog(null)
  }
  const setUser = (s: string) => {
    localStorage.studioUser = s
    set(s)
  }
  useEffect(() => {
    function pop() {
      if (isPublicRoute()) pick(initialProject(snap.current.data.projects))
      go(location.hash.slice(1) || 'home')
      open(null)
      setMobile(false)
      window.scrollTo(0, 0)
    }
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!document.querySelector('dialog[open]')) dialog('search')
      }
    }
    function leave(e: BeforeUnloadEvent) {
      if (dirty.current) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('hashchange', pop)
    window.addEventListener('keydown', key)
    window.addEventListener('beforeunload', leave)
    return () => {
      window.removeEventListener('hashchange', pop)
      window.removeEventListener('keydown', key)
      window.removeEventListener('beforeunload', leave)
    }
  }, [])
  useEffect(() => {
    document.title = (d?.title || t?.name || project.name) + ' · TrialDesignBench Studio'
  }, [route, d?.title, project.name])
  async function persist() {
    if (busy.current || !dirty.current) return
    busy.current = true
    save('saving')
    try {
      while (dirty.current) {
        const sent = snap.current
        const r = await fetch('/api/state', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sent),
        })
        if (r.status === 409)
          throw Error(
            'Another tab has saved a newer version. Download your edits and reload to continue.',
          )
        if (!r.ok) throw Error((await r.json()).detail || 'The local save failed.')
        const res: Snapshot = await r.json()
        dirty.current = sent.data !== snap.current.data
        snap.current = { version: res.version, data: snap.current.data }
      }
      save('saved')
      setFailure('')
    } catch (e) {
      save('error')
      setFailure(String(e instanceof Error ? e.message : e))
    } finally {
      busy.current = false
    }
  }
  const edit: Shared['edit'] = (fn) => {
    const next = fn(snap.current.data)
    snap.current = { ...snap.current, data: next }
    dirty.current = true
    setData(next)
    save('saving')
    clearTimeout(timer.current)
    timer.current = window.setTimeout(persist, 260)
  }
  const patch: Shared['patch'] = (id, values, r) =>
    edit((s) => ({
      ...s,
      decisions: s.decisions.map((o) =>
        o.id === id ? { ...o, ...values, updated: new Date().toISOString() } : o,
      ),
      reviews: r ? [r, ...s.reviews] : s.reviews,
    }))
  const create: Shared['create'] = (d) => {
    edit((s) => ({ ...s, decisions: [d, ...s.decisions] }))
    nav(urlD(d.id, d.status === 'review' ? 'review' : d.questions.length ? 'questions' : 'rule'))
    dialog(null)
  }
  const ctx: Shared = {
    data,
    ds,
    project,
    trials,
    user,
    changeProject,
    dialog,
    edit,
    patch,
    create,
    setUser,
    toast,
  }
  const subpage = otherPages.find((l) => l.id === selectNav)
  const section = workspaceLinks.find((l) => l.id === (subpage?.parent ?? selectNav))
  const title = subpage?.name ?? section?.name ?? 'Overview'
  return (
    <Ctx.Provider value={ctx}>
      <div className={'app ' + (collapsed ? 'fold ' : '') + (mobile ? 'mobile-open' : '')}>
        {mobile && (
          <button className="shade" aria-label="Close sidebar" onClick={() => setMobile(false)} />
        )}
        <aside className="sidebar" id="studio-navigation">
          <a className="brand" href="#home">
            <img src="/studio.svg" />
            <div>
              TrialDesignBench<span>STUDIO</span>
            </div>
          </a>
          <button
            className="projectSelect"
            title="Switch project"
            onClick={() => dialog('projects')}
          >
            <span className="project-letter">{project.name[0].toUpperCase()}</span>
            <b>{project.name}</b>
            <ChevronsUpDown />
          </button>
          <div className="side-label">Workspace</div>
          <nav aria-label="Workspace">
            {workspaceLinks.map((l) => (
              <a
                href={'#' + workspacePath(l.id)}
                key={l.id}
                className={l.id === section?.id ? 'active' : ''}
                aria-current={l.id === section?.id ? (subpage ? 'location' : 'page') : undefined}
                onClick={() => setMobile(false)}
              >
                <l.icon />
                {l.name}
                {l.id === 'reviews' && qcount > 0 && <em>{qcount}</em>}
              </a>
            ))}
          </nav>
          <div className="trial-nav">
            <a
              href="#trials"
              aria-current={selectNav === 'trials' ? 'location' : undefined}
              onClick={() => setMobile(false)}
            >
              <BookOpen />
              Trial library
            </a>
            <button aria-label="Add trial" title="Add trial" onClick={() => dialog('trial')}>
              <Plus />
            </button>
          </div>
          <nav className="side-trials" aria-label="Trials">
            {trials.map((v, i) => (
              <a
                key={v.id}
                href={'#trial/' + v.id}
                className={v.id === t?.id ? 'selected' : ''}
                onClick={() => setMobile(false)}
              >
                <i className={'trial-dot dot' + (i % 4)} />
                <span>{v.name}</span>
              </a>
            ))}
          </nav>
          <div className="sideend">
            <a
              href="#ai"
              className="guide-link"
              aria-current={selectNav === 'ai' ? 'page' : undefined}
              onClick={() => setMobile(false)}
            >
              <SlidersHorizontal />
              AI settings
            </a>
            <button className="guide-link" onClick={() => dialog('guide')}>
              <CircleHelp />
              Quick guide
            </button>
            <button className="identity" title="Local profile" onClick={() => dialog('profile')}>
              <span className="avatar">{initials(user)}</span>
              <div>
                <b>{user}</b>
                <small>Local profile</small>
              </div>
              <Settings2 />
            </button>
          </div>
        </aside>
        <div className="mainpane">
          <header className="bar">
            <button
              className="icon desk-toggle"
              title={collapsed ? 'Show navigation' : 'Hide navigation'}
              aria-label={collapsed ? 'Show navigation' : 'Hide navigation'}
              aria-controls="studio-navigation"
              aria-expanded={!collapsed}
              onClick={() => {
                localStorage.studioNavCollapsed = String(!collapsed)
                fold(!collapsed)
              }}
            >
              {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
            </button>
            <button
              className="icon mobile-toggle"
              aria-label="Menu"
              aria-controls="studio-navigation"
              aria-expanded={mobile}
              onClick={() => setMobile(!mobile)}
            >
              <Menu />
            </button>
            <div className="crumb">
              <button onClick={() => dialog('projects')}>{project.name}</button>
              <ChevronRight />
              {subpage && section && (
                <>
                  <a className="crumb-parent" href={'#' + workspacePath(section.id)}>
                    {section.name}
                  </a>
                  <ChevronRight />
                </>
              )}
              <a href={'#' + workspacePath(selectNav)}>{title}</a>
              {t && (
                <>
                  <ChevronRight />
                  <b>{t.name}</b>
                </>
              )}
            </div>
            <div className="rightbar">
              <span className={'sync ' + status} title="Workspace storage on this computer">
                {status === 'saved' ? (
                  <>
                    <CheckCheck />
                    Saved locally
                  </>
                ) : status === 'saving' ? (
                  <>
                    <Loader2 className="spin" />
                    Saving…
                  </>
                ) : (
                  <>
                    <CloudOff />
                    Unsaved
                  </>
                )}
              </span>
              <button className="searchbtn" onClick={() => dialog('search')}>
                <Search />
                <span>Search</span>
                <kbd>Ctrl K</kbd>
              </button>
            </div>
          </header>
          {failure && (
            <div className="saveError">
              {failure}
              <button className="btn" onClick={persist}>
                Retry
              </button>
              <button className="btn" onClick={() => download('studio-recovery.json', data)}>
                Download edits
              </button>
            </div>
          )}
          <main className={editing ? 'editor-main' : 'content'} key={path + project.id}>
            {data.practice === true && (
              <div className="loop-banner">
                <span>
                  <b>Practice workspace</b> ·{' '}
                  {page === 'harbor' || !!project.harborPairs?.length
                    ? 'Harbor uses local containers and external replies. Keep evaluation files private.'
                    : 'The sample answers and ratings are fictional. Edits disappear when this server stops.'}
                </span>
                <a className="link" href="#feedback">
                  View feedback
                </a>
              </div>
            )}
            {page === 'trials' ? (
              <Library catalogOpen={id === 'catalog'} />
            ) : page === 'workflow' ? (
              <Workflow id={id} trialId={trialId} mode={params.get('mode')||undefined} />
            ) : page === 'questions' ? (
              <QuestionLibrary decision={d} statusFilter={params.get('status')} trialId={trialId} />
            ) : page === 'critic' ? (
              <CriticLibrary trialId={trialId} initialQuery={params.get('q') ?? ''} />
            ) : page === 'decisions' || page === 'reviews' ? (
              <DecisionList trialId={trialId} review={page === 'reviews'} />
            ) : page === 'ai' ? (
              <AISettings />
            ) : page === 'exports' ? (
              <Exports />
            ) : page === 'feedback' ? (
              <Feedback reportId={id} questionId={params.get('question')} />
            ) : page === 'harbor' ? (
              <HarborLab key={project.id + '/' + route} id={id} />
            ) : page === 'solver' ? (
              <SolverLab key={project.id + '/' + route} pairId={id} attemptId={tab} />
            ) : page === 'lab' ? (
              <EvaluationLab />
            ) : page === 'coverage' ? (
              <Coverage trialId={trialId} />
            ) : page === 'map' ? (
              <StudyMap trialId={trialId} focus />
            ) : page === 'agent' && t ? (
              <AgentWorkspace key={project.id + '/' + t.id} t={t} step={tab} />
            ) : page === 'decision' && d && t ? (
              <Editor key={d.id} d={d} t={onProtocol(t,d.evidence)} tab={tab || 'rule'} />
            ) : page === 'trial' && t ? (
              <Reader
                key={project.id + '/' + t.id}
                t={t}
                topic={tab === 'topic' ? mapTopics.find((v) => v.id === subId) : undefined}
              />
            ) : (
              <Overview trialId={trialId} />
            )}
          </main>
        </div>
        {modal && <Pop key={modal} type={modal} trial={forTrial} />}
        {message && (
          <div role="status" className="toast">
            <Check />
            {message}
          </div>
        )}
      </div>
    </Ctx.Provider>
  )
}
function Pop({ type, trial }: { type: Dialog; trial: string }) {
  const { data, project, changeProject, user, setUser, trials, dialog, edit, create, ds } =
      useApp(),
    close = () => dialog(null)
  const [value, input] = useState(type === 'profile' ? user : ''),
    [desc, describe] = useState(''),
    [tid, choose] = useState(trial || trials[0]?.id || ''),
    [picks, pick] = useState<string[]>([]),
    [err, bad] = useState('')
  const go = (path: string) => {
    close()
    nav(path)
  }
  if (type === 'guide')
    return (
      <Modal title="Build a trial benchmark" close={close}>
        <div className="stack tour">
            <a
              className="btn soft"
              href="https://xjw1001001.github.io/TrialDesignBench-Studio/tutorial/"
              target="_blank"
              rel="noopener noreferrer"
            >
              Explore interactive tutorials ↗
            </a>
          <p className="hint">
            The oncology pilot includes two public trials and six example decisions. Reviews and
            approvals in the starter data are for practice.
          </p>
          <div>
            <b>1. Choose a source</b>
            <p>
              In Questions, choose New question and select a trial. Highlight one or more passages,
              or add a whole page. Click a linked passage to check the original wording. For a
              worked example, use Add trial and open the DAPA-HF guide.
            </p>
          </div>
          <div>
            <b>2. Write the questions</b>
            <p>
              Describe a case in Idea or paste a question and rubric in Paste. Choose Structure
              locally to work offline. Review the prompt, scoring criteria and source. Check whether
              an existing decision covers the case or a new rule is needed. In Questions, open
              Decision library to inspect the questions linked to each rule.
            </p>
          </div>
          <div>
            <b>3. Review a locked version</b>
            <p>
              Check the question and its decision together in Review queue. Switch to a different
              profile to practice review. Request changes or approve. To revise, switch back, create
              a revision and use Versions to inspect the changes.
            </p>
          </div>
          <div>
            <b>4. Build and score</b>
            <p>
              In Evaluation lab, select Open evaluation &amp; exports. Choose approved decisions for
              one trial. Build a task offline to inspect the instructions and test the rubric with
              manual verdicts. Keep private scoring files separate from the agent.
            </p>
          </div>
          <div>
            <b>5. Try an optional model run</b>
            <p>
              In AI settings, preview a fictional sample. To try the model on a public trial, choose
              Draft with AI or AI questions. In a built task, open AI run to generate answers, then
              grade them in a separate request. Inspect each preview before sending. Calls may incur
              charges.
            </p>
            <button className="link" onClick={() => go('ai')}>
              Open AI settings
            </button>
          </div>
          <div>
            <b>6. Follow up on a missed criterion</b>
            <p>
              Open Feedback loop after saving a score. Compare the answer with its source, record
              your assessment and draft a change. Review the revision and link the next scorecard
              before closing the finding. Open Coverage in Evaluation lab to see what still needs
              testing.
            </p>
            <button className="link" onClick={() => go('feedback')}>
              Open feedback loop
            </button>
          </div>
          <div className="modalfoot">
            <button className="btn" onClick={close}>
              Close
            </button>
            <button className="btn brandbtn" onClick={() => go('questions')}>
              Open Questions
            </button>
          </div>
        </div>
      </Modal>
    )
  if (type === 'trial') return <TrialForm close={close} />
  if (type === 'projects')
    return (
      <Modal title="Projects" close={close}>
        {data.projects.map((p) => (
          <ActionRow
            key={p.id}
            title={p.name}
            sub={
              (p.id === project.id ? 'Current · ' : '') +
              p.trialIds.length +
              (p.trialIds.length === 1 ? ' trial' : ' trials')
            }
            onClick={() => changeProject(p.id)}
          />
        ))}
        <div className="modalfoot">
          <button className="btn brandbtn" onClick={() => dialog('project')}>
            <Plus />
            New project
          </button>
        </div>
      </Modal>
    )
  if (type === 'search') {
    const match = (s: string) => s.toLowerCase().includes(value.trim().toLowerCase())
    const t = trials.filter((a) => match(a.name + ' ' + a.title)),
      questions = value.trim()
        ? ds.flatMap((d) =>
            d.questions.filter((q) => match(q.label + ' ' + q.prompt)).map((q) => ({ d, q })),
          )
        : [],
      dec = ds.filter((d) => match(d.title + ' ' + d.rule + ' ' + d.category))
    return (
      <Modal title="Search this project" close={close}>
        <input
          autoFocus
          type="search"
          placeholder="Question, trial, decision or rule…"
          value={value}
          onChange={(e) => input(e.target.value)}
        />
        {questions.map(({ d, q }) => (
          <ActionRow
            key={d.id + '/' + q.id}
            title={q.label || 'Untitled question'}
            sub={
              'Question · ' + trials.find((trial) => trial.id === d.trialId)?.name + ' · ' + d.title
            }
            onClick={() => go(questionPath(d, q))}
          />
        ))}
        {t.map((a) => (
          <ActionRow key={a.id} title={a.name} sub={a.title} onClick={() => go('trial/' + a.id)} />
        ))}
        {dec.map((d) => (
          <ActionRow
            key={d.id}
            title={d.title || 'Untitled decision'}
            sub={trials.find((t) => t.id === d.trialId)!.name + ' · ' + d.category}
            onClick={() => go(urlD(d.id))}
          />
        ))}
        {!questions.length && !dec.length && !t.length && <Empty title="No matching items" />}
      </Modal>
    )
  }
  if (type === 'new' && !trials.length)
    return (
      <Modal title="Add a source first" close={close}>
        <p>This project needs at least one trial before you can author a decision.</p>
        <div className="modalfoot">
          <button className="btn brandbtn" onClick={() => dialog('trial')}>
            Add trial
          </button>
        </div>
      </Modal>
    )
  const title =
    type === 'profile' ? 'Local profile' : type === 'new' ? 'New decision' : 'New project'
  function submit() {
    if (type === 'new' && !value.trim()) return go('trial/' + tid)
    if (!value.trim()) return bad('Enter a name to continue.')
    if (type === 'profile') {
      if (!personal(value)) return bad('Use up to 80 characters.')
      setUser(value.trim())
      return close()
    }
    if (type === 'new') {
      const t = trials.find((t) => t.id === tid)!
      create({ ...newDecision(t, project, user), title: value.trim() })
      return
    }
    const p: Project = { id: uid(), name: value.trim(), description: desc.trim(), trialIds: picks }
    edit((s) => ({ ...s, projects: [...s.projects, p] }))
    changeProject(p.id)
  }
  return (
    <Modal title={title} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
        className="stack"
      >
        {type === 'profile' && (
          <>
            <p className="hint">
              Try an author and reviewer handoff with local display names. These names have no
              account verification.
            </p>
            <div className="actions">
              <button className="btn" type="button" onClick={() => input('Local author')}>
                Local author
              </button>
              <button className="btn" type="button" onClick={() => input('Demo Reviewer')}>
                Demo Reviewer
              </button>
            </div>
          </>
        )}
        {type === 'new' && (
          <label>
            Trial
            <select value={tid} onChange={(e) => choose(e.target.value)}>
              {trials.map((t) => (
                <option value={t.id} key={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {type === 'profile'
            ? 'Display name'
            : type === 'new'
              ? 'Manual decision title (optional)'
              : 'Project name'}
          <input
            autoFocus
            value={value}
            onChange={(e) => input(e.target.value)}
            placeholder={
              type === 'new'
                ? 'Leave blank to start with an idea or paste a question'
                : type === 'project'
                  ? 'e.g. Cardiology pilot'
                  : 'Full name'
            }
          />
        </label>
        {type === 'project' && (
          <>
            <label>
              Description
              <textarea value={desc} onChange={(e) => describe(e.target.value)} />
            </label>
            <div className="field">
              Include existing trials <span className="muted">(optional)</span>
            </div>
            {data.trials.map((t) => (
              <label className="check" key={t.id}>
                <input
                  type="checkbox"
                  checked={picks.includes(t.id)}
                  onChange={(e) =>
                    pick(e.target.checked ? [...picks, t.id] : picks.filter((x) => x !== t.id))
                  }
                />
                {t.name}
              </label>
            ))}
          </>
        )}
        <ErrorBox error={err} />
        <div className="modalfoot">
          <button className="btn" type="button" onClick={close}>
            Cancel
          </button>
          <button className="btn brandbtn">
            {type === 'profile'
              ? 'Save profile'
              : type === 'new'
                ? value.trim()
                  ? 'Create decision'
                  : 'Open question builder'
                : 'Create project'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
root.render(<Start />)
