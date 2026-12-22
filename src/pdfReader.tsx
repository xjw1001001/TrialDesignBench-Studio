import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { FileUp, Maximize2, Minimize2, Minus, Plus } from 'lucide-react'
import { attachPdf, forgetPdf, readPdf, verifyPdf } from './pdfStorage'
import { withoutFigureText } from '../packages/tdb-solver/figures.js'
import { dapaHF, downloadPublicPdf } from './trialLookup'
import { dapaPassages } from './authoring'
import type { Trial, Section, Evidence } from './types'
import './pdfReader.css'

export { attachPdf }
// A stale tab may request an old lazy chunk after a local upgrade. Keep
// extracted text usable even if this browser cannot load the PDF worker.
function Unavailable({ onError }: { onError: () => void }) {
  useEffect(() => {
    onError()
  }, [])
  return <></>
}
const PdfView = lazy(() => import('./pdfView').catch(() => ({ default: Unavailable })))
type Props = {
  trial: Trial
  section: Section
  query: string
  focus?: Evidence | null
  onSelection: (evidence: Evidence[]) => void
  onPage: (id: string) => void
  children: ReactNode
}

export function PdfReader({ trial, section, query, focus, onSelection, onPage, children }: Props) {
  const [file, setFile] = useState<File>()
  const [remember, setRemember] = useState(false)
  const [linking, setLinking] = useState(false)
  const [checking, setChecking] = useState(!!trial.localPdfSha256)
  const [busy, setBusy] = useState(false)
  const [warning, warn] = useState('')
  const [original, setOriginal] = useState(true)
  const [zoom, setZoom] = useState(100)
  const [wide, expand] = useState(false)
  const [failed, setFailed] = useState(false)
  const pages = () => {
    const text = trial.sections.map((s) => s.text)
    return trial.workflowProtocol && trial.sections[0]?.id.startsWith('protocol:')
      ? withoutFigureText(text)
      : text
  }
  useEffect(() => {
    let alive = true
    setChecking(!!trial.localPdfSha256)
    setFile(undefined)
    readPdf(trial.id, pages(), trial.localPdfSha256)
      .then((copy) => {
        if (alive && copy) {
          setFile(copy.file)
          setRemember(copy.remember)
        } else if (alive && trial.localPdfSha256) {
          warn(
            'Local PDF unavailable or different from this source. You can still use the text or link the original.',
          )
        }
      })
      .catch(() => {
        if (alive) warn('Could not reopen this PDF. Link the original again.')
      })
      .finally(() => {
        if (alive) setChecking(false)
      })
    return () => {
      alive = false
    }
  }, [trial.id, trial.localPdfSha256, trial.sections])
  useEffect(() => {
    if (!wide) return
    const exit = (event: KeyboardEvent) => {
      if (event.key === 'Escape') expand(false)
    }
    window.addEventListener('keydown', exit)
    return () => window.removeEventListener('keydown', exit)
  }, [wide])
  const publicUrl =
    trial.publicPdfUrl &&
    /^https:\/\/cdn\.clinicaltrials\.gov\/large-docs\/\d{2}\/NCT\d{8}\/[\w.-]+\.pdf$/i.test(
      trial.publicPdfUrl,
    )
      ? trial.publicPdfUrl
      : !file && dapaPassages(trial).length
        ? dapaHF.documents[0].url
        : ''
  async function relink(local?: File) {
    warn('')
    setBusy(true)
    try {
      const texts = pages()
      if (!local && !publicUrl) throw Error('Choose the PDF you originally imported.')
      const chosen =
        local ||
        (await downloadPublicPdf({
          name: trial.sourceName,
          url: publicUrl,
          date: '',
          label: 'Public PDF',
        }))
      await verifyPdf(chosen, texts)
      onSelection([])
      setFile(chosen)
      setFailed(false)
      setLinking(false)
      setOriginal(true)
      await attachPdf(trial.id, chosen, texts, remember)
    } catch (e) {
      warn(
        e instanceof TypeError && !local
          ? 'Could not download the public PDF. Choose the original file below.'
          : e instanceof Error
            ? e.message
            : 'Could not link this file.',
      )
    } finally {
      setBusy(false)
    }
  }
  async function forget() {
    warn('')
    try {
      await forgetPdf(trial.id)
      setRemember(false)
      warn('Browser copy removed. This PDF stays open until you reload this tab.')
    } catch {
      warn('Could not remove the browser copy. Try clearing site data in this browser.')
    }
  }
  const showing = !!file && original && !failed
  const fit = () => setZoom(100)
  return (
    <div className={'pdf-reader' + (wide ? ' pdf-expanded' : '')}>
      <div className="pdf-toolbar">
        {checking ? (
          <span className="hint" role="status">
            Checking local PDF…
          </span>
        ) : !file ? (
          <button
            className="link"
            type="button"
            aria-expanded={linking}
            onClick={() => setLinking(!linking)}
          >
            <FileUp /> Link original PDF
          </button>
        ) : (
          <div className="segments">
            <button
              type="button"
              className={showing ? 'selected' : ''}
              disabled={failed}
              onClick={() => {
                setOriginal(true)
                onSelection([])
              }}
            >
              Original
            </button>
            <button
              type="button"
              className={!showing ? 'selected' : ''}
              onClick={() => {
                setOriginal(false)
                onSelection([])
              }}
            >
              Text
            </button>
          </div>
        )}
        {showing ? (
          <div className="pdf-zoom">
            <button
              className="icon"
              type="button"
              aria-label="Zoom out"
              disabled={zoom <= 60}
              onClick={() => setZoom(zoom - 20)}
            >
              <Minus />
            </button>
            <button
              type="button"
              className="link"
              title="Fit to width"
              aria-label="Fit to width"
              onClick={fit}
            >
              {zoom === 100 ? 'Fit' : zoom + '%'}
            </button>
            <button
              className="icon"
              type="button"
              aria-label="Zoom in"
              disabled={zoom >= 240}
              onClick={() => setZoom(zoom + 20)}
            >
              <Plus />
            </button>
          </div>
        ) : (
          !file && <span className="hint">Extracted text</span>
        )}
        <button
          className="icon"
          type="button"
          title={wide ? 'Restore layout' : 'Expand reader'}
          aria-label={wide ? 'Restore layout' : 'Expand reader'}
          aria-pressed={wide}
          onClick={() => expand(!wide)}
        >
          {wide ? <Minimize2 /> : <Maximize2 />}
        </button>
      </div>
      {linking && !file && (
        <div className="pdf-link">
          <p className="hint">
            Choose the same PDF to restore its layout. Studio checks every page locally and keeps
            your decisions.
          </p>
          <label>
            <input
              type="checkbox"
              checked={remember}
              disabled={busy}
              onChange={(e) => setRemember(e.target.checked)}
            />
            Remember original PDF in this browser
          </label>
          {publicUrl && (
            <button
              type="button"
              className="btn soft"
              disabled={busy}
              onClick={() => void relink()}
            >
              {busy ? 'Checking pages…' : 'Restore from ClinicalTrials.gov'}
            </button>
          )}
          <input
            type="file"
            aria-label="Choose original PDF"
            disabled={busy}
            accept=".pdf,application/pdf"
            onChange={(event) => {
              const chosen = event.target.files?.[0]
              event.target.value = ''
              if (chosen) void relink(chosen)
            }}
          />
          <span className="hint">
            {busy ? 'Checking pages…' : 'If unchecked, reload this tab to discard the original.'}
          </span>
        </div>
      )}
      {warning && (
        <p className="pdf-warning" role="status">
          {warning}
        </p>
      )}
      {showing && file ? (
        <Suspense fallback={<p className="pdf-warning">Opening PDF…</p>}>
          <PdfView
            file={file}
            sections={trial.sections}
            section={section}
            zoom={zoom}
            query={query}
            focus={focus}
            onSelection={onSelection}
            onPage={onPage}
            onWarning={warn}
            onError={() => {
              setFailed(true)
              onSelection([])
              warn('Unable to display this PDF. You can still select and cite the extracted text.')
            }}
          />
        </Suspense>
      ) : (
        children
      )}
      {file && (
        <div className="pdf-status">
          <span>{remember ? 'PDF saved in this browser' : 'PDF kept in this tab only'}</span>
          {remember && (
            <button className="link" type="button" onClick={forget}>
              Remove saved copy
            </button>
          )}
        </div>
      )}
    </div>
  )
}
