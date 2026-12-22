import { useEffect, useRef, useState } from 'react'
import { ScanText, ZoomIn, ZoomOut } from 'lucide-react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { request, type Receipt } from '../ai'
import { ErrorBox, Modal } from '../core'
import type { FigureDraft, FigureDrafts, Protocol } from './protocol'
import './figureReview.css'

type Props = {
  file: File
  doc: Protocol
  candidates: number[]
  drafts: FigureDrafts
  update: (drafts: FigureDrafts) => void
  disabled: boolean
  onBusy: (busy: boolean) => void
}
type Connection = {
  ready: boolean
  host: string
  models: { author: string }
  kind: string
  keySource: string
  busy: boolean
  count: number
  ceiling: number
  plan?: { active: string; email?: string; granted: boolean }
}
type Preview = {
  operation: string
  model: string
  status: Connection
  requestHash: string
  ticket: string
  system: string
  content: { page: number; image: string }
}
type Result = {
  value: { transcript: string; uncertainties: string }
  receipt: Receipt
}

function jpeg(canvas: HTMLCanvasElement) {
  const prefix = 'data:image/jpeg;base64,'
  for (const quality of [0.92, 0.8, 0.66, 0.54, 0.4]) {
    const url = canvas.toDataURL('image/jpeg', quality)
    const padding = url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0
    if (url.startsWith(prefix) && ((url.length - prefix.length) * 3) / 4 - padding <= 2 * 1024 ** 2)
      return url
  }
  throw Error('This page exceeds the image size limit.')
}

// Keep just the active image in memory, separate from the PDF attachment and workspace.
function usePageImage(file: File, count: number, page: number | undefined) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>()
  const [result, setResult] = useState<{ page: number; image?: string }>()
  const [failed, fail] = useState(false)
  const open = page !== undefined
  useEffect(() => {
    if (!open) return
    let live = true
    let task: PDFDocumentLoadingTask | undefined
    async function load() {
      const [{ getDocument, GlobalWorkerOptions }, data] = await Promise.all([
        import('pdfjs-dist'),
        file.arrayBuffer(),
      ])
      if (!live) return
      GlobalWorkerOptions.workerSrc = workerUrl
      task = getDocument({ data, useWorkerFetch: false, useWasm: false })
      const doc = await task.promise
      if (doc.numPages !== count) throw Error('Page count changed.')
      if (live) setPdf(doc)
    }
    load().catch(() => {
      if (live) fail(true)
    })
    return () => {
      live = false
      void task?.destroy().catch(() => {})
    }
  }, [file, count, open])

  useEffect(() => {
    if (!pdf || !page) return
    const selected = page
    let live = true
    let task: RenderTask | undefined
    async function draw() {
      const source = await pdf!.getPage(selected)
      if (!live) return
      const base = source.getViewport({ scale: 1 })
      const viewport = source.getViewport({ scale: 2200 / Math.max(base.width, base.height) })
      const canvas = document.createElement('canvas')
      canvas.width = Math.min(2200, Math.round(viewport.width))
      canvas.height = Math.min(2200, Math.round(viewport.height))
      if (!canvas.width || !canvas.height) throw Error('Invalid page size.')
      try {
        task = source.render({ canvas, viewport, background: '#ffffff' })
        await task.promise
        if (live) setResult({ page: selected, image: jpeg(canvas) })
      } finally {
        source.cleanup()
        canvas.width = canvas.height = 0
      }
    }
    setResult(undefined)
    draw().catch(() => {
      if (live) setResult({ page: selected })
    })
    return () => {
      live = false
      task?.cancel()
    }
  }, [pdf, page])
  const current = result?.page === page ? result : undefined
  return { image: current?.image, failed: failed || !!(current && !current.image) }
}

function PageImage({ image, page }: { image: string; page: number }) {
  const [zoom, setZoom] = useState(100)
  return (
    <div className="fr-image">
      <div className="actions">
        <button
          className="btn small"
          type="button"
          aria-label="Zoom out"
          disabled={zoom <= 100}
          onClick={() => setZoom(zoom - 50)}
        >
          <ZoomOut />
        </button>
        <span>
          Page {page} · {zoom}%
        </span>
        <button
          className="btn small"
          type="button"
          aria-label="Zoom in"
          disabled={zoom >= 500}
          onClick={() => setZoom(zoom + 50)}
        >
          <ZoomIn />
        </button>
        <button type="button" className="link" onClick={() => setZoom(100)}>
          Fit width
        </button>
      </div>
      <div className="fr-scroll" tabIndex={0} aria-label="Zoomable page image">
        <img
          alt={'Physical protocol page ' + page}
          src={image}
          style={{ width: zoom + '%', maxWidth: 'none' }}
        />
      </div>
    </div>
  )
}

function verifyConnection(s: Connection, preview: Preview) {
  const initial = preview.status
  if (
    !s.ready ||
    !preview.model ||
    s.models.author !== preview.model ||
    s.host !== initial.host ||
    s.kind !== initial.kind ||
    s.keySource !== initial.keySource ||
    (s.kind === 'chatgpt' &&
      (!s.plan?.granted ||
        !s.plan.active ||
        s.plan.active !== initial.plan?.active ||
        s.plan.email !== initial.plan?.email))
  )
    throw Error('Check the author model and account in AI settings, then preview again.')
  if (s.busy || s.count >= s.ceiling)
    throw Error('Check the active request and session call limit in AI settings.')
}

function Transcribe({
  image,
  page,
  draft,
  change,
  disabled,
  onBusy,
}: Pick<Props, 'disabled' | 'onBusy'> & {
  image: string
  page: number
  draft: FigureDraft
  change: (draft: FigureDraft) => void
}) {
  const [preview, show] = useState<Preview>()
  const [error, fail] = useState('')
  const [loading, setLoading] = useState(false)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  async function send(approved?: Preview) {
    if (disabled || loading) return
    onBusy(true)
    setLoading(true)
    fail('')
    const body = { operation: 'figure', payload: { page, image } }
    try {
      if (!approved) {
        const p = await request<Preview>('preview', body)
        if (
          !p.ticket ||
          !p.system ||
          !p.requestHash ||
          p.operation !== body.operation ||
          p.content.page !== page ||
          p.content.image !== image
        )
          throw Error('The preview differs from the selected page. No image was sent to the model.')
        verifyConnection(p.status, p)
        if (live.current) show(p)
        return
      }
      verifyConnection(await request<Connection>('status'), approved)
      if (!live.current) return
      const { value, receipt } = await request<Result>('run', {
        ...body,
        ticket: approved.ticket,
        confirm: true,
      })
      if (
        receipt.operation !== body.operation ||
        receipt.status !== 'completed' ||
        receipt.requestHash !== approved.requestHash ||
        receipt.requestedModel !== approved.model ||
        !receipt.model ||
        typeof value.transcript !== 'string' ||
        !value.transcript.trim() ||
        value.transcript.length > 4800 ||
        typeof value.uncertainties !== 'string'
      )
        throw Error(
          'Could not match this transcription to the confirmed request. Check usage before retrying.',
        )
      if (live.current)
        change({
          text: value.transcript,
          checked: false,
          uncertainties: value.uncertainties,
          model: receipt.model,
        })
    } catch (e) {
      if (live.current) fail(e instanceof Error ? e.message : 'Unable to transcribe this page.')
    } finally {
      if (live.current) {
        if (approved) show(undefined)
        setLoading(false)
        onBusy(false)
      }
    }
  }
  return (
    <div className="fr-stack">
      <div className="actions">
        <button
          type="button"
          className="btn"
          data-testid="figure-preview"
          disabled={disabled}
          onClick={() => void send()}
        >
          <ScanText size={16} /> Preview AI transcription
        </button>
        <small>Optional · one image request</small>
      </div>
      {loading && (
        <p role="status">
          {preview ? 'Transcribing the selected page…' : 'Preparing a local preview…'}
        </p>
      )}
      <ErrorBox error={error} />
      {preview && (
        <Modal
          title={'Preview figure request · page ' + page}
          close={() => {
            if (!loading) show(undefined)
          }}
          wide
        >
          <div className="fr-stack">
            <b>
              {preview.model} · {preview.status.host} ·{' '}
              {preview.status.kind === 'chatgpt'
                ? 'ChatGPT plan · ' + (preview.status.plan?.email || preview.status.plan?.active)
                : 'API'}
            </b>
            <p>
              This request sends the entire page image below with its physical page number. Check
              all visible content and your permission to share it. One confirmed call uses your plan
              or API allowance.
            </p>
            <PageImage image={image} page={page} />
            <b>System instructions</b>
            <pre className="fr-system">{preview.system}</pre>
            {draft.text && (
              <p className="warning">
                A successful reply replaces the current draft for this page and clears its review.
              </p>
            )}
            <div className="actions">
              <button
                type="button"
                className="btn brandbtn"
                data-testid="figure-confirm"
                disabled={loading}
                onClick={() => void send(preview)}
              >
                {loading ? 'Transcribing…' : 'Send 1 image request'}
              </button>
              <button
                type="button"
                className="btn"
                disabled={loading}
                onClick={() => show(undefined)}
              >
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

export function FigureReview({ file, doc, candidates, drafts, update, disabled, onBusy }: Props) {
  const count = doc.sections.length
  const [page, choose] = useState<number | undefined>(candidates[0])
  const [jump, setJump] = useState(String(candidates[0] || 1))
  const { image, failed } = usePageImage(file, count, page)
  const reviewed = Object.keys(drafts)
    .map(Number)
    .filter((n) => drafts[n].checked)
  const relevant = [
    ...new Set([...candidates, ...Object.keys(drafts).map(Number), ...(page ? [page] : [])]),
  ].sort((a, b) => a - b)
  const omitted = relevant.filter((n) => !drafts[n]?.checked)
  const draft = page ? drafts[page] || { text: '', checked: false } : undefined
  function select(n: number) {
    choose(n)
    setJump(String(n))
  }
  function change(next: FigureDraft) {
    if (page) update({ ...drafts, [page]: next })
  }
  return (
    <section className="fr-stack fr-review" data-testid="figure-review">
      <h3>
        <ScanText size={17} /> Review protocol figures
      </h3>
      <p>
        {candidates.length
          ? 'Possible figures on ' + candidates.length + ' physical PDF page(s).'
          : 'No figure pages flagged. You can open any physical PDF page.'}{' '}
        Text extraction may miss labels, arrows or weights.
      </p>
      {!!relevant.length && (
        <div className="fr-pages">
          {relevant.map((n) => (
            <button
              key={n}
              type="button"
              className="btn small"
              disabled={disabled}
              aria-pressed={n === page}
              onClick={() => select(n)}
            >
              p. {n}
              {drafts[n]?.checked ? ' ✓' : ''}
            </button>
          ))}
        </div>
      )}
      <div className="actions fr-go">
        <label>
          Physical page
          <input
            type="number"
            min="1"
            max={count}
            value={jump}
            disabled={disabled}
            data-testid="figure-page"
            onChange={(e) => setJump(e.target.value)}
          />
          of {count}
        </label>
        <button
          type="button"
          className="btn small"
          data-testid="figure-open"
          disabled={disabled || !Number.isInteger(+jump) || +jump < 1 || +jump > count}
          onClick={() => select(+jump)}
        >
          Open page
        </button>
      </div>
      {page && draft && (
        <>
          {failed ? (
            <p className="warning">
              Unable to render this page safely. Inspect the original PDF before entering text
              manually.
            </p>
          ) : image ? (
            <PageImage key={page} image={image} page={page} />
          ) : (
            <p role="status">Rendering page {page} locally…</p>
          )}
          <details>
            <summary>Compare extracted text · page {page}</summary>
            <pre className="fr-system">
              {doc.sections[page - 1].text || 'No text extracted on this page.'}
            </pre>
          </details>
          {image && (
            <Transcribe
              key={page}
              image={image}
              page={page}
              draft={draft}
              change={change}
              disabled={disabled}
              onBusy={onBusy}
            />
          )}
          {draft.model && (
            <p className="fr-alert">
              <b>AI draft · {draft.model}</b>
              <br />
              Uncertainties · {draft.uncertainties}
            </p>
          )}
          <label>
            Figure transcription · page {page}
            <textarea
              disabled={disabled}
              rows={5}
              maxLength={4800}
              data-testid="figure-text"
              placeholder="Enter only visible figure content. Trace each arrow from source to target with its printed weight."
              value={draft.text}
              onChange={(e) => change({ ...draft, text: e.target.value, checked: false })}
            />
          </label>
          <small>
            {draft.text.length} / 4,800 characters. Resolve unclear items against the image or omit
            the page.
          </small>
          <label className="fr-check">
            <input
              type="checkbox"
              data-testid="figure-include"
              checked={draft.checked}
              disabled={disabled || !draft.text.trim() || (!image && !failed)}
              onChange={(e) => change({ ...draft, checked: e.target.checked })}
            />
            I checked the labels, arrows and numbers against the original page {page}. Include this
            text in the protocol.
          </label>
        </>
      )}
      <small>
        Only checked transcriptions enter the pinned text and later requests. Images and unchecked
        drafts are not saved.
        {reviewed.length > 0 && ' Included pages · ' + reviewed.join(', ')}
      </small>
      {!!omitted.length && (
        <p className="warning" data-testid="figure-omitted">
          Pinning now omits unreviewed figure text on {omitted.length} page(s). Existing extracted
          text stays. A pinned protocol cannot be edited later.
        </p>
      )}
    </section>
  )
}
