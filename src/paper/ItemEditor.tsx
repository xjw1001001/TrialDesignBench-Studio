import { useRef, useState } from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import { AutoText } from '../AutoText'
import { DesignElementFields } from '../DesignElementFields'
import { ErrorBox, Modal, uid } from '../core'
import type { PaperItem, Page } from './types'
import { dimensions, editedCriteria, explicit, isAdd, rubricIssue } from './scoring'
import './itemEditor.css'

type Criterion = PaperItem['criteria'][number]
type Citation = PaperItem['evidence'][number]
type Props = {
  item: PaperItem
  mixed: boolean
  save: (item: PaperItem) => Promise<void>
  close: () => void
  pages: Page[]
}
const emptyCriterion = (dimension: Criterion['dimension']): Criterion => ({
  id: uid(), dimension, importance: 'Medium', text: '', checks: [],
})

function Rubric({
  criteria, derivation, mixed, update,
}: {
  criteria: Criterion[]
  derivation: boolean
  mixed: boolean
  update: (criteria: Criterion[]) => void
}) {
  const missing = dimensions.filter(d => !criteria.some(c => isAdd(c) && c.dimension === d))
  function change(i: number, values: Partial<Criterion>) {
    update(criteria.map((c, k) => i === k ? { ...c, ...values } : c))
  }
  return (
    <div className="stack">
      <p className="hint">
        {mixed ? 'Scoring v2 ·' : 'Add criteria are weighted'} High (3), Medium (2) or Low (1).
        {mixed && ' An Add pass earns points. A Deduct fail removes points once. The minimum score is zero.'}
        {derivation && missing.length > 0 && <strong> Add credit needed for {missing.join(', ')}.</strong>}
      </p>
      {criteria.map((c, i) => (
        <div className="pie-block" key={c.id}>
          <div className="actions">
            <b>Criterion {i + 1}</b>
            {mixed && (
              <select aria-label={'Scoring ' + (i + 1)} value={c.scoring ?? 'Add'}
                onChange={e => change(i, { scoring: e.target.value as Criterion['scoring'] })}>
                <option value="Add">Add</option>
                <option value="Deduct" disabled={!!c.checks.length}>Deduct</option>
              </select>
            )}
            {derivation && (
              <select aria-label={'Dimension ' + (i + 1)} value={c.dimension}
                onChange={e => change(i, { dimension: e.target.value as Criterion['dimension'] })}>
                {dimensions.map(d => <option key={d}>{d}</option>)}
              </select>
            )}
            <select aria-label={'Importance ' + (i + 1)} value={c.importance}
              onChange={e => change(i, { importance: e.target.value as Criterion['importance'] })}>
              {['High', 'Medium', 'Low'].map(weight => <option key={weight}>{weight}</option>)}
            </select>
            <button className="icon danger" aria-label={'Remove criterion ' + (i + 1)}
              onClick={() => update(criteria.filter((_, j) => i !== j))}><Trash2 /></button>
          </div>
          <AutoText aria-label={'Criterion ' + (i + 1)} maxLength={16000}
            value={c.text} onChange={e => change(i, { text: e.target.value })}
            placeholder={c.scoring === 'Deduct'
              ? 'Describe the error that triggers a deduction.'
              : 'State the expected result and any allowed tolerance.'} />
          {c.scoring === 'Deduct' && (
            <small>Fail if the error occurs. Pass if absent. Unclear does not deduct points.</small>
          )}
          {c.checks.length > 0 && (
            <div className="pie-checks">
              <p className="hint">All checks must pass to earn the original weight.</p>
              {mixed && <small>Remove this split before changing to Deduct.</small>}
              {c.checks.map((check, j) => (
                <div className="between" key={j}>
                  <AutoText aria-label={'Check ' + (i + 1) + '.' + (j + 1)} rows={2} maxLength={16000}
                    value={check} placeholder="One observable requirement"
                    onChange={e => change(i, { checks: c.checks.map((t, k) => k === j ? e.target.value : t) })} />
                  {c.checks.length > 2 &&
                    <button className="icon" aria-label={'Remove check ' + (i + 1) + '.' + (j + 1)}
                      onClick={() => change(i, { checks: c.checks.filter((_, k) => k !== j) })}><X /></button>}
                </div>
              ))}
            </div>
          )}
          <div className="actions">
            {isAdd(c) && <button className="link" disabled={c.checks.length >= 16}
              onClick={() => change(i, { checks: c.checks.length ? [...c.checks, ''] : ['', ''] })}>
              <Plus />{c.checks.length ? 'Add check' : 'Split into diagnostic checks'}
            </button>}
            {c.checks.length > 0 &&
              <button className="link" onClick={() => change(i, { checks: [] })}>Remove split</button>}
          </div>
        </div>
      ))}
      <button className="btn" disabled={criteria.length >= 80}
        onClick={() => update([...criteria, emptyCriterion(derivation ? missing[0] || dimensions[0] : '')])}>
        <Plus />Add criterion
      </button>
    </div>
  )
}

function Evidence({
  pages, citations, update,
}: {
  pages: Page[]
  citations: Citation[]
  update: (refs: Citation[]) => void
}) {
  const [index, setIndex] = useState(0)
  const [quote, setQuote] = useState('')
  const source = pages[index]
  const reader = useRef<HTMLTextAreaElement>(null)
  const exact = !!source && quote.trim() !== '' && source.text.includes(quote)
  const duplicate = citations.some(c => c.doc === source?.doc && c.page === source?.page && c.quote === quote)
  return (
    <div className="stack">
      {source ? (
        <div className="pie-block">
          <div className="between">
            <select aria-label="Evidence page" value={index}
              onChange={e => { setIndex(Number(e.target.value)); setQuote('') }}>
              {pages.map((p, i) => <option key={i} value={i}>{p.doc} · page {p.page}</option>)}
            </select>
            <button className="link" onClick={() => {
              const el = reader.current!
              setQuote(el.value.slice(el.selectionStart, el.selectionEnd))
            }}>Use selected text</button>
          </div>
          <textarea key={index} readOnly ref={reader} className="pie-page" rows={7}
            aria-label="Source text" value={source.text} />
          <label>Exact quote
            <textarea rows={3} value={quote} maxLength={16000}
              onChange={e => setQuote(e.target.value)} placeholder="Select text above or paste a passage." />
          </label>
          <div className="between">
            <span className="hint">{duplicate ? 'Already cited.' : quote && !exact
              ? 'Copy the passage exactly, including punctuation and spaces.' : 'Keep quotations on a single page.'}</span>
            <button className="btn small" disabled={!exact || duplicate || citations.length >= 80}
              onClick={() => {
                update([...citations, { doc: source.doc, page: source.page, quote }])
                setQuote('')
              }}><Plus />Add quote</button>
          </div>
        </div>
      ) : <p>No source pages available. Attach a document before citing evidence.</p>}
      {citations.map((c, i) => (
        <div key={i} className="pie-block">
          <div className="between">
            <b>{c.doc} · page {c.page}</b>
            <button className="icon danger" aria-label={'Remove quote ' + (i + 1)}
              onClick={() => update(citations.filter((_, k) => k !== i))}><Trash2 /></button>
          </div>
          <blockquote>{c.quote}</blockquote>
        </div>
      ))}
    </div>
  )
}

// Keep edits local until the parent saves this item into a new paper version.
export function ItemEditor({ item, mixed, close, save, pages }: Props) {
  const [draft, setDraft] = useState<PaperItem>(() => item.criteria.length ? item : {
    ...item, criteria: [emptyCriterion(item.kind === 'derivation_required' ? dimensions[0] : '')],
  })
  const [tab, setTab] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const derivation = draft.kind === 'derivation_required'
  const tabs = ['Question', 'Scoring · ' + draft.criteria.length, 'Evidence · ' + draft.evidence.length]
  function change(fields: Partial<PaperItem>) {
    setError('')
    setDraft(prev => ({ ...prev, ...fields }))
  }
  function switchKind(kind: PaperItem['kind']) {
    const adds = draft.criteria.filter(isAdd)
    change({
      kind,
      criteria: draft.criteria.map(c => ({
        ...c,
        dimension: kind === 'extraction_only' ? '' :
          item.criteria.find(old => old.id === c.id)?.dimension ||
            dimensions[isAdd(c) ? Math.min(2, adds.indexOf(c)) : 0],
      })),
    })
  }
  async function submit() {
    if (busy) return
    if (!draft.label.trim() || !draft.prompt.trim() || !draft.element.trim() || /^others?$/i.test(draft.element.trim())) {
      setTab(0)
      setError('Enter a label, a public question and a specific design element.')
      return
    }
    if (!draft.criteria.length || draft.criteria.some(c => !c.text.trim() || c.checks.some(t => !t.trim()))) {
      setTab(1)
      setError('Include at least one criterion and fill in every check.')
      return
    }
    const issue = rubricIssue(draft.criteria)
    if (issue) {
      setTab(1)
      setError(issue)
      return
    }
    // Imported derivations may still be missing a dimension. Allow incremental repair
    // without making any new gaps or inventing criteria to complete the form.
    const required = !explicit(draft.criteria) && item.prompt && item.kind === 'derivation_required'
      ? dimensions.filter(d => item.criteria.some(c => isAdd(c) && c.dimension === d)) : dimensions
    if (derivation && required.some(d => !draft.criteria.some(c => isAdd(c) && c.dimension === d))) {
      setTab(1)
      setError('Cover inputs, method and calculated value in separate Add criteria.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await save({ ...draft, label: draft.label.trim(), element: draft.element.trim() })
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the question.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal wide title={item.prompt ? 'Edit question · ' + item.id : 'Add question'}
      close={() => { if (!busy) close() }}>
      <div className="paper-item-editor">
        <fieldset disabled={busy} className="stack">
          <div className="pie-tabs">
            {tabs.map((name, i) => (
              <button key={i} aria-pressed={tab === i} onClick={() => setTab(i)}>{name}</button>
            ))}
          </div>
          {tab === 0 && (
            <>
              <label>Short label
                <input maxLength={512} value={draft.label}
                  onChange={e => change({ label: e.target.value })} />
              </label>
              <div className="form-pair">
                <DesignElementFields element={draft.element} category=""
                  onChange={element => change({ element })} />
                <label>Question type
                  <select value={draft.kind} onChange={e => switchKind(e.target.value as PaperItem['kind'])}>
                    <option value="extraction_only">Extraction</option>
                    <option value="derivation_required">Derivation</option>
                  </select>
                </label>
              </div>
              <label>Public question
                <AutoText rows={3} maxLength={16000} value={draft.prompt}
                  onChange={e => change({ prompt: e.target.value })} />
              </label>
              <div className="pie-private">
                <label>Private reference answer
                  <AutoText rows={3} maxLength={16000} value={draft.referenceAnswer}
                    onChange={e => change({ referenceAnswer: e.target.value })} />
                </label>
                <label>Private decision rule
                  <AutoText maxLength={16000} value={draft.rule}
                    onChange={e => change({ rule: e.target.value })} />
                </label>
              </div>
            </>
          )}
          {tab === 1 && <Rubric criteria={draft.criteria} derivation={derivation} mixed={mixed}
            update={criteria => change({
              criteria: editedCriteria(explicit(item.criteria) ? item.criteria : draft.criteria, criteria),
            })} />}
          {tab === 2 && <Evidence pages={pages} citations={draft.evidence}
            update={evidence => change({ evidence })} />}
        </fieldset>
        <div className="pie-actions">
          <ErrorBox error={error} />
          <div className="actions">
            <button className="btn" onClick={close} disabled={busy}>Cancel</button>
            <button className="btn brandbtn" onClick={submit} disabled={busy}>
              {busy ? 'Saving…' : 'Save question'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
