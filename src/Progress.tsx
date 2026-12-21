import { useState } from 'react'
import { FileUp, Library, ExternalLink } from 'lucide-react'
import { ErrorBox, Modal, stamp, useApp, urlD } from './core'
import { mergeProgress, publicProjectId, reviewRecords } from './progressMerge'
import type { ProgressReview } from './intakeProgress'
import type { Decision, Studio, Trial } from './types'
import './progress.css'

type Plan = Awaited<ReturnType<typeof mergeProgress>> & { base: Studio; projectId: string }

function count(n: number, label: string) {
  return n + ' ' + label + (n === 1 ? '' : 's')
}

export function ImportProgress() {
  const { data, project, edit, toast } = useApp()
  const [open, toggle] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [plan, set] = useState<Plan>()
  async function preview(files: File[]) {
    set(undefined)
    fail('')
    if (!files.length) return
    wait(true)
    try {
      if (files.reduce((n, f) => n + f.size, 0) > 12 * 1024 * 1024)
        throw Error('Select up to 12 MB of JSON per import.')
      const records = await Promise.all(
        files.map(async (f) => JSON.parse((await f.text()).replace(/^\uFEFF/, ''))),
      )
      const result = await mergeProgress(data, project.id, records)
      if (result.next === data)
        throw Error('These versions and reviews are already in this project.')
      set({ ...result, base: data, projectId: project.id })
    } catch (e) {
      fail(e instanceof SyntaxError ? 'One of the files is not valid JSON.' : (e as Error).message)
    } finally {
      wait(false)
    }
  }
  const close = () => {
    if (!busy) {
      toggle(false)
      set(undefined)
      fail('')
    }
  }
  return (
    <>
      <button className="btn" onClick={() => toggle(true)}>
        <FileUp /> Import progress
      </button>
      {open && (
        <Modal title="Import progress" close={close}>
          <div className="stack">
            <p>
              Add versioned intake submissions and review JSON files to <b>{project.name}</b>. Files
              stay in this local workspace. A workspace backup includes private notes.
            </p>
            <p className="hint">
              Add the matching trial source first. Include the exact submission for each review
              unless that version is already here. You can select multiple files together.
            </p>
            <label>
              Submission and review files
              <input
                type="file"
                accept=".json,application/json"
                multiple
                disabled={busy}
                onChange={(e) => preview(Array.from(e.target.files ?? []))}
              />
            </label>
            <ErrorBox error={error} />
            {busy && <p role="status">Checking versions and trial matches…</p>}
            {plan && (
              <div className="progress-preview">
                <b>Import preview</b>
                <p>
                  {count(plan.added, 'new submission')} · {count(plan.drafts.length, 'question draft')} ·{' '}
                  {count(plan.reviews, 'new review record')}
                </p>
                {Array.from(new Set(plan.drafts.map((d) => d.trialId))).map((id) => (
                  <p key={id}>
                    {data.trials.find((t) => t.id === id)?.name} ·{' '}
                    {count(plan.drafts.filter((d) => d.trialId === id).length, 'draft')}
                  </p>
                ))}
                <p>
                  Each new prompt starts as a separate decision draft. Earlier versions and local
                  edits stay intact. Imported reviews are records of past feedback. They do not
                  grant local approval.
                </p>
                {plan.submissions.some((s) => reviewRecords(s).some((r) => r.stale)) && (
                  <p className="warning">
                    Some reviews refer to different question content. They are marked as outdated.
                  </p>
                )}
              </div>
            )}
            <div className="modalfoot">
              <button className="btn" disabled={busy} onClick={close}>
                Cancel
              </button>
              <button
                className="btn brandbtn"
                disabled={!plan || busy}
                onClick={() => {
                  if (!plan) return
                  if (plan.base !== data || plan.projectId !== project.id) {
                    set(undefined)
                    fail('This workspace changed. Select the files again to refresh the preview.')
                    return
                  }
                  edit(() => plan.next)
                  close()
                  toast('Imported progress added to this project.')
                }}
              >
                Confirm import
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

function ReviewNotes({ items }: { items: ProgressReview[] }) {
  return (
    <>
      {items.map((r, i) => (
        <div className="external-note" key={i}>
          <b>
            {r.stale ? 'Outdated · ' : ''}
            {r.status.replaceAll('_', ' ')}
          </b>{' '}
          · {r.reviewer || 'Reviewer'} · {stamp(r.at)}
          {r.note && <p>{r.note}</p>}
        </div>
      ))}
    </>
  )
}

export function SubmissionDetails({ decision }: { decision?: Decision }) {
  const { project, ds, trials } = useApp()
  const rows = project.submissions?.filter((s) => !decision || s.hash === decision.intake?.hash)
  if (!rows?.length) return null
  return (
    <details className="panel imported-progress">
      <summary>
        {decision
          ? 'Original submission · ' + decision.intake?.promptId
          : 'Imported submissions · ' + rows.length}
        {' · '}
        {count(rows.flatMap(reviewRecords).length, 'external review')}
      </summary>
      <p className="hint">
        These are original intake records. Local edits and approvals are tracked separately. Confirm
        the rule and link a source passage before submitting each draft.
      </p>
      {rows
        .slice()
        .reverse()
        .map((s) => {
          const owner = ds.find((d) => d.intake?.hash === s.hash)
          return (
            <div className="submission-version" key={s.hash}>
              <b>{trials.find((t) => t.id === owner?.trialId)?.name || s.trialId}</b> · {s.author} ·{' '}
              {stamp(s.submittedAt)}
              <small>
                {s.id} · SHA-256 {s.hash.slice(0, 12)}
              </small>
              <ReviewNotes items={s.reviews} />
              {s.questions
                .filter((q) => !decision || q.id === decision.intake?.promptId)
                .map((entry) => {
                  const d = ds.find(
                    (d) => d.intake?.hash === s.hash && d.intake.promptId === entry.id,
                  )
                  return (
                    <div className="submission-question" key={entry.id}>
                      {d && !decision ? (
                        <a className="link" href={'#' + urlD(d.id, 'questions')}>
                          {entry.id} · {entry.question.element}
                        </a>
                      ) : (
                        <b>
                          {entry.id} · {entry.question.element}
                        </b>
                      )}
                      {decision && <p>{entry.question.prompt}</p>}
                      <ReviewNotes items={entry.reviews} />
                    </div>
                  )
                })}
            </div>
          )
        })}
    </details>
  )
}

export function PublicSummary() {
  const { project, data, changeProject } = useApp()
  const catalog = project.publicCatalog
  if (!catalog)
    return data.projects.some((p) => p.id === publicProjectId && p.publicCatalog) ? (
      <button className="link open-public" onClick={() => changeProject(publicProjectId)}>
        <Library size={16} /> Open TrialDesignBench public collection
      </button>
    ) : null
  return (
    <div className="public-summary">
      <a className="link" href="#trials">
        <Library size={16} /> Browse {catalog.count.toLocaleString('en-US')} source papers
      </a>
      <a
        className="link"
        href={
          'https://github.com/BBSW-org/TrialDesignBench/tree/' + catalog.upstream + '/data/json'
        }
        target="_blank"
        rel="noreferrer"
      >
        Public submissions <ExternalLink size={14} />
      </a>
    </div>
  )
}

export function SourceLinks({ trial }: { trial: Trial }) {
  if (!trial.sourceDocuments?.length) return null
  return (
    <div className="source-docs">
      {trial.sourceDocuments.map(
        (doc) =>
          /^[a-f0-9]{64}$/.test(doc.sha256) && (
            <a
              className="link"
              key={doc.sha256}
              href={'/tdb-docs/' + doc.sha256 + '.pdf'}
              target="_blank"
              rel="noreferrer"
            >
              {doc.name} · {doc.pages} pp. <ExternalLink size={13} />
            </a>
          ),
      )}
    </div>
  )
}
