import { matchRange } from './search'
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react'
import {
  CheckCircle2,
  Clock3,
  FilePenLine,
  MessageSquareWarning,
  X,
  ChevronRight,
  Inbox,
} from 'lucide-react'
import type { Decision, Content, Project, Trial, Studio, Review, Status } from './types'
export const uid = () => crypto.randomUUID()
export const now = () => new Date().toISOString()
export const initials = (s: string) =>
  s
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase()
export const fmt = (d: string) =>
  new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
export const stamp = (d: string) =>
  new Date(d).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
export const states = {
  draft: 'Draft',
  review: 'In review',
  changes: 'Changes requested',
  approved: 'Approved',
}
export const statuses = Object.keys(states) as Status[]
export const moods = {
  draft: FilePenLine,
  review: Clock3,
  changes: MessageSquareWarning,
  approved: CheckCircle2,
}
export function Badge({ s }: { s: Status }) {
  const I = moods[s]
  return (
    <span className={'pill ' + s}>
      <I size={13} />
      {states[s]}
    </span>
  )
}
export const cats = [
  'Endpoints',
  'Safety',
  'Analysis populations',
  'Interim analyses',
  'Multiplicity',
  'Sample size',
  'Other',
]
export const elements = [
  'Hypotheses/Endpoints',
  'Multiplicity control',
  'Sample size and power',
  'Interim analyses',
  'Others',
]
export const content = (d: Content): Content => ({
  title: d.title,
  scope: d.scope,
  rule: d.rule,
  exceptions: d.exceptions,
  category: d.category,
  evidence: d.evidence,
  questions: d.questions,
})
export const newDecision = (
  t: Trial,
  p: Project,
  user: string,
  sectionId = '',
  quote = '',
): Decision => ({
  id: uid(),
  trialId: t.id,
  projectId: p.id,
  title: '',
  category: 'Endpoints',
  scope: '',
  rule: '',
  exceptions: '',
  evidence: quote ? [{ sectionId, quote }] : [],
  questions: [],
  history: [],
  revision: 1,
  author: user,
  status: 'draft',
  updated: now(),
})
export const nav = (path: string) => {
  if (location.hash === '#' + path) return
  location.hash = path
}
export const urlD = (id: string, tab = 'rule') => 'decision/' + id + '/' + tab
export const download = (name: string, obj: unknown) =>
  saveText(name, JSON.stringify(obj, null, 2) + '\n', 'application/json')
export const saveText = (name: string, contents: string, type: string) => {
  const a = document.createElement('a'),
    u = URL.createObjectURL(new Blob([contents], { type }))
  a.href = u
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(u), 1500)
}
export const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
export const personal = (s: string) => s.trim().length > 0 && s.length <= 80
export type Dialog =
  | 'project'
  | 'new'
  | 'trial'
  | 'paper-study'
  | 'profile'
  | 'search'
  | 'projects'
  | 'guide'
  | 'confirm'
  | null
export type Shared = {
  papersEnabled?: boolean
  data: Studio
  project: Project
  trials: Trial[]
  ds: Decision[]
  user: string
  dialog: (s: Dialog, trial?: string) => void
  edit: (fn: (data: Studio) => Studio) => void
  toast: (msg: string) => void
  changeProject: (id: string) => void
  setUser: (s: string) => void
  patch: (id: string, values: Partial<Decision>, review?: Review) => void
  create: (d: Decision) => void
}
export const Ctx = createContext<Shared>(null!)
export const useApp = () => useContext(Ctx)
export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        // React bubbles the native dialog cancel through nested task dialogs.
        e.stopPropagation()
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) {
          const b = e.currentTarget.getBoundingClientRect()
          if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)
            close()
        }
      }}
      className={wide ? 'wide' : ''}
    >
      <header className="modalhead">
        <h2>{title}</h2>
        <button aria-label="Close" className="icon" onClick={close}>
          <X />
        </button>
      </header>
      <div className="modalbody">{children}</div>
    </dialog>
  )
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Inbox size={26} />
      <h3>{title}</h3>
      {children}
    </div>
  )
}
export function PageTitle({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children?: ReactNode
}) {
  return (
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="actions">{children}</div>
    </div>
  )
}
export function ActionRow({ title, sub, onClick }: { title: string; sub: string; onClick: () => void }) {
  return (
    <button className="action-row" onClick={onClick}>
      <div>
        <b>{title}</b>
        <small>{sub}</small>
      </div>
      <ChevronRight />
    </button>
  )
}
export function ErrorBox({ error }: { error: string }) {
  return error ? (
    <div role="alert" className="warning">
      {error}
    </div>
  ) : null
}
export function FileBox({
  onText,
  label,
  accept = '.json',
}: {
  onText: (f: File) => void
  label: string
  accept?: string
}) {
  return (
    <label className="filebox">
      {label}
      <input
        type="file"
        accept={accept}
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) onText(f)
          e.target.value = ''
        }}
      />
    </label>
  )
}
export function Marked({ text, needle }: { text: string; needle: string }) {
  const range = matchRange(text, needle)
  if (!range) return <>{text}</>
  const [start, end] = range
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  )
}
