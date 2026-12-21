import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  Maximize2,
  Plus,
} from 'lucide-react'
import { Badge, Empty, Modal, PageTitle, nav, urlD, useApp } from './core'
import { TrialSelect, listPath, questionPath } from './ListViews'
import {
  mapCells,
  mapStages,
  mapTopics,
  studyCoverage,
  type MapItem,
  type MapStage,
  type TopicId,
} from './studyCoverage'
import type { Trial } from './types'
import { findings } from './agentSession'
import './studyMap.css'

type Selection = { trial: string; topic: TopicId | 'all' }
const count = (n: number) => n + (n === 1 ? ' question' : ' questions')
const nameOf = (topic: Selection['topic']) =>
  mapTopics.find((t) => t.id === topic)?.label ?? 'All topics'

function Item({ item, trial }: { item: MapItem; trial: string }) {
  const { d, q, topic, detail, reportId } = item
  const review = d.status === 'review' || d.status === 'changes'
  return (
    <article className="map-item">
      <div>
        <small>
          {trial} · {d.intake?.promptId || q.label || d.title} · v{d.revision}
        </small>
        <Badge s={d.status} />
      </div>
      <a href={'#' + questionPath(d, q)}>{q.prompt}</a>
      <div>
        <span className={!detail && topic === 'others' ? 'map-check' : ''}>
          {topic === 'others' ? detail || 'Needs classification' : nameOf(topic)}
        </span>
        <div className="actions">
          {d.status === 'draft' && item.needsEvidence && (
            <a className="link" href={'#' + urlD(d.id)}>
              Link evidence <ArrowRight />
            </a>
          )}
          {review && (
            <a className="link" href={'#' + urlD(d.id, 'review') + '/' + q.id}>
              {d.status === 'review' ? 'Review' : 'See feedback'} <ArrowRight />
            </a>
          )}
          {reportId ? (
            <a
              className="link"
              href={'#feedback/' + reportId + '?question=' + encodeURIComponent(q.id)}
            >
              Agent result <ArrowRight />
            </a>
          ) : d.status === 'approved' ? (
            <a className="link" href={'#exports/' + d.trialId}>
              Build &amp; test <ArrowRight />
            </a>
          ) : (
            <a className="link" href={'#' + questionPath(d, q)}>
              Open question <ArrowRight />
            </a>
          )}
        </div>
      </div>
    </article>
  )
}

function CellDetail({
  selection,
  trials,
  stage,
  items,
  close,
}: {
  selection: Selection
  trials: Trial[]
  stage: MapStage
  items: MapItem[]
  close: () => void
}) {
  const trial = trials.find((t) => t.id === selection.trial)
  const topic = mapTopics.find((t) => t.id === selection.topic)
  const names = new Map(trials.map((t) => [t.id, t.name]))
  const [expanded, expand] = useState(false)
  const shown = expanded ? items : items.filter(stage.matches)
  const source = trial ? '#trial/' + trial.id : ''
  const { project } = useApp()
  const session = project.agentSessions?.find((s) => s.trialId === trial?.id)
  const reviewed = session?.plans.find((p) => p.topic === topic?.id)
  return (
    <Modal
      wide
      title={(trial?.name || 'All trials') + ' · ' + nameOf(selection.topic)}
      close={close}
    >
      <div className="map-detail">
        {reviewed && (
          <p className="hint">
            Recorded finding · {findings[reviewed.status]} · {reviewed.author}
          </p>
        )}
        {!!items.length && (
          <div className="map-line" aria-live="polite">
            <b>
              {expanded ? 'All questions' : stage.label} · {shown.length}
            </b>
            {shown.length < items.length && (
              <button className="link" onClick={() => expand(true)}>
                Show all {items.length}
              </button>
            )}
          </div>
        )}
        {!items.length ? (
          <div className="map-gap">
            <b>No questions here yet</b>
            <p>
              {reviewed
                ? 'Reopen the finding to check the evidence or revise the plan.'
                : topic?.hint || 'Choose a passage in the source document to start a question.'}
            </p>
            {topic && !reviewed && (
              <small>Confirm that the topic applies to the trial before adding a question.</small>
            )}
          </div>
        ) : !shown.length ? (
          <p>This selection has {count(items.length)}. None match this filter.</p>
        ) : (
          shown.map((item) => (
            <Item
              key={item.d.id + '/' + item.q.id}
              item={item}
              trial={names.get(item.d.trialId)!}
            />
          ))
        )}
        {trial ? (
          <div className="map-actions">
            {topic && (
              <a className="btn small" href={source}>
                <BookOpen /> Read source
              </a>
            )}
            <a className="btn small" href={source + (topic ? '/topic/' + topic.id : '')}>
              <Plus /> Draft from source
            </a>
            <a
              className="btn brandbtn small"
              href={'#agent/' + trial.id + (topic ? '/' + topic.id : '')}
            >
              Work with Agent <ArrowRight />
            </a>
          </div>
        ) : (
          !items.length && (
            <div className="map-choose">
              {trials.map((t) => (
                <a
                  className="link"
                  key={t.id}
                  href={'#trial/' + t.id + (topic ? '/topic/' + topic.id : '')}
                >
                  {t.name} <ArrowRight />
                </a>
              ))}
            </div>
          )
        )}
      </div>
    </Modal>
  )
}

export function StudyMap({ trialId, focus = false }: { trialId: string; focus?: boolean }) {
  const { data, project, dialog } = useApp()
  const [open, toggle] = useState(() => focus || localStorage.studioMapFolded !== 'true')
  const [stage, setStage] = useState<MapStage>(mapStages[0])
  const [selection, select] = useState<Selection>()
  const [offset, setOffset] = useState(0)
  const panel = useRef<HTMLElement>(null)
  const [width, resize] = useState(850)
  useEffect(() => {
    if (!panel.current) return
    const observer = new ResizeObserver(([entry]) => resize(entry.contentRect.width))
    observer.observe(panel.current)
    return () => observer.disconnect()
  }, [])
  const result = useMemo(
    () => studyCoverage(data, project.id, trialId),
    [data, project.id, trialId],
  )
  const { trials, items, represented, blank } = result
  const cell = useMemo(() => mapCells(items, stage), [items, stage])
  const total = trials.length
  const showTotals = width >= 540 && total > 1
  const size = width < 430 ? 2 : width < 740 ? 3 : Math.min(7, Math.floor((width - 260) / 115))
  const start = Math.floor(Math.min(offset, Math.max(0, total - 1)) / size) * size
  const columns = trials.slice(start, start + size)
  const tested = items.filter((i) => i.reportId).length
  const ready = items.filter((i) => i.d.status === 'approved' && !i.reportId)
  const unclear = items.filter((i) => i.topic === 'others' && !i.detail)
  const view = (trial: string, topic: Selection['topic']) => {
    const { items, shown } = cell(trial, topic)
    const n = shown.length
    const label = (trials.find((t) => t.id === trial)?.name || 'All trials') + ' · ' + nameOf(topic)
    const gap = !items.length
    const summary = !trial || topic === 'all'
    const recorded =
      gap && !summary
        ? project.agentSessions
            ?.find((s) => s.trialId === trial)
            ?.plans.find((p) => p.topic === topic)
        : undefined
    const note = recorded ? ' · Recorded finding · ' + findings[recorded.status] : ''
    return (
      <td key={trial}>
        <button
          className={
            'map-value ' + (summary ? 'map-sum' : gap ? 'map-empty' : 'map-n' + Math.min(n, 3))
          }
          data-trial={trial}
          data-topic={topic}
          aria-label={label + ' · ' + stage.label + ' · ' + count(n) + note}
          aria-haspopup="dialog"
          title={label + ' · ' + (gap ? 'No questions yet' : count(n) + ' in this view') + note}
          onClick={() => select({ trial, topic })}
        >
          {recorded ? (
            <span className="map-finding">
              <FileText size={14} /> Finding
            </span>
          ) : gap && !summary ? (
            <Plus size={15} />
          ) : !n && !summary ? (
            '–'
          ) : (
            n
          )}
        </button>
      </td>
    )
  }
  const route = listPath(project.publicCatalog ? 'public/map' : 'map', trialId)
  const progress =
    represented + ' of ' + total + (total === 1 ? ' trial' : ' trials') + ' with questions'
  if (!total && !focus) return null
  return (
    <>
      {focus && (
        <>
          <a className="link map-back" href={'#' + listPath('home', trialId)}>
            <ArrowLeft /> Overview
          </a>
          <PageTitle
            title="Coverage map"
            description={
              project.publicCatalog
                ? 'Review and test counts reflect this workspace. Public submissions start as local drafts.'
                : 'Explore design topics, review questions and follow the results of agent tests.'
            }
          >
            <TrialSelect
              value={trialId}
              on={(id) => {
                select(undefined)
                setOffset(0)
                nav(listPath(project.publicCatalog ? 'public/map' : 'map', id))
              }}
            />
            <a className="btn" href={'#' + listPath('coverage', trialId)}>
              Decision checks <ArrowUpRight />
            </a>
          </PageTitle>
        </>
      )}
      <section
        ref={panel}
        className={'study-map panel' + (focus ? ' map-full' : '')}
        aria-label="Coverage map"
      >
        {!focus ? (
          <div className="map-line map-head">
            <button
              className="map-fold"
              aria-expanded={open}
              onClick={() => {
                localStorage.studioMapFolded = String(open)
                toggle(!open)
              }}
            >
              <ChevronDown size={17} />
              <h2>Coverage map</h2>
              <span>{progress}</span>
            </button>
            <a className="link" href={'#' + route}>
              <Maximize2 /> Full map
            </a>
          </div>
        ) : !total ? (
          <Empty title="Add a trial to start mapping questions">
            <button className="btn" onClick={() => dialog('trial')}>
              Add trial
            </button>
          </Empty>
        ) : (
          <div className="map-line map-head">
            <h2>{progress}</h2>
            <div className="actions">
              {project.publicCatalog && (
                <a
                  className="link"
                  href="https://xjw1001001.github.io/TrialDesignBench-Studio/#coverage"
                  target="_blank"
                  rel="noreferrer"
                >
                  Public map <ArrowUpRight />
                </a>
              )}
              <a className="link" href={project.publicCatalog ? '#trials/catalog' : '#trials'}>
                <BookOpen /> {project.publicCatalog ? 'Browse source papers' : 'Trial library'}
              </a>
            </div>
          </div>
        )}
        {open && !!total && (
          <>
            <div className="map-line map-toolbar">
              <div className="map-stages" role="group" aria-label="Count questions by stage">
                {mapStages.map((s) => (
                  <button
                    key={s.id}
                    data-stage={s.id}
                    aria-pressed={stage.id === s.id}
                    onClick={() => setStage(s)}
                  >
                    {s.label} <b>{items.filter(s.matches).length}</b>
                  </button>
                ))}
              </div>
              {total > size && (
                <div className="map-pager">
                  <button
                    className="icon"
                    aria-label="Previous trials"
                    disabled={!start}
                    onClick={() => setOffset(Math.max(0, start - size))}
                  >
                    <ChevronLeft />
                  </button>
                  {start + 1}–{start + columns.length} of {total}
                  <button
                    className="icon"
                    aria-label="Next trials"
                    disabled={start + size >= total}
                    onClick={() => setOffset(start + size)}
                  >
                    <ChevronRight />
                  </button>
                </div>
              )}
            </div>
            {stage.id === 'tested' && (
              <p className="map-message" role="status">
                {tested === 0 && 'No verified agent tests in this selection. '}
                Counts saved agent answers scored by a person or model against the current approved
                version. Practice runs and pasted answers are excluded.
              </p>
            )}
            <table aria-label={stage.label + ' by trial and design element'}>
              <thead>
                <tr>
                  <th scope="col">Design element</th>
                  {columns.map((t) => (
                    <th scope="col" key={t.id}>
                      <a href={'#trial/' + t.id} title={'Open source · ' + t.name}>
                        {t.name}
                      </a>
                    </th>
                  ))}
                  {showTotals && <th scope="col">All trials</th>}
                </tr>
              </thead>
              <tbody>
                {mapTopics.map((topic) => (
                  <tr key={topic.id}>
                    <th scope="row">{topic.label}</th>
                    {columns.map((t) => view(t.id, topic.id))}
                    {showTotals && view('', topic.id)}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Total</th>
                  {columns.map((t) => view(t.id, 'all'))}
                  {showTotals && view('', 'all')}
                </tr>
              </tfoot>
            </table>
            <div className="map-line map-key">
              <span>
                Select a count to see questions. <b>+</b> No questions yet
                {project.agentSessions?.some((s) => s.plans.length) &&
                  ' · Finding = a source check with no saved question'}
                {stage.id !== 'all' && ' · – None in this filter'}
              </span>
              <details>
                <summary>How to read the map</summary>
                <p>
                  Each nonempty question counts once under its own design element and the status of
                  its primary decision. Linked decisions add context. Other topics include custom
                  and unclassified elements.
                </p>
                <p>
                  Agent tested is a subset of Approved. Only a scored agent response matching the
                  current version and rubric counts. Repeated ratings count once, regardless of
                  score.
                </p>
                <p>
                  Empty cells are prompts to check the source. Some topics may not apply. Only
                  trials added to this project appear here.
                  {blank ? ' Empty prompts excluded · ' + blank : ''}
                </p>
              </details>
            </div>
          </>
        )}
      </section>
      {selection && (
        <CellDetail
          selection={selection}
          trials={trials}
          stage={stage}
          items={cell(selection.trial, selection.topic).items}
          close={() => select(undefined)}
        />
      )}
      {focus && !!total && (
        <FollowUp trials={trials} items={items} ready={ready} unclear={unclear} trialId={trialId} />
      )}
    </>
  )
}

function FollowUp({
  trials,
  items,
  ready,
  unclear,
  trialId,
}: {
  trials: Trial[]
  items: MapItem[]
  ready: MapItem[]
  unclear: MapItem[]
  trialId: string
}) {
  const [which, pick] = useState('')
  const work = [
    { name: 'Changes requested', group: items.filter((i) => i.d.status === 'changes') },
    { name: 'Awaiting review', group: items.filter((i) => i.d.status === 'review') },
    { name: 'Ready for agent testing', group: ready },
    { name: 'Needs classification', group: unclear },
    {
      name: 'Drafts without linked evidence',
      group: items.filter((i) => i.d.status === 'draft' && i.needsEvidence),
    },
    {
      name: 'Finish drafting for review',
      group: items.filter((i) => i.d.status === 'draft' && !i.needsEvidence),
    },
  ].filter((entry) => entry.group.length)
  const selected = work.find((entry) => entry.name === which)
  const names = new Map(trials.map((t) => [t.id, t.name]))
  const empty = trials.filter((t) => !items.some((i) => i.d.trialId === t.id))
  return (
    <section className="panel map-todo">
      <div className="map-line">
        <h2>Next steps</h2>
        <a className="link" href={'#' + listPath('questions', trialId)}>
          All questions <ArrowRight />
        </a>
      </div>
      {work.map(({ name, group }) => (
        <button key={name} onClick={() => pick(name)}>
          {name} <b>{count(group.length)}</b>
          <ChevronRight size={16} />
        </button>
      ))}
      {empty.map((t) => (
        <a key={t.id} href={'#trial/' + t.id}>
          {t.name} <b>Draft the first question</b>
          <ChevronRight size={16} />
        </a>
      ))}
      {!empty.length && !work.length && (
        <a href="#feedback">
          Inspect saved feedback <ChevronRight size={16} />
        </a>
      )}
      {selected && (
        <Modal
          wide
          title={selected.name + ' · ' + count(selected.group.length)}
          close={() => pick('')}
        >
          {selected.group.map((item) => (
            <Item
              key={item.d.id + '/' + item.q.id}
              item={item}
              trial={names.get(item.d.trialId)!}
            />
          ))}
        </Modal>
      )}
    </section>
  )
}
