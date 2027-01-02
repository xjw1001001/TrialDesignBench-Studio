import { useEffect, useState } from 'react'
import { Download, Play } from 'lucide-react'
import { Modal, download, stamp } from '../core'
import type { HarborContract, HarborReplay, HarborScore } from '../harbor'
import { harborPoints, harborPolicy, harborVersion, sameContract } from '../harborFeedbackData'
import { scoringVersion } from '../scoringVersion'
import { RFeedback } from './RFeedback'

type Props = {
  versionId: string
  itemId: string
  kind: 'extraction_only' | 'derivation_required'
  onRefresh?: () => Promise<unknown>
  pendingSolver?: boolean
  solverError?: string
  readOnly?: boolean
  solver?: { runId: string; value: unknown }
  launch: () => void
  close: () => void
}
type Replay = HarborContract & {
  id: string
  versionId: string
  itemId: string
  runId: string
  created: string
  status: 'running' | 'failed' | 'replayed' | 'scored'
  message?: string
  replay?: Pick<HarborReplay, 'status' | 'reason' | 'reward' | 'stdout'>
  packet?: { requestHash: string }
  score?: HarborScore
}

async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Studio-Client': 'local', 'Content-Type': 'application/json' },
    mode: 'same-origin',
    redirect: 'error',
    body: body ? JSON.stringify(body) : undefined,
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result)
    throw Error(typeof result?.detail === 'string' ? result.detail : 'Check the local Harbor service.')
  return result
}
const message = (e: unknown) => (e instanceof Error ? e.message : 'Check the selected replay.')

export function Execution(props: Props) {
  return (
    <Modal title="Verify R in Harbor" close={props.close} wide>
      <ReplayPanel key={[props.versionId, props.itemId, props.solver?.runId].join('/')} {...props} />
    </Modal>
  )
}

function ReplayPanel({
  versionId,
  itemId,
  kind,
  solver,
  launch,
  onRefresh,
  pendingSolver,
  solverError,
  readOnly,
}: Props) {
  const url = '/api/papers/' + encodeURIComponent(versionId) + '/execution'
  const [history, setHistory] = useState<Replay[]>()
  const [row, setRow] = useState<Replay>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(0)
  const [reply, setReply] = useState<{ requestHash: string; results: unknown[] }>()
  const solverId = solver?.runId
  const pending = solverId && history && !history.some((r) => r.runId === solverId)
  const current = solver && (!row || row.runId === solverId)
  const canStart = !pendingSolver && !readOnly && history && current && (!row || row.status === 'failed')
  const otherVersion = row && harborVersion(row) !== scoringVersion()
  const packet = !otherVersion ? row?.packet : undefined

  useEffect(() => {
    let active = true
    request<Replay[]>(url).then((rows) => {
      if (!active) return
      const candidates = rows.filter((r) => r.itemId === itemId && r.versionId === versionId)
      setHistory(candidates)
      setRow(solverId ? candidates.find((r) => r.runId === solverId) : candidates[0])
    }).catch((e) => { if (active) setError(message(e)) })
    return () => { active = false }
  }, [url, itemId, versionId, solverId, retry])

  useEffect(() => {
    if (!row || otherVersion || (row.status !== 'running' && !(row.status === 'replayed' && !row.packet))) return
    let active = true
    const timer = setTimeout(async () => {
      try {
        const next = await request<Replay>(url + '/' + row.id)
        if (next.id !== row.id || !sameContract(next, row)) throw Error('The saved replay changed.')
        if (active) {
          setRow(next)
          setHistory((rows) => rows?.map((r) => r.id === next.id ? next : r))
        }
      } catch (e) {
        if (active) setError(message(e))
      }
    }, row.status === 'running' ? 1500 : 0)
    return () => { active = false; clearTimeout(timer) }
  }, [url, row, otherVersion])

  async function save(path: string, body: object) {
    setError('')
    setBusy(true)
    try {
      const result = await request<Replay>(path, { ...body, confirm: true })
      if (harborVersion(result) !== scoringVersion() ||
          (path !== url && row && (result.id !== row.id || !sameContract(row, result))))
        throw Error('The replay or scoring contract changed. Reload history.')
      setRow(result)
      setHistory((rows) => [result, ...(rows || []).filter((r) => r.id !== result.id)])
      setReply(undefined)
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  async function readReply(file?: File) {
    setError('')
    setReply(undefined)
    if (!file || !packet) return
    setBusy(true)
    try {
      if (file.size > 8 * 1024 ** 2) throw Error('Judgment exceeds 8 MiB.')
      const value = JSON.parse((await file.text()).replace(/^\uFEFF/, ''))
      if (value?.requestHash !== packet.requestHash || !Array.isArray(value.results))
        throw Error('Choose the independent reply to this packet.')
      setReply(value)
    } catch (e) {
      setError(e instanceof SyntaxError ? 'The judgment must be JSON.' : message(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack" data-testid="paper-execution">
      <p>
        This optional check uses a separate, protocol-only solver. Harbor runs its script twice in
        a disconnected container. The text trial and the paper score stay unchanged.
      </p>
      {!history && !error && <p role="status">Loading execution history…</p>}
      {pendingSolver && <p role="status">Preparing the structured answer… You can close this window.</p>}
      {solverError && !pendingSolver && <p role="alert" className="warning">{solverError}</p>}
      {readOnly && history && !row && <p className="hint">No replay for this answer before the set was frozen.</p>}
      {history && history.length > (pending ? 0 : 1) && (
        <label>
          Execution history
          <select value={row?.id || ''} disabled={busy} onChange={(e) => {
            setReply(undefined)
            setError('')
            setRow(history.find((r) => r.id === e.target.value))
          }}>
            {pending && <option value="">Latest solver response</option>}
            {history.map((r) => <option key={r.id} value={r.id}>{stamp(r.created)} · {r.status} · {r.id.slice(0, 8)}</option>)}
          </select>
        </label>
      )}
      {current && (
        <details open={!!canStart}>
          <summary>Frozen solver response and script</summary>
          <pre>{JSON.stringify(solver.value, null, 2)}</pre>
        </details>
      )}
      {canStart && (
        <div className="actions">
          <button className="btn brandbtn" disabled={busy}
            onClick={() => save(url, { itemId, runId: solver.runId })}>
            <Play /> Confirm isolated replay
          </button>
          <span className="hint">Requires the local Harbor runtime and Docker.</span>
        </div>
      )}
      {history && !solver && !pendingSolver && !readOnly && (
        <div className="actions">
          <button className="btn brandbtn" disabled={busy} onClick={launch}>Preview structured solver</button>
        </div>
      )}
      {otherVersion && <p className="hint">This replay is preserved. Reopen it with the original scoring version to continue.</p>}
      {!otherVersion && row?.status === 'running' && <p role="status">Running in Harbor. You can close this window.</p>}
      {row?.message && <p className="warning">{row.message}</p>}
      {row?.replay && (
        <div>
          <strong>R execution · {row.replay.status} · {row.replay.reward} / 1</strong>
          {row.replay.reason && <p className="warning">{row.replay.reason}</p>}
          {row.replay.stdout && <details><summary>Verifier output</summary><pre>{row.replay.stdout}</pre></details>}
        </div>
      )}
      {row?.replay?.status === 'passed' && kind === 'derivation_required' && (
        <RFeedback key={row.id} url={url + '/' + row.id + '/feedback'} onRefresh={onRefresh} readOnly={readOnly || otherVersion} />
      )}
      {row && packet && !readOnly && (
        <details>
          <summary>External judgment · original answer</summary>
          <div className="stack">
            <p className="warning">This packet contains private criteria. Give it only to an approved independent judge in a fresh session.</p>
            <div className="actions">
              <button className="btn" onClick={() => download('private-judge-' + row.id + '.json', packet)}>
                <Download /> Download private packet
              </button>
            </div>
            <label>Import judgment JSON
              <input key={row.id} disabled={busy} type="file" accept=".json" onChange={(e) => readReply(e.target.files?.[0])} />
            </label>
            {reply && (
              <>
                <details><summary>Review {reply.results.length} verdicts</summary><pre>{JSON.stringify(reply, null, 2)}</pre></details>
                <div className="actions">
                  <button disabled={busy} className="btn brandbtn" onClick={() => save(url + '/' + row.id + '/grade', { reply })}>
                    Confirm and score
                  </button>
                </div>
              </>
            )}
          </div>
        </details>
      )}
      {row?.score && (row.status === 'scored' && harborPolicy(row, row.score) ? (
        <details>
          <summary>Original external score · {harborPoints(row.score)} · TDB v{row.score.version}</summary>
          {row.score.criteria.map((c) => (
            <p key={c.id}><b>{c.scoring ?? 'Add'} · {c.verdict} · {c.text}</b><br />{c.rationale}</p>
          ))}
        </details>
      ) : <p className="warning">The original score is preserved but its scoring details could not be verified.</p>)}
      {error && <div className="actions" role="alert">
        <span className="warning">{error}</span>
        <button className="btn" onClick={() => { setError(''); setReply(undefined); setRetry((n) => n + 1) }}>Reload history</button>
      </div>}
    </div>
  )
}
