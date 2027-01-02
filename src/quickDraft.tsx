import { useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  ArrowLeft,
  ArrowUpRight,
  Check,
  ClipboardPaste,
  FilePenLine,
  Lightbulb,
  ListChecks,
  Plus,
  Send,
  X,
  BookOpen,
  Search,
  Quote,
} from 'lucide-react'
import { AIAction } from './ai'
import { DifficultySelect } from './DifficultySelect'
import { cats, content, ErrorBox, Modal, nav, urlD, newDecision, now, uid, useApp } from './core'
import { DecisionMatching, usePlacement } from './DecisionMatching'
import { placeDraft, type Choice } from './placement'
import { validateDecision } from './domain'
import { scoringVersion } from './scoringVersion'
import { topicCategory, type MapTopic } from './studyCoverage'
import { DesignElementFields } from './DesignElementFields'
import { AutoText } from './AutoText'
import { FoldSection, FoldText } from './FoldSection'
import { ReadingView } from './ReadingView'
import { CriticButton } from './CriticAgent'
import { quickParse, parseRubric, answerGrid, assignmentCriterion } from './quickParse'
import {
  dapaPassages,
  defaultDifficulty,
  difficultyLabel,
  exampleIdea,
  findPassages,
  fromComposition,
  sectionName,
  singleLine,
  sourceTopics,
  workedExample,
  type Difficulty,
} from './authoring'
import type { Content, Criterion, Decision, Evidence, Question, Trial } from './types'
import './quickDraft.css'

type Props = {
  trial: Trial
  topic?: MapTopic
  evidence: Evidence[]
  add: (es: Evidence[]) => void
  remove: (index: number) => void
  locate: (e: Evidence) => void
  manual: () => void
}
export type Stage = {
  choice?: Choice
  draft: Content
  origin: string
  warnings: string[]
  difficulty?: Difficulty
}
const sample =
  'Category: Analysis populations\nQuestion: Which group is used for the primary analysis after a dosing error?\nAnswer: Use the group assigned at randomization.\nRubric:\nHigh: Identifies the randomized group.\nMedium: Explains why actual exposure does not change the assignment.'
const sampleIdea =
  'How does a dosing error affect the primary analysis group? Ask for the rule and its source.'
const weights = { High: 3, Medium: 2, Low: 1 }
const dims = ['Inputs used', 'Method', 'Calculated value']
export function DraftReview({
  trial,
  stage,
  change,
  close,
  done,
}: {
  trial: Trial
  stage: Stage
  change: (s: Stage) => void
  close: () => void
  done: (saved: Decision) => void
}) {
  const { project, user, create, ds, toast, patch: updateDecision } = useApp()
  const { draft, origin, warnings } = stage
  const q = draft.questions[0]
  const [err, show] = useState<string[]>([])
  const [grid, setGrid] = useState(() => answerGrid(q.referenceAnswer || ''))
  const [generated, setGenerated] = useState(() =>
    grid ? parseRubric(q.referenceAnswer || '').criteria : [],
  )
  const [cellLinks] = useState(() =>
    generated.map((c, i) => (c.text === q.criteria[i]?.text ? q.criteria[i].id : null)),
  )
  const [confirm, ask] = useState<Decision>()
  const match = usePlacement(draft, trial.id, stage.choice, (choice) => {
    show([])
    change({ ...stage, choice })
  })
  const [bulk, type] = useState('')
  const [notice, notify] = useState('')
  const extra = useRef<HTMLDetailsElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const submitGuard = useRef(false)
  const patch = (v: Partial<Content>) => {
    show([])
    change({ ...stage, draft: { ...draft, ...v } })
  }
  const update = (v: Partial<Question>) => patch({ questions: [{ ...q, ...v }] })
  const criteria = (rows: Criterion[]) => update({ criteria: rows })
  const edit = (i: number, v: Partial<Criterion>) =>
    criteria(q.criteria.map((c, k) => (i === k ? { ...c, ...v } : c)))
  const points = q.criteria.reduce(
    (v, c) => v + (c.scoring === 'Add' ? weights[c.importance] : 0),
    0,
  )
  const derive = q.kind === 'derivation_required'
  function editAssignment(row: number, col: number, value: string) {
    if (!grid) return
    const rows = grid.rows.map((r, i) => (i === row ? r.map((v, j) => (j === col ? value : v)) : r))
    const answer = rows.map((r) => r.join('\t')).join('\n')
    const i = (row - 1) * 2 + grid.editable.indexOf(col)
    const nextText = assignmentCriterion(
      rows[row][grid.patient],
      value,
      grid.editable[0] === col ? 'efficacy' : 'safety',
    )
    const linked = q.criteria.find((c) => c.id === cellLinks[i])
    const canSync = linked?.scoring === 'Add' && generated[i]?.text === linked.text
    if (canSync) setGenerated(generated.map((c, k) => (k === i ? { ...c, text: nextText } : c)))
    setGrid({ ...grid, rows })
    patch({
      ...(draft.rule === q.referenceAnswer ? { rule: answer } : {}),
      questions: [
        {
          ...q,
          referenceAnswer: answer,
          criteria: q.criteria.map((c) =>
            canSync && linked.id === c.id ? { ...c, text: nextText } : c,
          ),
        },
      ],
    })
  }
  function save(next: Decision) {
    if (submitGuard.current) return
    submitGuard.current = true
    if (match.primary) {
      updateDecision(next.id, next)
      nav(urlD(next.id, next.status === 'review' ? 'review' : 'questions/' + q.id))
    } else create(next)
    done(next)
    toast(
      next.status === 'review'
        ? 'Submitted for local review'
        : match.primary
          ? 'Question added to ' + next.title
          : 'Draft created. Continue editing in Questions.',
    )
  }
  function commit(submit: boolean) {
    if (submitGuard.current) return
    try {
      if (!match.choice) throw Error('Choose where to save this question in Decision matching.')
      const caption = singleLine(q.prompt).slice(0, 96)
      const working = placeDraft(
        {
          ...newDecision(trial, project, user),
          ...draft,
          title: draft.title.trim() || caption,
          questions: [{ ...q, label: q.label.trim() || caption }],
        },
        ds,
        match.choice,
        match.placement,
      )
      if (submit) {
        const issues = validateDecision(working)
        if (grid?.rows.slice(1).some((row) => grid.editable.some((j) => !row[j].trim())))
          issues.push('Complete the missing assignment in the answer table.')
        if (issues.length) {
          if (extra.current) extra.current.open = true
          throw Error(issues.join(' '))
        }
        ask({
          ...working,
          status: 'review',
          history: [
            ...working.history,
            {
              revision: working.revision,
              content: content(working),
              author: user,
              submitted: now(),
            },
          ],
        })
      } else if (
        match.primary &&
        (match.primary.status !== 'draft' || match.choice.kind === 'extend')
      ) {
        ask(working)
      } else save(working)
    } catch (err) {
      show([err instanceof Error ? err.message : 'Check the selected decision.'])
      panel.current?.closest('dialog')?.scrollTo(0, 0)
    }
  }
  return (
    <Modal wide title="Review question and rubric" close={close}>
      <div ref={panel} className="stack draft-review">
        <div className="between">
          <b className="draft-origin">
            {origin}{stage.difficulty && ' · ' + difficultyLabel(stage.difficulty)}
          </b>
          <small>Unsaved preview</small>
          <ReadingView q={q} />
          <CriticButton trial={trial} content={draft} question={q} difficulty={stage.difficulty} />
        </div>
        {warnings.length > 0 && (
          <div className="warning">
            {warnings.map((w) => (
              <div key={w}>{w}</div>
            ))}
          </div>
        )}
        <ErrorBox error={err.join(' ')} />
        <DecisionMatching match={match} draft={draft} />
        <FoldText
          label="Question shown to the agent"
          className="prose-field"
          rows={3}
          value={q.prompt}
          onChange={(e) => update({ prompt: e.target.value })}
        />
        <FoldSection
          className="draft-disclosure"
          heading="Reference answer · private"
          initialOpen={!!q.referenceAnswer?.trim()}
          preview={q.referenceAnswer}
        >
          {grid ? (
            <>
              <div className="draft-grid-wrap">
                <table className="draft-grid">
                  <thead>
                    <tr>
                      {grid.rows[0].map((h, j) => (
                        <th key={j}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {grid.rows.slice(1).map((r, i) => (
                      <tr key={i}>
                        {r.map((v, j) => (
                          <td key={j}>
                            {grid.editable.includes(j) ? (
                              <input
                                value={v}
                                aria-label={grid.rows[0][j] + ' row ' + (i + 1)}
                                onChange={(e) => editAssignment(i + 1, j, e.target.value)}
                              />
                            ) : (
                              v
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <small>
                {cellLinks.length === (grid.rows.length - 1) * 2 &&
                cellLinks.every(
                  (id, i) =>
                    id && q.criteria.some((c) => c.id === id && c.scoring === 'Add' && c.text === generated[i].text),
                )
                  ? 'Editing an assignment updates its scoring criterion.'
                  : 'Check edited or custom scoring rows separately.'}
              </small>
            </>
          ) : (
            <AutoText
              className="prose-field"
              rows={3}
              aria-label="Reference answer"
              placeholder="Optional. The criteria below can serve as the answer key."
              value={q.referenceAnswer || ''}
              onChange={(e) =>
                patch({
                  ...(draft.rule === q.referenceAnswer ? { rule: e.target.value } : {}),
                  questions: [{ ...q, referenceAnswer: e.target.value }],
                })
              }
            />
          )}
        </FoldSection>
        <FoldSection
          className="draft-rubric fold-rubric"
          headingTag="h3"
          heading={
            <>
              <span>Answer key &amp; rubric ({q.criteria.length})</span>
              <b>
                {points} {points === 1 ? 'point' : 'points'}
              </b>
            </>
          }
          preview={q.criteria[0]?.text || 'No criteria yet.'}
        >
          <p className="hint">
            Private scoring criteria. High, Medium and Low are worth 3, 2 and 1 points.
            {scoringVersion() === '2' &&
              ' Add sets the maximum and earns points on pass. Deduct subtracts points on fail.'}
          </p>
          {q.criteria.map((c, i) => (
            <div className="draft-row" key={c.id}>
              <span>{i + 1}</span>
              <div>
                <AutoText
                  aria-label={'Criterion ' + (i + 1)}
                  rows={2}
                  value={c.text}
                  placeholder={c.scoring === 'Deduct'
                    ? 'Describe the specific error that triggers this penalty'
                    : 'Describe one checkable part of the answer'}
                  onChange={(e) => edit(i, { text: e.target.value })}
                />
                {derive && (
                  <select
                    aria-label={'Dimension ' + (i + 1)}
                    value={c.dimension}
                    onChange={(e) => edit(i, { dimension: e.target.value })}
                  >
                    <option value="" disabled>
                      Choose dimension
                    </option>
                    {dims.map((d) => (
                      <option key={d}>{d}</option>
                    ))}
                  </select>
                )}
                {scoringVersion() === '2' ? (
                  <select
                    aria-label={'Scoring ' + (i + 1)}
                    value={c.scoring}
                    onChange={(e) => edit(i, { scoring: e.target.value as Criterion['scoring'] })}
                  >
                    <option>Add</option>
                    <option>Deduct</option>
                  </select>
                ) : c.scoring === 'Deduct' && (
                  <button className="link" onClick={() => edit(i, { scoring: 'Add' })}>
                    Deduct is unsupported · convert to Add
                  </button>
                )}
              </div>
              <select
                aria-label={'Weight ' + (i + 1)}
                value={c.importance}
                onChange={(e) => edit(i, { importance: e.target.value as Criterion['importance'] })}
              >
                {Object.keys(weights).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              <button
                className="icon"
                aria-label={'Remove criterion ' + (i + 1)}
                onClick={() => criteria(q.criteria.filter((a) => a.id !== c.id))}
              >
                <X />
              </button>
            </div>
          ))}
          <div className="between draft-tools">
            <button
              className="link"
              onClick={() =>
                criteria([
                  ...q.criteria,
                  {
                    id: uid(),
                    text: '',
                    importance: 'Medium',
                    scoring: 'Add',
                    dimension: derive ? dims[0] : '',
                  },
                ])
              }
            >
              <Plus /> Add criterion
            </button>
            {!!q.criteria.length && (
              <select
                value=""
                aria-label="Set all weights"
                onChange={(e) =>
                  criteria(
                    q.criteria.map((c) => ({
                      ...c,
                      importance: e.target.value as Criterion['importance'],
                    })),
                  )
                }
              >
                <option value="" disabled>
                  Set all weights
                </option>
                {Object.keys(weights).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            )}
          </div>
          <details className="draft-disclosure">
            <summary>Paste more criteria or an answer table</summary>
            <AutoText
              rows={3}
              aria-label="Paste more criteria"
              value={bulk}
              onChange={(e) => type(e.target.value)}
              placeholder="Paste one criterion per line or a table from a spreadsheet."
            />
            <button
              className="link"
              disabled={!bulk.trim()}
              onClick={() => {
                const res = parseRubric(bulk)
                if (!res.criteria.length) {
                  notify('No criteria found. Paste one per line.')
                  return
                }
                criteria([
                  ...q.criteria,
                  ...res.criteria.map((c) => (derive ? c : { ...c, dimension: '' })),
                ])
                notify(res.warnings.join(' '))
                type('')
              }}
            >
              <Plus /> Append rows
            </button>
            {notice && <p className="hint">{notice}</p>}
          </details>
        </FoldSection>
        <div className="draft-sources">
          <h3>Check the source · {draft.evidence.length}</h3>
          {!draft.evidence.length && (
            <p className="hint">
              Save a draft to link evidence in Decision, or go back and select passages before
              structuring again.
            </p>
          )}
          {draft.evidence.map((e, i) => (
            <details key={i}>
              <summary>
                {sectionName(trial, e.sectionId)} · {singleLine(e.quote).slice(0, 65)}
                {e.quote.length > 65 ? '…' : ''}
              </summary>
              <blockquote>{e.quote}</blockquote>
            </details>
          ))}
        </div>
        <details
          ref={extra}
          className="draft-disclosure"
          open={
            !match.primary && (!draft.rule || !draft.scope || draft.category === 'Other')
              ? true
              : undefined
          }
        >
          <summary>
            {match.primary ? 'Question settings & proposed rule' : 'Decision details'} ·{' '}
            {draft.category}
          </summary>
          {match.primary && (
            <p className="hint">
              The selected decision keeps its own title, category, rule and scope. This proposal is
              used for comparison and only saved if you choose Create new. Question fields below
              still apply.
            </p>
          )}
          <div className="stack">
            <label>
              Decision title
              <AutoText
                rows={1}
                value={draft.title}
                onChange={(e) => patch({ title: e.target.value })}
              />
            </label>
            <label>
              Category
              <select value={draft.category} onChange={(e) => patch({ category: e.target.value })}>
                {cats.map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <FoldText
              label="Decision rule"
              rows={3}
              value={draft.rule}
              onChange={(e) => patch({ rule: e.target.value })}
            />
            <FoldText
              label="When it applies"
              rows={2}
              value={draft.scope}
              onChange={(e) => patch({ scope: e.target.value })}
            />
            <FoldText
              label="Exceptions and missing information"
              rows={2}
              value={draft.exceptions}
              onChange={(e) => patch({ exceptions: e.target.value })}
            />
            <label>
              Question label
              <AutoText
                rows={1}
                value={q.label}
                onChange={(e) => update({ label: e.target.value })}
              />
            </label>
            <label>
              Type
              <select
                value={q.kind}
                onChange={(e) => {
                  const kind = e.target.value as Question['kind']
                  update({
                    kind,
                    criteria: q.criteria.map((c) => ({
                      ...c,
                      dimension: kind === 'extraction_only' ? '' : c.dimension,
                    })),
                  })
                }}
              >
                <option value="extraction_only">Extraction only</option>
                <option value="derivation_required">Derivation with R</option>
              </select>
            </label>
            <DesignElementFields
              key={q.id}
              category={draft.category}
              element={q.element}
              onChange={(element) => update({ element })}
            />
          </div>
        </details>
        <div className="modalfoot">
          <button className="link" onClick={close}>
            <ArrowLeft /> Back
          </button>
          {match.ordered.length > 0 && (
            <button
              type="button"
              className="placement-jump"
              title={match.primary?.title || 'Review decision matching'}
              onClick={() =>
                panel.current?.querySelector('.match-card')?.scrollIntoView({ block: 'start' })
              }
            >
              {match.exact
                ? 'Duplicate prompt'
                : match.primary
                  ? 'To · ' + match.primary.title
                  : match.choice
                    ? 'New decision'
                    : 'Choose decision'}
            </button>
          )}
          <button disabled={!!match.exact} className="btn" onClick={() => commit(false)}>
            Save draft
          </button>
          <button disabled={!!match.exact} className="btn brandbtn" onClick={() => commit(true)}>
            <Send /> Submit for review
          </button>
        </div>
        {confirm && (
          <Modal
            title={
              confirm.status === 'review'
                ? 'Submit for review?'
                : match.primary?.status === 'draft'
                  ? 'Extend this rule?'
                  : 'Start a new revision?'
            }
            close={() => ask(undefined)}
          >
            <b>{confirm.title}</b>
            <p className="pad">
              {confirm.status === 'review' ? 'Lock' : 'Save'} revision {confirm.revision} with{' '}
              {confirm.questions.length} {confirm.questions.length === 1 ? 'question' : 'questions'}{' '}
              and {confirm.questions.reduce((n, item) => n + item.criteria.length, 0)} criteria.{' '}
              {confirm.status === 'review'
                ? 'All questions in this decision will be submitted for independent local review.'
                : ''}
            </p>
            {match.primary && match.primary.status !== 'draft' && (
              <p className="warning">
                Version {match.primary.revision} will remain in history.{' '}
                {match.primary.status === 'approved'
                  ? 'The decision will no longer be eligible for export until the new revision is approved.'
                  : match.primary.status === 'review'
                    ? 'The active review will end.'
                    : 'The previous feedback is preserved.'}
              </p>
            )}
            {match.choice?.extension && (
              <p>
                Added to {match.choice.extension.field} · {match.choice.extension.text}
              </p>
            )}
            <div className="modalfoot">
              <button className="btn" onClick={() => ask(undefined)}>
                Cancel
              </button>
              <button className="btn brandbtn" onClick={() => save(confirm)}>
                {confirm.status === 'review'
                  ? 'Confirm submission'
                  : match.primary?.status === 'draft'
                    ? 'Confirm extension'
                    : 'Create revision'}
              </button>
            </div>
          </Modal>
        )}
      </div>
    </Modal>
  )
}

export function QuickDraft({ trial: t, topic, evidence, add, remove, locate, manual }: Props) {
  const { project } = useApp()
  const storageKey = 'quick:' + project.id + ':' + t.id + (topic ? ':' + topic.id : '')
  const [mode, select] = useState<'idea' | 'paste' | 'manual'>('idea')
  const [texts, write] = useState(() => {
    const empty = { idea: '', paste: '', difficulty: defaultDifficulty }
    try {
      const raw = JSON.parse(sessionStorage.getItem(storageKey) || 'null')
      if (!raw) return empty
      const difficulty: Difficulty = raw.difficulty === 'hard' ? 'hard' : 'standard'
      return { idea: String(raw.idea || ''), paste: String(raw.paste || ''), difficulty }
    } catch {
      return empty
    }
  })
  const [preview, stage] = useState<Stage>()
  const [visible, open] = useState(false)
  const [error, bad] = useState('')
  const [candidates, show] = useState<Evidence[]>([])
  const example = useMemo(() => dapaPassages(t), [t])
  const topics = useMemo(() => sourceTopics(t), [t])
  const paste = mode === 'paste'
  const difficulty = paste ? 'standard' : texts.difficulty
  const text = paste ? texts.paste : texts.idea
  const remember = (next: typeof texts) => {
    write(next)
    bad('')
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      /* In-memory editing still works. */
    }
  }
  const setText = (v: string) => {
    remember({ ...texts, [mode]: v })
    show([])
  }
  const load = (draft: Content, origin: string, warnings: string[] = [], level?: Difficulty) => {
    stage({ draft, origin, warnings, difficulty: level })
    bad('')
    open(true)
  }
  const local = () => {
    const { title, rule, category, scope, exceptions, answer, question, warnings } =
      quickParse(text)
    if (answer) question.referenceAnswer = answer
    const limits =
      scope ||
      (evidence.length
        ? t.name + ' · ' + [...new Set(evidence.map((e) => sectionName(t, e.sectionId)))].join(', ')
        : '')
    if (!scope && limits)
      warnings.push('Scope uses the selected source locations. Check when the rule applies.')
    load(
      {
        title,
        rule,
        category,
        scope: limits,
        exceptions,
        evidence,
        questions: [question],
      },
      'Local import',
      warnings,
    )
  }
  const total = evidence.reduce((n, e) => n + e.quote.length, 0)
  const over = total > 40000 || evidence.length > 80 || text.length > 16000
  const canGenerate = !!text.trim() && !!evidence.length && !over
  return (
    <section className="panel quick-panel">
      <div className="between">
        <h2>New question</h2>
        {preview && (
          <button
            className="link"
            onClick={() => {
              if (preview.origin === 'Local import' || preview.origin === 'Manual draft')
                stage({ ...preview, draft: { ...preview.draft, evidence } })
              open(true)
            }}
          >
            Resume preview <ArrowRight />
          </button>
        )}
      </div>
      {topic && (
        <div className="map-draft-hint">
          <b>{topic.label}</b>
          <p>{topic.hint}</p>
          {mode === 'idea' && !text && (
            <button className="link" onClick={() => setText(topic.hint)}>
              Use as idea <ArrowRight />
            </button>
          )}
        </div>
      )}
      <div className="segments quick-tabs">
        <button
          aria-pressed={mode === 'idea'}
          className={mode === 'idea' ? 'selected' : ''}
          onClick={() => {
            select('idea')
            bad('')
            show([])
          }}
        >
          <Lightbulb /> Idea
        </button>
        <button
          aria-pressed={paste}
          className={paste ? 'selected' : ''}
          onClick={() => {
            select('paste')
            bad('')
            show([])
          }}
        >
          <ClipboardPaste /> Paste
        </button>
        <button
          aria-pressed={mode === 'manual'}
          className={mode === 'manual' ? 'selected' : ''}
          onClick={() => {
            select('manual')
            bad('')
            show([])
          }}
        >
          <FilePenLine /> Manual
        </button>
      </div>
      {mode === 'manual' ? (
        <p className="hint">
          Write a question and choose its decision before saving. For a blank decision, templates or
          intake JSON, use the full editor.
        </p>
      ) : (
        <>
          <label>
            {paste ? 'Paste one question and its scoring notes' : 'What do you want to test?'}
            <textarea
              aria-label={paste ? 'Pasted material' : 'Question idea'}
              rows={paste ? 7 : 4}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={
                paste
                  ? 'Question, answer and rubric from a chat, document or spreadsheet…'
                  : example.length
                    ? exampleIdea
                    : sampleIdea
              }
            />
          </label>
          <div className="between quick-sample">
            {paste ? (
              <small>Markdown, plain text or a table</small>
            ) : (
              <small>Write in English or Chinese</small>
            )}
            {!text && (
              <button
                className="link"
                onClick={() => {
                  setText(paste ? sample : example.length ? exampleIdea : sampleIdea)
                  if (example.length && !evidence.length) {
                    add(example)
                    locate(example[0])
                  }
                }}
              >
                Try sample
              </button>
            )}
          </div>
        </>
      )}
      {mode === 'idea' && topics.length > 0 && !text && (
        <details className="quick-topics">
          <summary>Explore topics in this document</summary>
          <p>
            Choose a heading to try a question idea. Check the excerpt and add any continuation
            before drafting.
          </p>
          {topics.map((topic) => (
            <button
              key={topic.label}
              onClick={() => {
                setText(topic.idea)
                add([topic.evidence])
                locate(topic.evidence)
              }}
            >
              {topic.label}
              <small>p. {t.sections.find((s) => s.id === topic.evidence.sectionId)?.page}</small>
            </button>
          ))}
        </details>
      )}
      <div className="quick-links">
        <div className="between">
          <b>
            <Quote /> Evidence · {evidence.length}
          </b>
          {mode !== 'manual' && text.trim() && (
            <button
              className="link"
              onClick={() => {
                const found = findPassages(t.sections, text)
                show(found)
                bad(
                  found.length
                    ? ''
                    : 'No keyword matches. Select a passage directly in the source.',
                )
              }}
            >
              <Search /> Find passages
            </button>
          )}
        </div>
        {example.length > 0 &&
          mode !== 'manual' &&
          text.trim() &&
          /safety|安全/i.test(text) &&
          evidence.length > 0 &&
          !evidence.some(
            (e) => e.sectionId === example[2].sectionId && /incorrect treatment/i.test(e.quote),
          ) &&
          /incorrect|wrong|dosing error|both|placebo|错药|用药错误|用错/i.test(text) && (
            <div className="warning">
              The dosing error rule continues on page{' '}
              {sectionName(t, example[2].sectionId).replace(/^Page /i, '')}.{' '}
              <button
                className="link"
                onClick={() => {
                  add(example.slice(1))
                  locate(example[2])
                }}
              >
                Add safety evidence
              </button>
            </div>
          )}
        {!evidence.length && (
          <p className="hint">
            Highlight text in the source to attach it. Add multiple passages when a rule continues
            on the next page.
          </p>
        )}
        {evidence.map((e, i) => (
          <div className="quick-quote" key={i}>
            <button title={e.quote} onClick={() => locate(e)}>
              <b>{sectionName(t, e.sectionId)}</b>
              <span>{singleLine(e.quote).slice(0, 130)}</span>
            </button>
            <button
              className="icon"
              aria-label={'Remove excerpt ' + (i + 1)}
              onClick={() => remove(i)}
            >
              <X />
            </button>
          </div>
        ))}
        {!!candidates.length && (
          <div className="quick-candidates">
            <div className="between">
              <small>Keyword matches · check before adding</small>
              <button className="link" onClick={() => show([])}>
                Hide
              </button>
            </div>
            {candidates.map((e) => (
              <div className="quick-quote" key={e.sectionId}>
                <button onClick={() => locate(e)}>
                  <b>{sectionName(t, e.sectionId)}</b>
                  <span>{singleLine(e.quote).slice(0, 140)}</span>
                </button>
                <button
                  className="link"
                  disabled={evidence.some(
                    (a) => a.sectionId === e.sectionId && a.quote === e.quote,
                  )}
                  onClick={() => add([e])}
                >
                  <Plus /> Add
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
      <ErrorBox error={error} />
      {over && mode !== 'manual' && (
        <p className="warning">
          For AI, use up to 16,000 input characters and 80 excerpts totaling 40,000 characters.
        </p>
      )}
      {mode === 'idea' && (
        <DifficultySelect
          value={difficulty}
          onChange={(level) => remember({ ...texts, difficulty: level })}
        />
      )}
      <div className="actions quick-actions">
        {mode === 'manual' ? (
          <>
            <button
              className="btn brandbtn"
              onClick={() => {
                const { question } = quickParse('')
                if (topic) question.element = topic.name
                load(
                  {
                    title: '',
                    category: topic ? topicCategory(topic) : 'Other',
                    scope: '',
                    rule: '',
                    exceptions: '',
                    evidence,
                    questions: [question],
                  },
                  'Manual draft',
                )
              }}
            >
              Write question <ArrowRight />
            </button>
            <button className="btn" onClick={manual}>
              Open full editor
            </button>
          </>
        ) : (
          <>
            {paste && (
              <button className="btn brandbtn" disabled={!text.trim()} onClick={local}>
                <ListChecks /> Structure locally
              </button>
            )}
            <AIAction
              key={mode + difficulty}
              operation="compose"
              className={paste ? 'btn' : 'btn brandbtn'}
              label={paste ? 'Use AI' : 'Draft with AI'}
              payload={{
                mode,
                text,
                evidence: evidence.map((e) => e.quote),
                difficulty,
              }}
              disabled={!canGenerate}
              reason={
                canGenerate
                  ? 'Inspect the request before sending'
                  : 'Add your text and supporting evidence'
              }
              onResult={({ value, receipt }) => {
                try {
                  if (!value.drafts?.[0]) {
                    bad(value.missing || 'Add more supporting evidence.')
                    return
                  }
                  load(
                    fromComposition(value.drafts[0], evidence, receipt),
                    'AI draft · ' + receipt.model,
                    [],
                    difficulty,
                  )
                } catch (e) {
                  bad(e instanceof Error ? e.message : 'Check the selected text and try again.')
                }
              }}
            />
          </>
        )}
      </div>
      {mode !== 'manual' && (
        <small>
          {paste
            ? 'Local structuring works offline.'
            : 'AI drafts the question and scoring criteria together.'}{' '}
          Review before sending any AI request.
        </small>
      )}
      {example.length > 0 && (
        <div className="quick-example">
          <b>
            <BookOpen /> DAPA-HF walkthrough
          </b>
          <p>Compare dosing errors for two patients using sections 2.1.1 and 2.1.2.</p>
          <div className="actions">
            <button
              className="link"
              onClick={() => {
                add(example)
                locate(example[0])
              }}
            >
              <Check /> Link both sections
            </button>
            <button
              className="link"
              onClick={() => {
                locate(example[0])
                load(workedExample(example), 'Worked example · local')
              }}
            >
              View worked example <ArrowUpRight />
            </button>
          </div>
        </div>
      )}
      {visible && preview && (
        <DraftReview
          trial={t}
          stage={preview}
          change={stage}
          close={() => open(false)}
          done={() => {
            try {
              sessionStorage.removeItem(storageKey)
            } catch {
              /* optional tab storage */
            }
          }}
        />
      )}
    </section>
  )
}
