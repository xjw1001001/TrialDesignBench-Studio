import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Plus,
  Search,
  X,
} from 'lucide-react'
import { ErrorBox, Modal, useApp } from '../core'
import { attachPdf } from '../pdfStorage'
import { mergeQuotes } from '../authoring'
import type { Evidence, Section, Trial } from '../types'
import { FigureReview } from './FigureReview'
import { FigureCoverage } from './FigureCoverage'
import {
  bundledProtocol,
  primaryAvailable,
  protocolCandidates,
  protocolTrial,
  readBundledProtocol,
  readPinnedPdf,
  readPrimaryProtocol,
  readProtocolPDF,
  rejectSapOnly,
  reviewedProtocol,
  verifiedProtocol,
  type FigureDrafts,
  type Protocol,
  type ProtocolSource,
} from './protocol'
import './protocol.css'

export type PickerProps = {
  trial: Trial
  evidence: Evidence[]
  onChange?: (evidence: Evidence[]) => void
  initialQuery?: string
  renderAgent?: (candidates: Evidence[], query: string) => ReactNode
  readOnly?: boolean
}

const attachment = (t: Trial, doc: Protocol) => t.id + ':protocol:' + doc.hash
const compact = (s: string) => s.replace(/\s+/g, ' ').trim()
const included = (items: Evidence[], hit: Evidence) =>
  items.some((e) => e.sectionId === hit.sectionId && e.quote === hit.quote)

export function PinSource({ trial }: { trial: Trial }) {
  const { edit } = useApp()
  const [manual, setManual] = useState<ProtocolSource>()
  const [drafts, setDrafts] = useState<FigureDrafts>({})
  const [sending, setSending] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const bundled = bundledProtocol(trial)
  const primary = !bundled && primaryAvailable(trial)
  const active = useRef(true)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  async function save({ doc: original, file }: ProtocolSource, checked: FigureDrafts = {}) {
    const doc = await reviewedProtocol(original, checked)
    if (file)
      await attachPdf(
        attachment(trial, doc),
        file,
        original.sections.map((s) => s.text),
      )
    if (!active.current) return
    edit((data) => {
      const current = data.trials.find((t) => t.id === trial.id)
      if (!current || current.workflowProtocol) return data
      const next = {
        ...data,
        trials: data.trials.map((t) => (t === current ? { ...t, workflowProtocol: doc } : t)),
      }
      if (new TextEncoder().encode(JSON.stringify(next)).length > 48 * 1024 * 1024 - 1024)
        throw Error(
          'This protocol exceeds the workspace size limit. Use a shorter source in a new workspace.',
        )
      return next
    })
  }
  async function pin(file?: File, inspect = false) {
    if (busy || sending || trial.workflowProtocol) return
    setBusy(true)
    setError('')
    try {
      if (manual && !file) return await save(manual, drafts)
      const source = file
        ? await readProtocolPDF(file, bundled)
        : bundled
          ? await readBundledProtocol(trial)
          : await readPrimaryProtocol(trial)
      if (!active.current) return
      rejectSapOnly(trial, source.doc.pdfSha256)
      if (inspect && !source.file)
        throw Error(
          'No original PDF is available in this browser. Attach the study protocol PDF below.',
        )
      if (file || inspect || source.figurePages.length) {
        setDrafts({})
        setManual(source)
      } else await save(source)
    } catch (e) {
      if (active.current) setError((e as Error).message)
    } finally {
      if (active.current) setBusy(false)
    }
  }
  return (
    <div className="protocol-pick">
      <h3>
        <BookOpen size={17} /> Select the protocol for {trial.name}
      </h3>
      <p>
        {bundled
          ? 'A bundled protocol is available (' +
            bundled.pages +
            ' pages). Studio will check the file and index its text locally.'
          : primary
            ? 'Check that “' +
              trial.sourceName +
              '” is the protocol for this trial before using it.'
            : 'The current source is not marked as a protocol. Attach the study protocol to continue.'}
      </p>
      <small>
        This pins one edition for guided work across this trial. Existing study notes, SAP pages and
        their citations stay intact.
      </small>
      {!manual && (bundled || primary) && (
        <div className="actions">
          <button
            type="button"
            className="btn brandbtn"
            data-testid="protocol-pin"
            disabled={busy}
            onClick={() => pin()}
          >
            {bundled ? 'Use bundled protocol' : 'Use indexed protocol'}
          </button>
          <button
            type="button"
            className="btn"
            data-testid="protocol-inspect"
            disabled={busy}
            onClick={() => pin(undefined, true)}
          >
            Review a figure first
          </button>
        </div>
      )}
      {!manual && (
        <label>
          {bundled ? 'Or attach the matching protocol PDF' : 'Attach a local protocol PDF'}
          <input
            type="file"
            data-testid="protocol-upload"
            disabled={busy}
            accept=".pdf,application/pdf"
            onChange={(event) => {
              const f = event.target.files?.[0]
              event.target.value = ''
              if (f) void pin(f)
            }}
          />
        </label>
      )}
      {manual && (
        <div className="protocol-choice">
          <b>
            {manual.doc.name} · {manual.doc.sections.length} pages
          </b>
          <p>{compact(manual.doc.sections.find((s) => s.text.trim())!.text).slice(0, 350)}</p>
          <label>
            Document name and version
            <input
              value={manual.doc.name}
              maxLength={240}
              disabled={busy || sending}
              onChange={(event) =>
                setManual({ ...manual, doc: { ...manual.doc, name: event.target.value } })
              }
            />
          </label>
          {manual.file && (
            <FigureReview
              file={manual.file}
              doc={manual.doc}
              candidates={manual.figurePages}
              drafts={drafts}
              update={setDrafts}
              onBusy={setSending}
              disabled={busy || sending}
            />
          )}
          <div className="actions">
            <button
              type="button"
              className="btn brandbtn"
              data-testid="protocol-pin"
              disabled={busy || sending || !manual.doc.name.trim()}
              onClick={() => pin()}
            >
              Confirm trial and pin protocol
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy || sending}
              onClick={() => {
                setManual(undefined)
                setDrafts({})
                setError('')
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {busy && <p role="status">Reading protocol pages on this computer…</p>}
      <ErrorBox error={error} />
    </div>
  )
}

function Reader({
  section,
  doc,
  trial,
  setPage,
  quote,
  close,
  add,
  evidence,
}: {
  section: Section
  doc: Protocol
  trial: Trial
  setPage: (page: number) => void
  quote: string
  close: () => void
  add?: (hit: Evidence) => void
  evidence: Evidence[]
}) {
  const [selected, select] = useState('')
  const [url, link] = useState('')
  const [jump, setJump] = useState(section.page)
  const ref = useRef<HTMLDivElement>(null)
  const page = Number(section.page)
  const start = quote ? section.text.indexOf(quote) : -1
  useEffect(() => {
    let live = true
    let objectUrl = ''
    if (doc.pdfSha256 || /\.pdf$/i.test(doc.name)) {
      readPinnedPdf(trial, doc, attachment(trial, doc))
        .then((record) => {
          if (live && record) {
            // A user-supplied file name and media type are not trusted.
            objectUrl = URL.createObjectURL(new Blob([record.file], { type: 'application/pdf' }))
            link(objectUrl)
          }
        })
        .catch(() => {})
    }
    return () => {
      live = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [doc, trial.id])
  useEffect(() => {
    setJump(section.page)
    select('')
    const el = ref.current
    if (!el) return
    const mark = el.querySelector('mark')
    el.scrollTop = mark ? mark.offsetTop - 50 : 0
  }, [section, quote])
  function capture() {
    const s = window.getSelection()
    const box = ref.current
    if (
      !s ||
      !s.rangeCount ||
      s.isCollapsed ||
      !box ||
      !box.contains(s.anchorNode) ||
      !box.contains(s.focusNode)
    ) {
      select('')
      return
    }
    const text = s.getRangeAt(0).toString().trim()
    select(section.text.includes(text) ? text : '')
  }
  const passage = { sectionId: section.id, quote: selected }
  const pdf = url || protocolTrial(trial).publicPdfUrl
  return (
    <Modal title={doc.name} close={close} wide>
      <div className="protocol-pick">
        <div className="protocol-nav">
          <button
            type="button"
            className="icon"
            aria-label="Previous protocol page"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            <ChevronLeft />
          </button>
          <label>
            Page{' '}
            <input
              type="number"
              min={1}
              max={doc.sections.length}
              value={jump}
              onChange={(event) => setJump(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && doc.sections[Number(jump) - 1]) setPage(Number(jump))
              }}
            />{' '}
            of {doc.sections.length}
          </label>
          <button
            type="button"
            className="btn"
            disabled={!doc.sections[Number(jump) - 1]}
            onClick={() => setPage(Number(jump))}
          >
            Go
          </button>
          <button
            type="button"
            className="icon"
            aria-label="Next protocol page"
            disabled={page === doc.sections.length}
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight />
          </button>
          {pdf && (
            <a className="link" target="_blank" rel="noreferrer" href={pdf + '#page=' + page}>
              {url ? 'Original PDF' : 'Registry PDF'} <ArrowUpRight size={15} />
            </a>
          )}
        </div>
        {add && (
          <p>
            Select exact text below to save a shorter passage, or move to an adjoining page for the
            rest of the rule.
          </p>
        )}
        <div
          ref={ref}
          className="protocol-text"
          tabIndex={0}
          onMouseUp={capture}
          onKeyUp={capture}
          onTouchEnd={capture}
          data-testid="protocol-page"
        >
          {start >= 0 ? (
            <>
              {section.text.slice(0, start)}
              <mark>{quote}</mark>
              {section.text.slice(start + quote.length)}
            </>
          ) : (
            section.text || 'No selectable text on this page. Check the original PDF.'
          )}
        </div>
        <div className="protocol-nav">
          {add && (
            <>
              <button
                type="button"
                className="btn brandbtn"
                disabled={!selected || selected.length > 4000 || included(evidence, passage)}
                onClick={() => {
                  add(passage)
                  close()
                }}
              >
                Use selected text
              </button>
              <small>
                {selected.length > 4000
                  ? 'Shorten this selection to 4,000 characters.'
                  : included(evidence, passage)
                    ? 'Already included.'
                    : selected.length + ' characters selected'}
              </small>
            </>
          )}
          <button type="button" className="btn" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  )
}

export function ProtocolPicker({
  trial,
  evidence,
  onChange,
  initialQuery,
  renderAgent,
  readOnly,
}: PickerProps) {
  const doc = trial.workflowProtocol
  const editable = !readOnly && !!onChange
  const [input, setInput] = useState<string>()
  const [focus, open] = useState<Evidence>()
  const [more, expand] = useState(false)
  const search = input ?? ''
  const query = (search.trim() || initialQuery?.trim() || 'statistical methods').slice(0, 1000)
  const hits = useMemo(
    () => (editable && doc ? protocolCandidates(doc.sections, query) : []),
    [editable, doc, query],
  )
  if (!doc)
    return editable ? (
      <PinSource trial={trial} key={trial.id} />
    ) : (
      <p>No protocol has been pinned.</p>
    )
  const section = doc.sections.find((s) => s.id === focus?.sectionId)
  const add = (hit: Evidence) => {
    if (editable && verifiedProtocol(trial, [hit])) onChange(mergeQuotes(evidence, [hit]))
  }
  function passage(hit: Evidence, index: number, selected: boolean) {
    const source = doc!.sections.find((s) => s.id === hit.sectionId)
    const valid = verifiedProtocol(trial, [hit])
    const used = included(evidence, hit)
    return (
      <article className={'protocol-choice' + (selected ? ' chosen' : '')} key={index}>
        <div className="protocol-nav">
          {source && valid ? (
            <button type="button" className="link" onClick={() => open(hit)}>
              <FileText size={14} /> Page {source.page} · View context
            </button>
          ) : (
            <b>Source changed · reselect</b>
          )}
          {selected && editable && (
            <button
              type="button"
              className="link"
              aria-label={'Remove passage ' + (index + 1)}
              onClick={() => onChange(evidence.filter((_, i) => i !== index))}
            >
              <X size={14} /> Remove
            </button>
          )}
          {!selected && (
            <button
              type="button"
              className="btn"
              disabled={used || !valid}
              data-testid="protocol-add"
              onClick={() => add(hit)}
            >
              {used ? (
                <>
                  <Check size={14} /> Linked
                </>
              ) : (
                <>
                  <Plus size={14} /> Use passage
                </>
              )}
            </button>
          )}
        </div>
        <details open={selected || (index === 0 && !evidence.length) || undefined}>
          <summary>
            <span className="protocol-preview">
              {compact(hit.quote).slice(0, 120)}
              {hit.quote.length > 120 ? '…' : ''}
            </span>
            <span className="protocol-collapse">Hide passage</span>
          </summary>
          <blockquote>{hit.quote}</blockquote>
        </details>
      </article>
    )
  }
  return (
    <section className="protocol-pick" aria-label="Protocol evidence">
      <div className="protocol-nav">
        <h3>
          <BookOpen size={16} />
          {doc.name}
        </h3>
        <button
          type="button"
          className="link"
          onClick={() => open({ sectionId: doc.sections[0].id, quote: '' })}
        >
          Browse {doc.sections.length} pages
        </button>
      </div>
      <small title={doc.hash}>
        Pinned text · {doc.hash.slice(0, 12)} · {evidence.length} linked passage
        {evidence.length === 1 ? '' : 's'}
      </small>
      <FigureCoverage pages={doc.sections.map((s) => s.text)} />
      {!!evidence.length && evidence.map((e, i) => passage(e, i, true))}
      {editable && (
        <>
          <label className="protocol-search">
            <Search size={16} />
            <input
              data-testid="protocol-search"
              aria-label="Search this protocol"
              type="search"
              placeholder="Search this protocol by keyword or section…"
              value={search}
              maxLength={1000}
              onChange={(event) => {
                setInput(event.target.value)
                expand(false)
              }}
            />
          </label>
          <small role="status">
            {hits.length
              ? 'Best local matches' +
                (search.trim() ? '' : ' for the current topic') +
                '. Check the full conditions before linking each quote.'
              : 'No local match. Try another phrase or browse pages. An empty search does not establish absence.'}
          </small>
          {renderAgent && (
            <div key={doc.hash + query}>{renderAgent(hits, query)}</div>
          )}
          {hits.slice(0, more ? hits.length : 2).map((e, i) => passage(e, i, false))}
          {hits.length > 2 && (
            <button type="button" className="link" onClick={() => expand(!more)}>
              {more ? 'Show fewer matches' : 'Show ' + (hits.length - 2) + ' more matches'}
            </button>
          )}
        </>
      )}
      {section && (
        <Reader
          trial={trial}
          section={section}
          doc={doc}
          quote={focus?.quote || ''}
          setPage={(n) => open({ sectionId: doc.sections[n - 1].id, quote: '' })}
          close={() => open(undefined)}
          add={editable ? add : undefined}
          evidence={evidence}
        />
      )}
    </section>
  )
}
