import { useEffect, useState } from 'react'
import { ArrowRight, ChevronRight, ClipboardCheck, FilePlus2, FileText, History, Plus } from 'lucide-react'
import { ErrorBox, nav, stamp, useApp } from '../core'
import { PinSource } from '../guided/ProtocolPicker'
import type { Trial } from '../types'
import { api, base, errText, openPaper } from './api'
import { latestEdition, latestPaperUrl, paperUrl, studiesPath } from './navigation'
import type { Version } from './types'
import { scoringVersion } from '../scoringVersion'
import './studyHome.css'

export function SourceInput({
  query,
  done,
  trial,
  onLoading,
}: {
  query: string
  done: (key: string) => void
  trial: Trial
  onLoading?: (loading: boolean) => void
}) {
  const [info, set] = useState('')
  const [loading, setLoading] = useState(false)
  const bundled = trial.sourceDocuments?.find(
    (d) => d.name.toLowerCase() === 'sap' && /^[0-9a-f]{64}$/.test(d.sha256),
  )
  async function attach(file?: File) {
    setLoading(true)
    onLoading?.(true)
    set('Checking source…')
    try {
      if (!file && bundled) {
        const res = await fetch('/tdb-docs/' + bundled.sha256 + '.pdf', {
          mode: 'same-origin',
          redirect: 'error',
        })
        if (!res.ok || !res.headers.get('Content-Type')?.includes('application/pdf'))
          throw Error('No bundled SAP found. Attach the matching PDF.')
        file = new File([await res.blob()], 'SAP.pdf', { type: 'application/pdf' })
      }
      if (!file) return
      const data = await api<{ id: string; pages: number; figurePages: number[] }>(
        base + '/sap?' + query,
        file,
      )
      done(data.id)
      set(
        data.pages +
          ' pages · text only' +
          (data.figurePages.length ? ' · Inspect the original figures before relying on them.' : ''),
      )
    } catch (e) {
      set(errText(e))
    } finally {
      setLoading(false)
      onLoading?.(false)
    }
  }
  return (
    <div>
      <label>
        Optional SAP · PDF
        <input
          type="file"
          accept="application/pdf"
          disabled={loading}
          onChange={(e) => {
            if (e.target.files?.[0]) void attach(e.target.files[0])
          }}
        />
      </label>
      {bundled && (
        <button className="link" disabled={loading} onClick={() => attach()}>
          Attach bundled SAP · {bundled.pages} pages
        </button>
      )}
      <small>{info || 'The author can read this file. Answering models need separate access.'}</small>
    </div>
  )
}

const questions = (n: number) => n + (n === 1 ? ' question' : ' questions')

export function StudyHome({ trialId }: { trialId: string }) {
  const { trials, ds, project, dialog } = useApp()
  const params = new URLSearchParams(location.hash.split('?')[1])
  const resume = params.get('latest') === '1'
  const trial = trialId
    ? trials.find((t) => t.id === trialId)
    : trials.find((t) => ds.some((d) => d.trialId === t.id)) || trials[0]
  if ((resume || params.get('trial')) && (!trialId || !trial)) {
    return (
      <div className="stack">
        <ErrorBox error="This study is unavailable in the current project." />
        <a className="link" href={'#' + studiesPath}>
          Back to studies
        </a>
      </div>
    )
  }
  const add = (
    <button className="btn" onClick={() => dialog('paper-study')}>
      <Plus size={15} /> Add study
    </button>
  )
  return (
    <div className="pw pw-start pw-home">
      {!resume && (
        <div className="pw-top">
          <h1>{trial?.name || 'Studies'}</h1>
          <div className="pw-line">
            {trials.length > 1 && (
              <select aria-label="Switch study" value="" onChange={(e) => openPaper(e.target.value)}>
                <option value="" disabled>
                  Switch study
                </option>
                {trials.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
            {add}
          </div>
        </div>
      )}
      {trial && (
        <StudyStart key={JSON.stringify([project.id, trial.id, resume])} trial={trial} resume={resume} />
      )}
      {!resume && (
        <a className="link" href="#trials">
          Study library <ChevronRight size={14} />
        </a>
      )}
    </div>
  )
}

function StudyStart({ trial, resume }: { trial: Trial; resume: boolean }) {
  const { project, ds, user } = useApp()
  const query = new URLSearchParams({ project: project.id, trial: trial.id }).toString()
  const [versions, setVersions] = useState<Version[]>()
  const [error, setError] = useState('')
  const [sap, attach] = useState('')
  const [share, allow] = useState(false)
  const [attaching, setAttaching] = useState(false)
  const [busy, wait] = useState(false)
  const [baseline, select] = useState<string>()
  const local = ds.filter((d) => d.trialId === trial.id && d.questions.length)
  const hashes = Array.from(new Set(local.map((d) => d.intake?.hash || '')))
  const hash = baseline ?? hashes[0] ?? ''
  const selected = local.filter((d) => (d.intake?.hash || '') === hash)
  const entries = selected.flatMap((d) => d.questions.map((q) => [d.id, q.id]))
  const mixed = selected.some(d => d.questions.some(q => q.criteria.some(c => c.scoring === 'Deduct')))
  const blocked = mixed && scoringVersion() !== '2'

  useEffect(() => {
    let active = true
    api<Version[]>(base + '?' + query)
      .then((list) => {
        if (!active) return
        if (resume) {
          // Resolve on every visit so a new edition supersedes a bookmarked study link.
          location.replace('#' + paperUrl(trial.id, latestEdition(list)?.id))
        } else setVersions(list)
      })
      .catch((e) => {
        if (active) setError(errText(e))
      })
    return () => {
      active = false
    }
  }, [query, resume, trial.id])

  if (resume)
    return error ? (
      <div className="stack">
        <ErrorBox error={error} />
        <a className="link" href={'#' + studiesPath}>
          Back to studies
        </a>
      </div>
    ) : (
      <p role="status">Opening the latest question set…</p>
    )

  const protocol = trial.workflowProtocol
  const latest = latestEdition(versions ?? [])
  const saved = latest?.count ? latest : undefined
  // The API returns newest first. Each set has its own full history in the workspace.
  const otherSets = versions?.filter(
    (v, i) => v.paper !== saved?.paper && versions.findIndex((p) => p.paper === v.paper) === i,
  )
  const disabled = busy || attaching || !versions
  const canImport = !disabled && !!protocol && !!entries.length && !blocked
  const importNote = mixed && (
    <p className={blocked ? 'warning' : 'hint'}>
      {blocked ? 'This submission includes deductions. Import the complete rubric in scoring v2.'
        : 'Scoring v2 will preserve every Add and Deduct criterion in this new set.'}
    </p>
  )
  async function create(importExisting: boolean) {
    const from = location.hash
    wait(true)
    setError('')
    try {
      const r = await api<{ id: string }>(base, {
        project: project.id,
        trial: trial.id,
        owner: user,
        protocolHash: protocol?.hash,
        baseline: importExisting ? hash : '',
        selected: importExisting ? entries : [],
        sap,
        shareSap: !!sap && share,
      })
      if (location.hash !== from) return
      if (importExisting) openPaper(trial.id, r.id)
      else nav(paperUrl(trial.id, r.id) + '&draft=1')
    } catch (e) {
      setError(errText(e))
    } finally {
      wait(false)
    }
  }
  const submission = hashes.length > 1 && (
    <label>
      Existing submission
      <select value={hash} disabled={busy} onChange={(e) => select(e.target.value)}>
        {hashes.map((h) => (
          <option key={h} value={h}>
            {h ? 'Submission ' + h.slice(0, 12) : 'Local questions'} ·{' '}
            {questions(
              local.filter((d) => (d.intake?.hash || '') === h).reduce((n, d) => n + d.questions.length, 0),
            )}
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <>
      <div className="pw-study">
        {trial.title && trial.title !== trial.name && <p>{trial.title}</p>}
        <div className="pw-line">
          {protocol && (
            <span className="pw-pill">
              <FileText size={14} /> Protocol · {protocol.sections.length} pages
            </span>
          )}
          <a className="link" href={'#trial/' + encodeURIComponent(trial.id)}>
            Study details
          </a>
        </div>
        {protocol ? (
          <details>
            <summary>Source settings {sap ? '· SAP attached' : ''}</summary>
            <fieldset className="stack" disabled={busy}>
              <small>
                These settings apply to new drafts and imports. Saved sets keep their original sources.
              </small>
              <SourceInput
                query={query}
                trial={trial}
                onLoading={setAttaching}
                done={(key) => {
                  attach(key)
                  allow(false)
                }}
              />
              {sap && (
                <label className="pw-check">
                  <input type="checkbox" checked={share} onChange={(e) => allow(e.target.checked)} />
                  Allow the answering model to see this SAP by default
                </label>
              )}
            </fieldset>
          </details>
        ) : (
          <PinSource trial={trial} />
        )}
      </div>
      {versions && !saved && submission}
      {versions && !saved && importNote}
      <div className={saved ? 'pw-choices pw-has-saved' : 'pw-choices'}>
        <button disabled={disabled || !protocol} data-testid="paper-new" onClick={() => create(false)}>
          <FilePlus2 />
          <span>
            <b>Create from study</b>
            <small>Draft a new question set from the protocol.</small>
          </span>
          <ArrowRight size={17} />
        </button>
        <button
          disabled={saved ? disabled : !canImport}
          data-testid={!versions ? undefined : saved ? 'paper-resume' : 'paper-import'}
          onClick={() => (saved ? nav(latestPaperUrl(trial.id)) : create(true))}
        >
          <ClipboardCheck />
          <span>
            <b>Review existing questions</b>
            <small>
              {!versions
                ? error
                  ? 'Question sets unavailable'
                  : 'Loading question sets…'
                : saved
                  ? questions(saved.count) + ' · V' + saved.number
                  : entries.length
                    ? 'Import ' + questions(entries.length) + ' for review.'
                    : 'No questions yet.'}
            </small>
          </span>
          <ArrowRight size={17} />
        </button>
      </div>
      <ErrorBox error={error} />
      {!!otherSets?.length && (
        <details>
          <summary>Other question sets ({otherSets.length})</summary>
          <div className="pw-panel">
            {otherSets.map((v) => (
              <button className="pw-row" key={v.id} onClick={() => openPaper(trial.id, v.id)}>
                <History size={16} />
                <span>
                  <b>
                    {v.count ? questions(v.count) : 'Empty draft'} · V{v.number}
                  </b>
                  {v.count > 0 && <small>{v.note}</small>}
                </span>
                <small>{stamp(v.created)}</small>
                <ChevronRight size={15} />
              </button>
            ))}
          </div>
        </details>
      )}
      {saved && local.length > 0 && (
        <details>
          <summary>Import original questions</summary>
          <div className="stack">
            <small>
              Start a separate set from the original submission. Your saved revisions stay in their current
              set.
            </small>
            {submission}
            {importNote}
            <button
              className="btn"
              disabled={!canImport}
              data-testid="paper-import"
              onClick={() => create(true)}
            >
              Import {questions(entries.length)}
            </button>
          </div>
        </details>
      )}
    </>
  )
}
