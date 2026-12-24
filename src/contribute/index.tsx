import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Check, Download, FileJson, UploadCloud } from 'lucide-react'
import { download, ErrorBox, FileBox, Modal, useApp } from '../core'
import type { Project, Decision, Trial } from '../types'
import { assemble, hashRelease, matchManual, type Receipt, type Release } from './release'
import './contribute.css'

export type { Receipt } from './release'
type Props = {
  project: Project
  trial: Trial
  approved: Decision
  contributor?: string
  onContributor?: (username: string) => void
  onReceipt: (receipt: Receipt) => void
}
const space = 'https://huggingface.co/spaces/trialdesignbench/tdb-intake'

async function checkPaper(body: string, hash: string) {
  const response = await fetch('/api/contribute/paper-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  })
  const result = await response.json()
  if (!response.ok || result.hash !== hash)
    throw Error(result.detail || 'Reopen the frozen paper to check this release.')
}

function QuestionPreview({ prompt }: { prompt: Release['rows'][number]['after'] }) {
  return (
    <div className="ct-question">
      <small>
        {prompt.design_element_other || prompt.design_element} ·{' '}
        {prompt.question_type === 'extraction_only' ? 'Extraction' : 'Derivation'}
      </small>
      <p>{prompt.question}</p>
      {prompt.rubrics.map((r, n) => (
        <div key={n}>
          <strong>{r.dimension || 'Scoring criteria'}</strong>
          {r.criteria.length === 0 && <span className="ct-flag">No criteria</span>}
          <ul>
            {r.criteria.map((c, i) => (
              <li key={i}>
                {c.scoring} · {c.importance} · {c.criterion}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

export function Contribute({
  project,
  trial,
  approved,
  onReceipt,
  contributor,
  onContributor,
}: Props) {
  const { data } = useApp()
  const [username, name] = useState(contributor ?? approved.author)
  const [config, configure] = useState<{ enabled: boolean; author: string }>({
    enabled: false,
    author: '',
  })
  const [confirm, approve] = useState('')
  const [carried, carry] = useState('')
  const [downloaded, saved] = useState<Receipt>()
  const [busy, loading] = useState(false)
  const [error, bad] = useState('')
  const [modal, show] = useState<'preview' | 'send'>()
  const [digest, hashed] = useState<{ source: Release; value: string }>()
  const [proof, verify] = useState<{ source: Release; error?: string }>()
  const [attempt, retry] = useState(0)
  const mounted = useRef(false)
  const lock = useRef(false)
  const build = useMemo(() => {
    try {
      return { release: assemble(trial, project, approved, data.decisions, data.reviews, username) }
    } catch (e) {
      return { error: (e as Error).message }
    }
  }, [trial, project, approved, data.decisions, data.reviews, username])
  const release = build.release
  const hash = release && digest && digest.source === release ? digest.value : ''
  const checked = !!hash && confirm === hash
  const target = release?.comparison.username || ''
  const paperRequest = release?.paper && hash && target && !release.warnings.length
    ? JSON.stringify({
        projectId: project.id, trialId: trial.id, decisionId: approved.id, revision: approved.revision,
        baselineHash: release.baseline?.hash ?? '', hash, username: target, confirmUpload: false,
      })
    : ''
  useEffect(() => {
    if (!paperRequest || !release) return
    let active = true
    checkPaper(paperRequest, hash).then(
      () => { if (active) verify({ source: release }) },
      (e: Error) => { if (active) verify({ source: release, error: e.message }) },
    )
    return () => { active = false }
  }, [paperRequest, release, hash, attempt])
  const active = useRef(hash)
  active.current = hash
  useEffect(() => {
    mounted.current = true
    const controller = new AbortController()
    fetch('/api/contribute/config', { signal: controller.signal })
      .then(async (r) => {
        if (r.ok) configure(await r.json())
      })
      .catch(() => {
        /* The manual export remains available offline. */
      })
    return () => {
      controller.abort()
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    let open = true
    if (release)
      hashRelease(release.comparison)
        .then((value) => {
          if (open) hashed({ source: release, value })
        })
        .catch(() => {
          if (open) bad('Enable browser crypto on localhost to verify this bundle.')
        })
    return () => {
      open = false
    }
  }, [release])
  if (!release) return <ErrorBox error={build.error || 'Open an approved version first.'} />
  const c = release.comparison
  const verified = !release.warnings.length
  const proofError = proof?.source === release ? proof.error : undefined
  const ready = !release.paper || (!!paperRequest && proof?.source === release && !proofError)
  const who = !!target && target.length <= 80 && !/[\x00-\x1f]/.test(target)
  const inherited = release.rows.filter((r) => !r.approved).length
  const checkedCarry = !inherited || (!!hash && carried === hash)
  const direct = verified && !data.practice && config.enabled && target === config.author
  const canProceed = ready && who && checked && !busy
  const filename =
    (c.trial_id || 'trial').replace(/[^\w.-]/g, '_') +
    (verified ? '' : '-UNVERIFIED') +
    '-questions.json'
  const previous = release.baseline
  const changed = release.rows.filter((row) => row.status === 'Revised').length
  const added = release.rows.filter((row) => row.status === 'Added').length

  async function save() {
    if (!canProceed || lock.current) return
    if (paperRequest) {
      lock.current = true
      loading(true)
      try {
        await checkPaper(paperRequest, hash)
        if (!mounted.current || active.current !== hash) return
      } catch (e) {
        if (mounted.current) verify({ source: release!, error: (e as Error).message })
        return
      } finally {
        lock.current = false
        if (mounted.current) loading(false)
      }
    }
    download(filename, { prompts: c.prompts })
    saved({
      mode: 'downloaded',
      trialId: c.trial_id,
      username: target,
      count: c.prompts.length,
      hash,
      at: new Date().toISOString(),
    })
    bad('')
  }

  async function complete(file?: File) {
    if (!canProceed || !checkedCarry || lock.current || (!file && !direct)) return
    loading(true)
    lock.current = true
    bad('')
    try {
      let receipt: Receipt
      if (file) {
        if (paperRequest) await checkPaper(paperRequest, hash)
        if (file.size > 4 * 1024 * 1024) throw Error('Choose a saved record of 4 MiB or less.')
        receipt = await matchManual(release!, JSON.parse(await file.text()))
      } else {
        const response = await fetch('/api/contribute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectId: project.id,
            trialId: trial.id,
            decisionId: approved.id,
            revision: approved.revision,
            baselineHash: previous?.hash ?? '',
            hash,
            username: target,
            confirmUpload: true,
            keepOriginals: checkedCarry,
          }),
        })
        const result = await response.json()
        if (!response.ok)
          throw Error(result.detail || 'Unable to verify receipt. Retry with the same bundle.')
        if (
          result.mode !== 'uploaded' ||
          result.hash !== hash ||
          !result.commit ||
          !result.submissionId
        )
          throw Error('The server did not verify this submission. Retry with the same bundle.')
        receipt = result
      }
      if (mounted.current) {
        if (active.current !== hash)
          throw Error('The preview changed. Reopen the original bundle to recover its receipt.')
        onReceipt(receipt)
      }
    } catch (e) {
      if (mounted.current)
        bad(
          e instanceof SyntaxError
            ? 'Choose the original saved HF submission JSON.'
            : (e as Error).message,
        )
    } finally {
      lock.current = false
      if (mounted.current) {
        loading(false)
        show(undefined)
      }
    }
  }

  return (
    <div className="contribution stack" data-testid="contribute">
      <section className="panel stack">
        <div className="between">
          <h3>
            {trial.name} · {previous?.count ?? 0} → {c.prompts.length} questions
          </h3>
          <span>
            {added} added · {changed} revised · {c.prompts.length - added - changed} unchanged
          </span>
        </div>
        <p className="hint">
          {previous
            ? 'Base version ' + previous.version + ' by ' + previous.author
            : 'New submission'}{' '}
          · {trial.doi || 'No DOI'}.{' '}
          {release.paper ? 'Only approvals for this frozen paper are included. ' :
            'All eligible approvals on this protocol and base are included. '}
          {release.excluded > 0 &&
            release.excluded + ' local decision(s) outside this approval set are excluded.' +
              (release.paper ? '' : ' Original unreviewed questions are retained.')}
        </p>
        {release.paper && verified && target && (
          proofError ? <div className="warning">
            {proofError}{' '}
            <button className="link" onClick={() => { verify(undefined); retry(attempt + 1) }}>Retry check</button>
          </div> : <p className="hint">{ready ? 'Frozen paper and approvals verified.' : 'Checking saved paper approvals…'}</p>
        )}
        {release.warnings.length > 0 && (
          <div className="warning">
            <strong>{release.paper ? 'Resolve before export' : 'Pending checks · draft handoff only'}</strong>
            {release.warnings.map((w) => (
              <p key={w}>{w}</p>
            ))}
          </div>
        )}
        <div className="ct-list">
          {release.rows.map(({ after, before, status, approved: d, issues }) => (
            <details key={after.id} open={d?.id === approved.id}>
              <summary>
                <b>{after.id}</b> · {status}
                {d ? ' · approved v' + d.revision : ' · original, no Studio approval'}
                {d?.id === approved.id && <strong> · this workflow</strong>}
                {issues.length > 0 && <span className="ct-flag">{issues.join(' · ')}</span>}
                <span className="ct-excerpt">{after.question}</span>
              </summary>
              {issues.length > 0 && before && (
                <a
                  className="link"
                  href={
                    '#workflow?mode=review&trial=' +
                    encodeURIComponent(trial.id) +
                    '&find=' +
                    encodeURIComponent(before.id)
                  }
                >
                  Review {before.id} in a separate workflow
                </a>
              )}
              {status === 'Revised' && before ? (
                <div className="ct-versions">
                  <section>
                    <b>Original</b>
                    <QuestionPreview prompt={before} />
                  </section>
                  <section>
                    <b>Proposed revision</b>
                    <QuestionPreview prompt={after} />
                  </section>
                </div>
              ) : (
                <QuestionPreview prompt={after} />
              )}
            </details>
          ))}
        </div>
        <button type="button" className="link" disabled={!ready} onClick={() => show('preview')}>
          <FileJson size={16} /> Preview questions JSON
        </button>
      </section>
      <section className="panel stack">
        <h3>Confirm the handoff</h3>
        <label>
          Contributor username
          <input
            data-testid="contribute-user"
            maxLength={80}
            disabled={busy}
            value={username}
            onChange={(ev) => {
              name(ev.target.value)
              onContributor?.(ev.target.value)
              approve('')
              carry('')
              bad('')
            }}
          />
        </label>
        <label className="ct-check">
          <input
            type="checkbox"
            data-testid="contribute-confirm"
            checked={checked}
            disabled={busy || !ready || !hash || !who}
            onChange={(ev) => approve(ev.target.checked ? hash : '')}
          />
          <span>
            I checked the full set, contributor name and changes.{' '}
            {verified
              ? 'I can share these questions and rubrics.'
              : 'I understand unresolved rows are included for local review only.'}
          </span>
        </label>
        {verified && !!inherited && (
          <label className="ct-check">
            <input
              type="checkbox"
              data-testid="contribute-originals"
              checked={checkedCarry}
              disabled={busy || !hash || !who}
              onChange={(ev) => carry(ev.target.checked ? hash : '')}
            />
            <span>
              I checked the {inherited} original question(s) against the protocol and will carry
              them forward unchanged. Their Studio review status stays the same.
            </span>
          </label>
        )}
        <p className="hint">
          Includes grading criteria. Keep separate from solving agents. No reference answers, notes,
          protocol files or model logs are exported.
        </p>
        <ErrorBox error={error} />
        <div className="actions">
          <button
            type="button"
            className="btn brandbtn"
            data-testid="contribute-download"
            disabled={!canProceed}
            onClick={save}
          >
            <Download size={16} />
            {verified || release.paper ? 'Download questions JSON' : 'Download unverified JSON'}
          </button>
          {direct && (
            <button
              type="button"
              className="btn"
              data-testid="contribute-upload"
              disabled={!canProceed || !checkedCarry}
              onClick={() => show('send')}
            >
              <UploadCloud size={16} /> Submit to HF…
            </button>
          )}
        </div>
        {data.practice ? (
          <p className="hint">Practice workspace. Keep this export local.</p>
        ) : !config.enabled ? (
          <p className="hint">
            Direct upload is not configured. Use the manual route below for a verified bundle.
          </p>
        ) : (
          target !== config.author && (
            <p className="hint">
              Direct upload is limited to the configured contributor, {config.author}.
            </p>
          )
        )}
        {downloaded && downloaded.hash === hash && (
          <div className="ct-local stack">
            <p>
              <Check size={16} /> Download requested. Nothing was submitted to HF.
            </p>
            <button
              type="button"
              data-testid="contribute-finish"
              disabled={!canProceed}
              className="btn"
              onClick={() => onReceipt(downloaded)}
            >
              Finish with local export
            </button>
          </div>
        )}
        {!data.practice && (
          <details>
            <summary>Manual HF submission and matching receipt</summary>
            <p className="hint">
              Once all checks pass, open{' '}
              <a className="link" href={space} target="_blank" rel="noreferrer">
                HF Intake <ArrowUpRight size={14} />
              </a>
              . Set the same DOI and username. Import replaces the questions in the form. Verify the
              complete set, then choose Submit.
            </p>
            <p className="hint">
              Attach the saved submission record to match its contributor, trial and all questions.
              It remains a user-provided record. Studio does not verify its remote existence.
            </p>
            {canProceed && verified && checkedCarry ? (
              <FileBox label="Match saved submission JSON" onText={(file) => void complete(file)} />
            ) : (
              <p className="hint">Resolve warnings and confirm the handoff first.</p>
            )}
          </details>
        )}
      </section>
      {ready && modal === 'preview' && (
        <Modal
          title="Questions JSON · includes grading criteria"
          close={() => show(undefined)}
          wide
        >
          <pre className="ct-preview">{JSON.stringify({ prompts: c.prompts }, null, 2)}</pre>
        </Modal>
      )}
      {ready && modal === 'send' && (
        <Modal
          title="Create a new HF submission?"
          close={() => {
            if (!busy) show(undefined)
          }}
        >
          <div className="stack contribution">
            <p>
              Send {c.prompts.length} questions and their rubrics to{' '}
              <b>trialdesignbench/intake_form_data</b> under <b>{target}</b> for <b>{c.trial_id}</b>
              ? This creates a submission version only. No approval or promotion is sent.
            </p>
            <pre>{JSON.stringify(c, null, 2)}</pre>
            <div className="actions">
              <button type="button" className="btn" disabled={busy} onClick={() => show(undefined)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn brandbtn"
                disabled={!canProceed || !direct || !checkedCarry}
                onClick={() => void complete()}
              >
                {busy ? 'Verifying receipt…' : 'Confirm new submission'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
