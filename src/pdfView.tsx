import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  GlobalWorkerOptions,
  TextLayer,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { alignLineEnd, highlightRange, readSelection } from './pdfSelection'
import type { Evidence, Section } from './types'

GlobalWorkerOptions.workerSrc = workerUrl

type Props = {
  file: File
  sections: Section[]
  section: Section
  zoom: number
  query: string
  focus?: Evidence | null
  onSelection: (evidence: Evidence[]) => void
  onPage: (id: string) => void
  onWarning: (message: string) => void
  onError: () => void
}

// Only render canvases near the current page. The remaining page shells keep
// their dimensions so that the scrollbar and navigation work for a long SAP.
function PaintedPage({
  doc,
  index,
  width,
  needle,
  onReady,
  onError,
}: {
  doc: PDFDocumentProxy
  index: number
  width: number
  needle: string
  onReady: (index: number, ratio: number, match: number | null) => void
  onError: () => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const [layer, setLayer] = useState<HTMLElement>()
  const callbacks = useRef({ onReady, onError })
  callbacks.current = { onReady, onError }
  useEffect(() => {
    const el = root.current!
    let alive = true
    let drawing: RenderTask | undefined
    let text: TextLayer | undefined
    async function paint() {
      const page = await doc.getPage(index + 1)
      if (!alive) return
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: width / base.width })
      const canvas = document.createElement('canvas')
      const pixelRatio = Math.min(
        window.devicePixelRatio || 1,
        2,
        Math.sqrt(8e6 / (width * viewport.height)),
      )
      canvas.width = Math.ceil(width * pixelRatio)
      canvas.height = Math.ceil(viewport.height * pixelRatio)
      canvas.setAttribute('aria-hidden', 'true')
      const div = document.createElement('div')
      div.className = 'pdf-text'
      div.dataset.index = String(index)
      div.style.setProperty('--total-scale-factor', String(viewport.scale * viewport.userUnit))
      el.replaceChildren(canvas, div)
      el.style.height = viewport.height + 'px'
      drawing = page.render({ canvas, viewport, transform: [pixelRatio, 0, 0, pixelRatio, 0, 0] })
      text = new TextLayer({
        container: div,
        viewport,
        textContentSource: page.streamTextContent(),
      })
      await Promise.all([drawing.promise, text.render()])
      if (alive) setLayer(div)
    }
    paint().catch(() => {
      if (alive) callbacks.current.onError()
    })
    return () => {
      alive = false
      drawing?.cancel()
      text?.cancel()
      el.replaceChildren()
    }
  }, [doc, index, width])
  // Run after the parent's layout effect has placed the selected page and
  // registered the pending match, including when this page is already painted.
  useEffect(() => {
    if (!layer?.isConnected) return
    const el = root.current!
    const rect = el.getBoundingClientRect()
    const range = highlightRange(layer, needle)
    const markers: HTMLElement[] = []
    let match: number | null = null
    if (range) {
      for (const item of range.getClientRects()) {
        if (!item.width || !item.height) continue
        const marker = document.createElement('div')
        marker.className = 'pdf-mark'
        marker.style.left = item.left - rect.left + 'px'
        marker.style.top = item.top - rect.top + 'px'
        marker.style.width = item.width + 'px'
        marker.style.height = item.height + 'px'
        el.append(marker)
        markers.push(marker)
        match ??= item.top - rect.top
      }
    }
    callbacks.current.onReady(index, rect.height / rect.width, match)
    return () => markers.forEach((m) => m.remove())
  }, [layer, needle, index])
  return <div className="pdf-painted" ref={root} />
}

export default function PdfView(props: Props) {
  const { file, sections, section, query, focus, zoom } = props
  const target = sections.findIndex((s) => s.id === section.id)
  const [doc, setDoc] = useState<PDFDocumentProxy>()
  const [width, resize] = useState(0)
  const [center, move] = useState(target)
  const [aspect, setAspect] = useState(1.414)
  const [ratios, updateRatios] = useState<Record<number, number>>({})
  const [chapters, setChapters] = useState<{ title: string; dest: string | unknown[] }[]>([])
  const root = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props
  const pending = useRef<number | null>(target)
  const scrolled = useRef(-1)
  const anchor = useRef({ index: target, fraction: 0 })
  const pageWidth = Math.max(120, Math.floor(((width - 28) * zoom) / 100))
  const needle = query.trim() || (focus?.sectionId === section.id ? focus.quote : '')
  const page = (i: number) => root.current?.children[i] as HTMLDivElement | undefined

  useEffect(() => {
    let alive = true
    let task: PDFDocumentLoadingTask | undefined
    async function open() {
      const data = await file.arrayBuffer()
      if (!alive) return
      task = getDocument({ data, useWorkerFetch: false, useWasm: false })
      const pdf = await task.promise
      if (!alive) return
      if (pdf.numPages !== sections.length) throw Error('Page count mismatch')
      const first = await pdf.getPage(1)
      if (!alive) return
      const box = first.getViewport({ scale: 1 })
      setAspect(box.height / box.width)
      setDoc(pdf)
      // Read local bookmarks only. External links in PDF actions are ignored.
      const outline = await pdf.getOutline().catch(() => null)
      if (alive && outline) {
        const list: typeof chapters = []
        const visit = (items: typeof outline, indent: string) => {
          if (!items || indent.length > 20) return
          for (const item of items) {
            if (item.dest) list.push({ title: indent + item.title, dest: item.dest })
            visit(item.items, indent + ' ')
          }
        }
        visit(outline, '')
        setChapters(list)
      }
    }
    open().catch(() => {
      if (alive) latest.current.onError()
    })
    return () => {
      alive = false
      task?.destroy().catch(() => {})
    }
  }, [file, sections.length])
  useLayoutEffect(() => {
    const el = root.current!
    const observer = new ResizeObserver(() => resize(el.clientWidth))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  function navigate(index: number, fraction = 0) {
    const slot = page(index)
    if (!slot || !root.current) return
    root.current.scrollTop = slot.offsetTop - 10 + slot.offsetHeight * fraction
    move(index)
  }
  useLayoutEffect(() => {
    if (!doc || !width) return
    const { index, fraction } = anchor.current
    navigate(index, fraction)
  }, [doc, pageWidth])
  const prior = useRef({ target: -1, needle: '' })
  useLayoutEffect(() => {
    if (!doc || !width) return
    const before = prior.current
    prior.current = { target, needle }
    if (scrolled.current === target && before.needle === needle) {
      scrolled.current = -1
      return
    }
    scrolled.current = -1
    if (before.target === target && !needle) return
    pending.current = needle ? target : null
    navigate(target)
  }, [doc, !!width, target, needle])

  function onScroll() {
    const el = root.current!
    const position = el.scrollTop + Math.min(100, el.clientHeight * 0.28)
    let lo = 0,
      hi = el.childElementCount - 1
    if (hi < 0) return
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (page(mid)!.offsetTop <= position) lo = mid
      else hi = mid - 1
    }
    const slot = page(lo)!
    anchor.current = {
      index: lo,
      fraction: (el.scrollTop - slot.offsetTop + 10) / slot.offsetHeight,
    }
    move(lo)
    if (lo !== target && !query.trim()) {
      scrolled.current = lo
      props.onPage(sections[lo].id)
    }
  }
  function ready(i: number, ratio: number, match: number | null) {
    if (Math.abs(ratio - (ratios[i] ?? aspect)) > 0.002) updateRatios((r) => ({ ...r, [i]: ratio }))
    if (i !== pending.current) return
    pending.current = null
    if (match !== null && root.current) {
      const el = root.current
      el.scrollTop = page(i)!.offsetTop + Math.max(-10, match - el.clientHeight * 0.25)
    }
  }
  function capture() {
    try {
      const selected = readSelection(root.current!, sections)
      props.onWarning('')
      props.onSelection(selected)
    } catch (e) {
      props.onWarning((e as Error).message)
      props.onSelection([])
    }
  }
  async function bookmark(i: number) {
    if (!doc) return
    try {
      const target = chapters[i].dest
      const dest = typeof target === 'string' ? await doc.getDestination(target) : target
      if (!dest) throw Error()
      const ref = dest[0]
      const index =
        typeof ref === 'number'
          ? ref
          : await doc.getPageIndex(ref as Parameters<typeof doc.getPageIndex>[0])
      if (!sections[index]) throw Error()
      props.onSelection([])
      props.onPage(sections[index].id)
      navigate(index)
    } catch {
      props.onWarning('Bookmark not available. Use the page selector or search instead.')
    }
  }
  return (
    <>
      {!!chapters.length && !query.trim() && (
        <div className="pdf-chapters">
          <select
            aria-label="PDF bookmarks"
            value=""
            onChange={(e) => void bookmark(Number(e.target.value))}
          >
            <option value="" disabled>
              Jump to a chapter…
            </option>
            {chapters.map((c, i) => (
              <option key={i} value={i}>
                {c.title}
              </option>
            ))}
          </select>
        </div>
      )}
      <div
        className="pdf-scroll"
        ref={root}
        tabIndex={0}
        aria-label="Original PDF pages"
        onMouseUp={(event) => {
          alignLineEnd(event.currentTarget, event.clientX, event.clientY)
          capture()
        }}
        onKeyUp={capture}
        onTouchEnd={capture}
        onScroll={onScroll}
      >
        {doc && width ? (
          sections.map((s, i) => (
            <div
              className="pdf-sheet"
              key={s.id}
              aria-label={'PDF page ' + s.page}
              style={{ width: pageWidth, height: pageWidth * (ratios[i] ?? aspect) }}
            >
              {Math.abs(i - center) <= 2 && (
                <PaintedPage
                  doc={doc}
                  index={i}
                  width={pageWidth}
                  needle={i === target ? needle : ''}
                  onReady={ready}
                  onError={props.onError}
                />
              )}
            </div>
          ))
        ) : (
          <p className="pdf-warning">Opening PDF…</p>
        )}
      </div>
    </>
  )
}
