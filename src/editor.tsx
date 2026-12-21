import { useState, useEffect, useRef, useMemo, type ComponentProps } from 'react'
import { SourceLinks, SubmissionDetails } from './Progress'
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Search,
  ExternalLink,
  Quote,
  BookOpen,
  X,
  Send,
  Pencil,
  FileStack,
  Link2,
  PanelRightClose,
  PanelRightOpen,
} from 'lucide-react'
import {
  useApp,
  nav,
  urlD,
  content,
  states,
  newDecision,
  now,
  cats,
  Empty,
  ErrorBox,
  Badge,
  Modal,
  Marked,
} from './core'
import { suggestRule, validateDecision } from './domain'
import { Questions } from './questions'
import { DraftWithAI } from './authorAI'
import { QuickDraft } from './quickDraft'
import { topicCategory, type MapTopic } from './studyCoverage'
import { AutoText } from './AutoText'
import { FoldText } from './FoldSection'
import { firstReadable, mergeQuotes, resultSnippet, headings } from './authoring'
import { PdfReader } from './pdfReader'
import { onProtocol } from './guided/protocol'
import { readSourceLink } from './sourceLink'
import { matchRange } from './search'
import { HistoryPanel, ReviewPanel } from './review'
import type { Content, Decision, Evidence, Trial, Section } from './types'
type ReaderProps = {
  t: Trial
  d?: Decision
  link?: (e: Evidence[]) => void
  attach?: (e: Evidence[]) => void
  evidenceOnly?: boolean
  focus?: Evidence
  draftFrom?: (c: Content, e: Evidence) => void
}
const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
const originalNum = (id: string, s: Section) =>
  s.id.startsWith('page-') ? Number(s.page) : Number.parseInt(s.page) + (id === 'kn189' ? 1 : 0)
function PageView({
  original,
  ...props
}: ComponentProps<typeof PdfReader> & { original: boolean }) {
  return original ? <PdfReader {...props} /> : <>{props.children}</>
}
export function Sources({ t, d, link, focus, draftFrom, attach, evidenceOnly }: ReaderProps) {
  const { create, project, user } = useApp()
  const [pages, setPages] = useState<Section[]>([]),
    [pagesLoaded, loaded] = useState(false),
    [pageMode, flip] = useState(!!t.sourceUrl && !!focus?.sectionId.startsWith('page-')),
    [current, pick] = useState(focus?.sectionId || firstReadable(t.sections).id)
  const [pdfSelection, selectPdf] = useState<Evidence[]>([])
  const [chapter, setChapter] = useState<Evidence>()
  const [query, search] = useState(''),
    [selection, select] = useState(''),
    [warning, bad] = useState(''),
    [template, preview] = useState<Content | null>(null)
  const viewer = useRef<HTMLDivElement>(null)
  const [fixed, setFixed] = useState(false)
  const originalPdf = !t.sourceUrl && !t.sections[0]?.id.startsWith('protocol:') && /\.pdf$/i.test(t.sourceName)
  const pdfLink =
    t.sourceUrl ||
    (t.publicPdfUrl?.startsWith('https://cdn.clinicaltrials.gov/') ? t.publicPdfUrl : '')
  useEffect(() => {
    let alive = true
    if (t.sourceUrl)
      fetch('/api/pages/' + encodeURIComponent(t.id))
        .then((r) => r.json())
        .then((r) => {
          if (alive)
            setPages(
              r.pages.map((text: string, i: number) => ({
                id: 'page-' + (i + 1),
                title: 'PDF page ' + (i + 1),
                section: '',
                page: String(i + 1),
                text,
              })),
            )
        })
        .catch(() => {
          if (alive) bad('Unable to read the local PDF text. Open the original document.')
        })
        .finally(() => {
          if (alive) loaded(true)
        })
    return () => {
      alive = false
    }
  }, [t.id])
  useEffect(() => {
    if (focus) {
      selectPdf([])
      setChapter(undefined)
      flip(!!t.sourceUrl && focus.sectionId.startsWith('page-'))
      pick(focus.sectionId)
      search('')
      select('')
    }
  }, [focus])
  const sections = pageMode ? pages : t.sections
  const items = query.trim()
    ? sections.filter((s) =>
        clean(s.title + ' ' + s.text)
          .toLowerCase()
          .includes(clean(query).toLowerCase()),
      )
    : sections
  // A broken citation must not silently open the first unrelated passage.
  const cited = !query.trim() && focus?.sectionId === current
  const section = items.find((s) => s.id === current) || (cited ? undefined : items[0]),
    index = section ? items.indexOf(section) : -1
  const missing = cited && !section && (!pageMode || pagesLoaded)
  const raw = pageMode || !t.sourceUrl
  const chapters = useMemo(
    () => (raw && sections.length > 1 ? headings(sections) : []),
    [raw, sections],
  )
  const target = chapter || focus
  const selected = pdfSelection.length
    ? pdfSelection
    : selection && section
      ? [{ sectionId: section.id, quote: selection }]
      : []
  useEffect(() => {
    select('')
    viewer.current?.scrollTo(0, 0)
    const mark = viewer.current?.querySelector('mark')
    if (mark && viewer.current) {
      viewer.current.scrollTop = Math.max(
        0,
        mark.getBoundingClientRect().top - viewer.current.getBoundingClientRect().top - 30,
      )
      viewer.current.scrollLeft = Math.max(
        0,
        mark.getBoundingClientRect().left - viewer.current.getBoundingClientRect().left - 50,
      )
    }
  }, [section?.id, target, query, fixed])
  function capturePdf(es: Evidence[]) {
    select('')
    selectPdf(es)
    if (es.length) attach?.(es)
  }
  function capture() {
    const sel = window.getSelection()
    if (
      !section ||
      !sel ||
      sel.isCollapsed ||
      !viewer.current?.contains(sel.anchorNode) ||
      !viewer.current.contains(sel.focusNode)
    ) {
      select('')
      return
    }
    // Rendered PDF text can collapse spaces. A Range retains the exact text across highlights.
    const quote = sel.rangeCount ? sel.getRangeAt(0).toString().trim() : ''
    const valid = quote && section.text.includes(quote) ? quote : ''
    selectPdf([])
    select(valid)
    if (valid) attach?.([{ sectionId: section.id, quote: valid }])
  }
  function setSection(id: string) {
    select('')
    selectPdf([])
    setChapter(undefined)
    pick(id)
  }
  const chosen = (s: Section) => selected[0] || { sectionId: s.id, quote: s.text.trim() }
  const evidence = section ? d?.evidence.find((e) => e.sectionId === section.id) : null
  const suggest = section && suggestRule(t.id, section.id)
  function add() {
    if (!section) return
    const batch = selected.length ? selected : [chosen(section)]
    if (link) link(batch)
    else if (attach) attach(batch)
    else if (!d)
      create({
        ...newDecision(t, project, user, section.id, chosen(section).quote),
        evidence: batch,
        title: raw ? '' : section.title,
      })
    select('')
    selectPdf([])
    window.getSelection()?.removeAllRanges()
  }
  function accept() {
    if (!template || !section) return
    if (!d) {
      const ev = [chosen(section)]
      if (t.id === 'bgb' && ['teae', 'followup'].includes(section.id)) {
        const other = t.sections.find((s) => s.id === (section.id === 'teae' ? 'followup' : 'teae'))
        if (other) ev.push({ sectionId: other.id, quote: other.text })
      }
      create({ ...newDecision(t, project, user), ...template, evidence: ev })
    } else draftFrom?.(template, chosen(section))
    preview(null)
  }
  const page = section
    ? originalNum(t.id, section)
    : pageMode && /^page-[1-9]\d*$/.test(current)
      ? Number(current.slice(5))
      : undefined
  return (
    <section className="panel sources">
      <div className="between reader-heading">
        <h2>
          <BookOpen />
          Source document
        </h2>
        {pdfLink && (
          <a
            className="link"
            href={pdfLink + (page ? '#page=' + page : '')}
            target="_blank"
            rel="noreferrer"
          >
            PDF <ExternalLink />
          </a>
        )}
      </div>
      <div className="source-controls">
        {pages.length > 0 ? (
          <div className="segments">
            <button
              className={!pageMode ? 'selected' : ''}
              onClick={() => {
                flip(false)
                search('')
                setSection(firstReadable(t.sections).id)
              }}
            >
              Study notes
            </button>
            <button
              className={pageMode ? 'selected' : ''}
              onClick={() => {
                flip(true)
                search('')
                setSection('page-' + (page || 1))
              }}
            >
              Full text · {pages.length} pages
            </button>
          </div>
        ) : (
          <span className="hint">{t.sourceName}</span>
        )}
        <div className="lookup-row">
          <div className="with-icon">
            <Search />
            <input
              type="search"
              aria-label="Search source"
              placeholder={raw ? 'Search pages and sections…' : 'Search sections…'}
              value={query}
              onChange={(e) => {
                if (section) pick(section.id)
                search(e.target.value)
                setChapter(undefined)
                select('')
                selectPdf([])
              }}
            />
          </div>
          {chapters.length > 0 && (
            <select
              value=""
              aria-label="Jump to heading"
              onChange={(e) => {
                const found = chapters[Number(e.target.value)]
                if (!found) return
                search('')
                setSection(found.section.id)
                setChapter({ sectionId: found.section.id, quote: found.quote })
              }}
            >
              <option value="" disabled>
                Sections
              </option>
              {chapters.map(({ section: s, quote }, i) => (
                <option value={i} key={i}>
                  {quote} · p. {s.page}
                </option>
              ))}
            </select>
          )}
        </div>
        {section && (
          <div className="source-pages">
            <select
              aria-label="Source section"
              value={section.id}
              onChange={(e) => setSection(e.target.value)}
            >
              {items.map((s) => (
                <option key={s.id} value={s.id}>
                  {raw
                    ? s.title + (query.trim() ? ' · ' + resultSnippet(s, query) : '')
                    : '§ ' + s.section + '   ' + s.title}
                </option>
              ))}
            </select>
            <button
              className="icon"
              aria-label="Previous section"
              disabled={index < 1}
              onClick={() => setSection(items[index - 1].id)}
            >
              <ChevronLeft />
            </button>
            <button
              className="icon"
              aria-label="Next section"
              disabled={index >= items.length - 1}
              onClick={() => setSection(items[index + 1].id)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
      <ErrorBox error={warning} />
      {cited && section && focus?.quote && !matchRange(section.text, focus.quote) && (
        <ErrorBox error="The saved excerpt could not be matched on this page. Check the original source." />
      )}
      {!section ? (
        missing ? (
          <Empty title="Cited section unavailable">
            <p className="hint">Check the original document for this passage.</p>
            <button
              className="btn"
              onClick={() => {
                flip(false)
                setSection(firstReadable(t.sections).id)
              }}
            >
              {t.sourceUrl ? 'Browse study notes' : 'Browse available sections'}
            </button>
          </Empty>
        ) : (
          <Empty title={query ? 'No matching sections' : 'Loading source…'} />
        )
      ) : (
        <>
          {query.trim() && (
            <p className="source-match">
              {index + 1} of {items.length} ·{' '}
              <Marked text={resultSnippet(section, query)} needle={query} />
            </p>
          )}
          <PageView
            original={originalPdf}
            trial={t}
            section={section}
            query={query}
            focus={target || evidence}
            onSelection={capturePdf}
            onPage={pick}
          >
            <div className="reading">
              <div className="source-ref between">
                <span>
                  {pageMode
                    ? 'Extracted PDF · page ' + section.page
                    : t.sourceName + (t.sourceUrl ? ' · pp. ' + section.page : '')}
                  {query && ' · ' + items.length + (items.length === 1 ? ' result' : ' results')}
                </span>
                {raw && (
                  <button type="button" className="link" onClick={() => setFixed(!fixed)}>
                    {fixed ? 'Wrap text' : 'Keep spacing'}
                  </button>
                )}
              </div>
              {!raw && (
                <>
                  <h3>{section.title}</h3>
                  <p className="hint">
                    Study notes summarize the source. Verify wording in the original PDF.
                  </p>
                </>
              )}
              <div
                ref={viewer}
                className={raw ? (fixed ? 'extracted fixed-spacing' : 'extracted') : 'passage'}
                tabIndex={0}
                onMouseUp={capture}
                onTouchEnd={capture}
                onKeyUp={capture}
              >
                {section.text ? (
                  <Marked
                    text={section.text}
                    needle={
                      query.trim() ||
                      (target?.sectionId === section.id && target.quote) ||
                      evidence?.quote ||
                      ''
                    }
                  />
                ) : (
                  <div className="stack">
                    <i>No text extracted from this page.</i>
                    <button
                      className="link"
                      onClick={() =>
                        setSection(
                          (
                            sections
                              .slice(sections.indexOf(section) + 1)
                              .find((s) => s.text.trim()) || firstReadable(sections)
                          ).id,
                        )
                      }
                    >
                      Jump to readable text <ArrowRight />
                    </button>
                  </div>
                )}
              </div>
              {raw && (
                <p className="hint">
                  Verify tables, equations and symbols against the original source.
                </p>
              )}
            </div>
          </PageView>
          {(!d || link) && (section.text.trim() || selected.length > 0) && (
            <div className="reader-foot">
              <div className="between">
                <span className="hint">
                  {selected.length
                    ? selected.reduce((n, e) => n + e.quote.length, 0) +
                      (attach ? ' characters added to evidence' : ' characters selected') +
                      (selected.length > 1 ? ' across ' + selected.length + ' pages' : '')
                    : attach
                      ? 'Highlight text to add evidence.'
                      : 'Select text for a precise citation, or use the entire ' +
                        (raw ? 'page.' : 'section.')}
                </span>
                {selected.length > 0 && (
                  <button
                    className="link"
                    onClick={() => {
                      select('')
                      selectPdf([])
                      window.getSelection()?.removeAllRanges()
                    }}
                  >
                    Clear selection
                  </button>
                )}
              </div>
              <div className="actions">
                {(!attach || !selected.length) && (
                  <button className="btn" onClick={add}>
                    <Quote />
                    {attach
                      ? raw
                        ? 'Use page'
                        : 'Use section'
                      : !d
                        ? 'Create decision'
                        : selected.length
                          ? 'Link selection'
                          : raw
                            ? 'Link page'
                            : 'Link section'}
                  </button>
                )}
                {!evidenceOnly && suggest && (!d || draftFrom) && (
                  <button className="btn soft" onClick={() => preview(suggest)}>
                    <FileStack />
                    Use template
                  </button>
                )}
                {!attach && (!d || draftFrom) && selected.length < 2 && (
                  <DraftWithAI
                    key={section.id}
                    section={sections.find((s) => s.id === chosen(section).sectionId) || section}
                    passage={chosen(section).quote}
                    d={d}
                    create={(c) => create({ ...newDecision(t, project, user), ...c })}
                    replace={draftFrom}
                  />
                )}
              </div>
            </div>
          )}
        </>
      )}
      {template && (
        <Modal title="Review decision template" close={() => preview(null)}>
          <div className="stack">
            <p className="hint">
              A local starter for this section. Verify the conditions and wording before submission.
            </p>
            <h3>{template.title}</h3>
            <p>{template.rule}</p>
            <div>
              <b>Scope</b>
              <p>{template.scope}</p>
            </div>
            <div>
              <b>Limits</b>
              <p>{template.exceptions}</p>
            </div>
            {d && (
              <div className="warning">
                This replaces the rule fields and evidence. Existing questions will be cleared.
              </div>
            )}
            <div className="modalfoot">
              <button className="btn" onClick={() => preview(null)}>
                Cancel
              </button>
              <button className="btn brandbtn" onClick={accept}>
                {d ? 'Apply template' : 'Create draft'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  )
}
export function Reader({ t: source, topic }: { t: Trial; topic?: MapTopic }) {
  const { data, ds, create, user, project } = useApp(),
    items = ds.filter((d) => d.trialId === source.id)
  const [citation] = useState(() =>
    readSourceLink(location.hash, source.id, project.id, data.calibrations),
  )
  const t = source.workflowProtocol && citation ? onProtocol(source, [citation.focus]) : source
  const [evidence, setEvidence] = useState<Evidence[]>([])
  const [focus, locate] = useState<Evidence | undefined>(citation?.focus)
  const [reading, expand] = useState(!!citation)
  const add = (es: Evidence[]) => {
    setEvidence((prev) => mergeQuotes(prev, es))
  }
  const manual = () =>
    create({
      ...newDecision(t, project, user),
      ...(topic ? { category: topicCategory(topic) } : {}),
      evidence,
    })
  return (
    <>
      <div className="editor-top">
        <div className="editor-title">
          <button
            className="icon"
            title={
              topic ? 'Coverage map' : citation?.reportId ? 'Back to feedback' : 'Trial library'
            }
            onClick={() =>
              nav(topic ? 'map' : citation?.reportId ? 'feedback/' + citation.reportId : 'trials')
            }
          >
            <ArrowLeft />
          </button>
          <div>
            <h1>{t.name}</h1>
            <small>{t.title}</small>
          </div>
        </div>
        <div className="actions">
          <a className="btn" href={'#workflow?trial='+encodeURIComponent(t.id)}>Guided workflows</a>
          <a className="btn soft" href={'#agent/' + t.id + (topic ? '/' + topic.id : '')}>
            <BookOpen /> Work with Agent
          </a>
          <button className="btn" aria-expanded={!reading} onClick={() => expand(!reading)}>
            {reading ? <PanelRightOpen /> : <PanelRightClose />}
            {reading
              ? 'Show questions' + (evidence.length ? ' · ' + evidence.length : '')
              : 'Focus on source'}
          </button>
        </div>
      </div>
      {citation?.missingQuote && (
        <ErrorBox error="The saved citation was not found in this project. Only its section can be shown." />
      )}
      <SourceLinks trial={t} />
      <div className={'reader-layout compose-layout' + (reading ? ' reading-wide' : '')}>
        <Sources t={t} attach={add} focus={focus} />
        <aside className="compose-side" hidden={reading}>
          <QuickDraft
            trial={t}
            topic={topic}
            evidence={evidence}
            add={add}
            remove={(i) => setEvidence((old) => old.filter((_, index) => index !== i))}
            locate={(e) => locate({ ...e })}
            manual={manual}
          />
          <section className="panel quick-history">
            <h2>Study decisions · {items.length}</h2>
            {items.map((d) => (
              <button key={d.id} className="action-row" onClick={() => nav(urlD(d.id))}>
                <div>
                  <b>{d.title || 'Untitled decision'}</b>
                  <small>
                    {states[d.status]} · {d.questions.length} question
                    {d.questions.length === 1 ? '' : 's'}
                  </small>
                </div>
                <ChevronRight />
              </button>
            ))}
            {!items.length && (
              <p className="hint">Saved drafts and reviewed questions will appear here.</p>
            )}
            <div className="details">
              <small>Trial details</small>
              <p>
                {t.phase} {t.indication && ' · ' + t.indication}
              </p>
              <p>{t.doi || 'No DOI'}</p>
            </div>
          </section>
        </aside>
      </div>
    </>
  )
}
export function Editor({ t, d, tab }: { t: Trial; d: Decision; tab: string }) {
  const { patch, user, data, toast, project } = useApp()
  const hasPlan = project.agentSessions?.some(
    (s) => s.trialId === t.id && s.candidates.some((c) => c.decisionId === d.id),
  )
  const editable = d.status === 'draft'
  const [focus, pin] = useState<Evidence | undefined>(d.evidence[0]),
    [action, ask] = useState(''),
    [errors, show] = useState<string[]>([])
  const latest = data.reviews.find(
    (r) => r.decisionId === d.id && r.action === 'changes' && r.revision === d.revision - 1,
  )
  const set = (p: Partial<Content>) => {
    if (editable) {
      patch(d.id, { ...p, author: user })
      show([])
    }
  }
  const tabLink = (s: string) => urlD(d.id, s)
  function doIt() {
    if (action === 'submit') {
      const issues = validateDecision(d)
      if (issues.length) {
        show(issues)
        ask('')
        return
      }
      patch(d.id, {
        status: 'review',
        author: user,
        history: [
          ...d.history,
          { revision: d.revision, content: content(d), author: user, submitted: now() },
        ],
      })
      nav(tabLink('review'))
      toast('Submitted for local review')
    } else {
      patch(d.id, { status: 'draft', author: user, revision: d.revision + 1 })
      nav(tabLink('rule'))
      toast('New draft created')
    }
    ask('')
  }
  function link(batch: Evidence[]) {
    const combined = mergeQuotes(d.evidence, batch)
    if (combined.length === d.evidence.length) return toast('This text is already linked.')
    set({ evidence: combined })
    pin(batch[0])
    toast('Evidence linked')
  }
  function draftFrom(c: Content, e: Evidence) {
    const ev = [e]
    if (!e.aiSource && t.id === 'bgb' && ['teae', 'followup'].includes(e.sectionId)) {
      const other = t.sections.find((s) => s.id === (e.sectionId === 'teae' ? 'followup' : 'teae'))
      if (other) ev.push({ sectionId: other.id, quote: other.text })
    }
    set({ ...c, evidence: ev, questions: [] })
    pin(e)
    toast(e.aiSource ? 'AI draft applied' : 'Template applied')
  }
  function removeEvidence(index: number) {
    // Never let a shifted array position silently attribute an AI question to a different passage.
    const questions = d.questions.map((q) => {
      const source = q.aiSource
      if (!source || source.evidenceIndex === null || source.evidenceIndex < index) return q
      const evidenceIndex = source.evidenceIndex === index ? null : source.evidenceIndex - 1
      return { ...q, aiSource: { ...source, evidenceIndex } }
    })
    set({ evidence: d.evidence.filter((_, i) => i !== index), questions })
    if (d.questions.some((q) => q.aiSource?.evidenceIndex === index))
      toast('Relink affected AI questions before review.')
    pin(undefined)
  }
  const items = [
    ['rule', 'Decision'],
    ['questions', 'Questions'],
    ['review', 'Review'],
    ['history', 'Versions'],
  ]
  return (
    <>
      <div className="editor-top">
        <div className="editor-title">
          <button
            className="icon"
            title={tab === 'questions' ? 'All questions' : 'Back to list'}
            onClick={() =>
              nav(tab === 'review' ? 'reviews' : tab === 'questions' ? 'questions' : 'decisions')
            }
          >
            <ArrowLeft />
          </button>
          <div>
            <div className="title-with-badge">
              <h1>{d.title || 'Untitled decision'}</h1>
              <Badge s={d.status} />
            </div>
            <small>
              <button
                className="link"
                onClick={() => nav('trial/' + t.id)}
                title="Open question builder"
              >
                {t.name}
              </button>{' '}
              · Revision {d.revision} · {d.author}
              {hasPlan && (
                <>
                  {' · '}
                  <a className="link" href={'#agent/' + t.id + '/plan'}>Back to agent plan</a>
                </>
              )}
            </small>
          </div>
        </div>
        {editable ? (
          <button
            className="btn brandbtn"
            onClick={() => {
              const e = validateDecision(d)
              show(e)
              if (!e.length) ask('submit')
            }}
          >
            <Send />
            Submit for review
          </button>
        ) : d.status === 'review' ? (
          <button className="btn" onClick={() => ask('revise')}>
            <Pencil />
            Revise
          </button>
        ) : (
          <button className="btn brandbtn" onClick={() => ask('revise')}>
            <Pencil />
            Create revision
          </button>
        )}
      </div>
      <div className="tabs edit-tabs">
        {items.map(([k, v]) => (
          <a key={k} className={tab === k ? 'on' : ''} href={'#' + tabLink(k)}>
            {v}
            {k === 'questions' && <span>{d.questions.length}</span>}
            {k === 'history' && <span>{d.history.length}</span>}
          </a>
        ))}
      </div>
      {d.intake && <SubmissionDetails decision={d} />}
      {errors.length > 0 && (
        <div className="warning validation" role="alert">
          <div className="between">
            <b>Complete these items before review</b>
            <button className="icon" onClick={() => show([])}>
              <X />
            </button>
          </div>
          {errors.map((s, i) => (
            <div key={i}>{s}</div>
          ))}
        </div>
      )}
      {latest && d.status === 'draft' && (
        <div className="warning validation">Review request · {latest.note}</div>
      )}
      {tab === 'rule' ? (
        <div className="editor-layout">
          <Sources
            t={t}
            d={d}
            link={editable ? link : undefined}
            focus={focus}
            draftFrom={editable ? draftFrom : undefined}
          />
          <section className="panel block rule-editor">
            <div className="between">
              <h2>Statistical decision</h2>
              <span className="muted mini">{editable ? 'Editing' : 'Read-only'}</span>
            </div>
            <fieldset disabled={!editable} className="stack">
              <label>
                Decision title
                <AutoText
                  rows={1}
                  value={d.title}
                  onChange={(e) => set({ title: e.target.value })}
                  placeholder="What decision is being made?"
                />
              </label>
              <label>
                Category
                <select value={d.category} onChange={(e) => set({ category: e.target.value })}>
                  {cats.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <FoldText
                label="Decision rule"
                rows={3}
                value={d.rule}
                onChange={(e) => set({ rule: e.target.value })}
                placeholder="State the expected action and any boundary conditions."
              />
              <FoldText
                label="When it applies"
                rows={3}
                value={d.scope}
                onChange={(e) => set({ scope: e.target.value })}
                placeholder="Analysis, population and required inputs"
              />
              <FoldText
                label="Exceptions and missing information"
                rows={2}
                value={d.exceptions}
                onChange={(e) => set({ exceptions: e.target.value })}
                placeholder="What changes the outcome or makes it indeterminate?"
              />
            </fieldset>
            <div className="field">Linked evidence ({d.evidence.length})</div>
            {!d.evidence.length && (
              <p className="hint">Select text in the source and click Link selection.</p>
            )}
            {d.evidence.map((e, i) => {
              const s = t.sections.find((s) => s.id === e.sectionId)
              return (
                <div key={i} className="evidence">
                  <button
                    className="evidence-link"
                    onClick={() => {
                      pin({ ...e })
                      document.querySelector('.sources')?.scrollIntoView({ block: 'nearest' })
                    }}
                  >
                    <Link2 />
                    {s ? s.title + ' · p. ' + s.page : 'PDF p. ' + e.sectionId.replace('page-', '')}
                  </button>
                  {editable && (
                    <button
                      aria-label="Remove evidence"
                      className="icon"
                      onClick={() => removeEvidence(i)}
                    >
                      <X />
                    </button>
                  )}
                  {e.aiSource && (
                    <small title={'Request ' + e.aiSource.id}>
                      AI-assisted {editable ? 'draft' : 'decision'} · {e.aiSource.model}
                    </small>
                  )}
                  <p>{e.quote}</p>
                </div>
              )
            })}
            <div className="modalfoot">
              <button className="btn brandbtn" onClick={() => nav(tabLink('questions'))}>
                {d.questions.length ? 'View questions' : 'Create questions'}
                <ArrowRight />
              </button>
            </div>
          </section>
        </div>
      ) : tab === 'questions' ? (
        <Questions d={d} set={set} editable={editable} />
      ) : tab === 'review' ? (
        <ReviewPanel d={d} t={t} />
      ) : (
        <HistoryPanel d={d} />
      )}
      {action && (
        <Modal
          title={action === 'submit' ? 'Submit for review?' : 'Start a new revision?'}
          close={() => ask('')}
        >
          <p>
            {action === 'submit'
              ? 'This locks revision ' +
                d.revision +
                ' and its ' +
                d.questions.length +
                (d.questions.length === 1 ? ' question' : ' questions') +
                '. Use a different local profile for independent review.'
              : 'Revision ' +
                d.revision +
                ' will remain in version history. This decision stays out of new exports until the updated revision is approved.'}
          </p>
          <div className="modalfoot">
            <button className="btn" onClick={() => ask('')}>
              Cancel
            </button>
            <button className="btn brandbtn" onClick={doIt}>
              {action === 'submit' ? 'Confirm submission' : 'Start revision'}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
