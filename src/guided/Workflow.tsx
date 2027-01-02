import { lazy, Suspense, useEffect, useState } from 'react'
import { ArrowRight, Check, History, Pause, ChevronLeft } from 'lucide-react'
import { useApp, same, stamp, Modal, ErrorBox } from '../core'
import { DesignElementFields } from '../DesignElementFields'
import { CalibrationLink } from '../judgeCalibration/Launch'
import { DifficultySelect } from '../DifficultySelect'
import { difficultyLabel } from '../authoring'
import { designElementFields } from '../domain'
import type { Studio, Trial } from '../types'
import { Contribute, type Receipt } from '../contribute'
import {
  changeDraft,
  changeDifficulty,
  checkpoint,
  current,
  draftError,
  put,
  question,
  resolve,
  rewind,
  saveReview,
  sessionDifficulty,
  submit,
  type Session,
} from './state'
import { Hub, hub, steps, taskName } from './Hub'
import { Draft, Note, DecisionSummary, FeedbackHistory } from './Draft'
import { Critic, EvidenceAssist, Proposer, QuestionCard, type Props } from './Assist'
import { ProtocolPicker } from './ProtocolPicker'
import { StudySetPage } from './StudySetPage'
import { setUrl } from './studySet'
import { verifiedProtocol } from './protocol'
import { ReviewPanel, PanelHistory, Numbers } from './ReviewPanel'
import { checkpointLabel, reviewIssue } from './panel'
import { advanceQA, closeIssue, phase, phases, qaIssue, reopenQA, startQA } from './qa'
import { QANav, QAStep, QARecord, TestBench } from './BenchmarkQA'
import { RunHistory } from './TryDraft'
import { ScreenPanel } from './ScreenPanel'
import './workflow.css'

const PaperPage = lazy(() => import('../paper/PaperPage').then(({ PaperPage }) => ({ default: PaperPage })))

const checks = [
  [
    'source',
    'Protocol fidelity',
    'Locate the rule and all exceptions on the cited pages. Verify the answer for each condition.',
  ],
  [
    'coverage',
    'Question and rubric',
    'Match each requested output to a criterion. Check for missing cases, unasked requirements and answer leakage.',
  ],
  [
    'fair',
    'Scoring and reproducibility',
    'Try a correct paraphrase and a plausible error. For a calculation, reproduce the result independently and check units and tolerances.',
  ],
]
const forward = [
  'Check protocol evidence',
  'Draft question',
  'Send for review',
  'Approve and contribute',
]
const directions = [
  'Apply a rule to contrasting cases',
  'Extract a protocol rule',
  'Reproduce a calculation in R',
]
const assessments = ['I see a gap', 'Help me compare', 'Looks complete']

function First({ s, update }: Props) {
  const q = question(s)
  const review = s.mode === 'review'
  return (
    <div className="wf-cols">
      <section className="wf-card stack">
        <h2>{s.sourceLabel || 'Choose a reproducible task'}</h2>
        {s.anchor ? (
          <QuestionCard q={s.anchor} />
        ) : (
          <>
            <p>
              Look for a rule with a trigger, threshold or exception in the protocol. Choose a
              question that has a verifiable answer.
            </p>
            <div className="wf-assist">
              <b>Example · conditional testing</b>
              <p>
                Give two hypothetical results on opposite sides of a prespecified boundary. Ask
                which test can proceed in each scenario and why.
              </p>
            </div>
          </>
        )}
        {s.base && (
          <details>
            <summary>Existing decision and source notes</summary>
            <p>
              {s.base.rule || 'No rule recorded.'} {s.base.scope} {s.base.exceptions}
            </p>
            {s.base.evidence.map((e, i) => (
              <blockquote key={i}>{e.quote}</blockquote>
            ))}
          </details>
        )}
        {review && <FeedbackHistory s={s} />}
      </section>
      <section className="wf-card stack">
        {review ? (
          <>
            <h2>Would the rubric catch an incomplete answer?</h2>
            <p>
              Read the question first. Imagine an answer that omits one requested case. Find the
              criterion that would catch the omission.
            </p>
            {assessments.map((x) => (
              <button
                className="wf-option"
                type="button"
                key={x}
                aria-pressed={x === s.assessment}
                onClick={() => update({ assessment: x })}
              >
                {x}
              </button>
            ))}
            <small>
              Next, inspect the protocol beside the question and use Critic to check your
              impression. This choice does not change the original.
            </small>
          </>
        ) : (
          <>
            <h2>What should the new question test?</h2>
            {!s.questionSetId && (
              <DifficultySelect
                value={s.difficulty ?? 'standard'}
                onChange={(level) => update(changeDifficulty(level))}
              />
            )}
            <DesignElementFields
              element={q.element}
              category={s.draft.category}
              onChange={(element) => update(changeDraft(s, { questions: [{ ...q, element }] }))}
            />
            {directions.map((x, i) => (
              <button
                type="button"
                key={x}
                className="wf-option"
                aria-pressed={x === s.direction}
                onClick={() =>
                  update({
                    direction: x,
                    focusAdvice: undefined,
                    ...(!q.prompt
                      ? changeDraft(s, {
                          questions: [
                            { ...q, kind: i === 2 ? 'derivation_required' : 'extraction_only' },
                          ],
                        })
                      : {}),
                  })
                }
              >
                {x}
              </button>
            ))}
            <label>
              What is still untested?
              <textarea
                data-testid="wf-intent"
                value={s.intent}
                rows={4}
                onChange={(e) => update({ intent: e.target.value })}
                placeholder="For example, test whether the next hypothesis can be tested after a positive or negative result."
              />
            </label>
            {s.direction && !s.intent && (
              <button
                className="link"
                onClick={() =>
                  update({
                    intent: [
                      'Compare the actions required in two hypothetical cases on opposite sides of one protocol condition.',
                      'Find a stated condition or exception that the existing questions do not test.',
                      'Reproduce a prespecified quantity from documented inputs and method. Check units and tolerance in R.',
                    ][directions.indexOf(s.direction)],
                  })
                }
              >
                Use a starting idea for {q.element}
              </button>
            )}
            <small>
              Use only rules supported by the protocol. Label any hypothetical inputs explicitly.
              The starting question will stay intact.
            </small>
          </>
        )}
      </section>
    </div>
  )
}

function EvidenceStep(props: Props) {
  const { s, trial, update } = props
  const review = s.mode === 'review'
  if (review && phase(s) > 0) return <QAStep {...props} />
  const evidence = s.draft.evidence
  const setEvidence = (items: typeof evidence) => update(changeDraft(s, { evidence: items }))
  return (
    <>
      <div className="wf-cols">
        <section className="wf-card stack">
          <h2>Find the rule in the protocol</h2>
          <p>
            Open a match in context. Link the sentences that define the population, trigger, outcome
            and exceptions. If evidence is missing, pause here.
          </p>
          <ProtocolPicker
            trial={trial}
            evidence={evidence}
            onChange={setEvidence}
            initialQuery={
              review
                ? question(s).prompt
                : [question(s).element, s.anchor?.prompt, s.intent].filter(Boolean).join(' ')
            }
            renderAgent={(candidates, query) => (
              <EvidenceAssist
                key={query}
                difficulty={sessionDifficulty(s)}
                {...{ trial, candidates, query }}
                selected={evidence}
                add={setEvidence}
              />
            )}
          />
          <label className="wf-check">
            <input
              type="checkbox"
              data-testid="wf-verified"
              disabled={!verifiedProtocol(trial, evidence)}
              checked={s.verified}
              onChange={(e) =>
                update({ verified: e.target.checked, evidenceHash: trial.workflowProtocol?.hash })
              }
            />
            I checked the linked text and its context. It supports the rule and all the cases to be
            scored.
          </label>
        </section>
        <section className="wf-card stack">
          {review ? (
            <>
              <h2>
                {s.sourceLabel} · {s.assessment}
              </h2>
              <QuestionCard q={question(s)} />
              <small>
                Next, Critic checks this question against the linked passages and rubric.
              </small>
            </>
          ) : s.questionSetId ? (
            <>
              <h2>Review the AI draft</h2>
              <p>
                Check the cited pages against each claim. Edit the question, answer and criteria at
                Write.
              </p>
              <QuestionCard q={question(s)} />
              <Critic {...props} />
            </>
          ) : (
            <>
              <h2>{s.direction}</h2>
              <p>{s.intent}</p>
              <Proposer {...props} />
              <div className="wf-assist">
                <b>Separate the rule from the inputs</b>
                <p>
                  Check the stated threshold, its direction and the next permitted action. For a
                  hypothetical case, change only the given inputs. Can you determine each result
                  without inventing a rule?
                </p>
              </div>
              {s.anchor && (
                <>
                  <h3>Already covered · {s.sourceLabel}</h3>
                  <p>{s.anchor.prompt}</p>
                </>
              )}
              <p>
                After you confirm the evidence, Write Agent can propose one question with its
                private answer and scoring criteria. You can edit every field.
              </p>
            </>
          )}
        </section>
      </div>
      {review && (
        <>
          <details className="wf-card">
            <summary>Missing evidence? Leave feedback before pausing</summary>
            <Note {...props} />
          </details>
        </>
      )}
    </>
  )
}

function Peer(props: Props) {
  const { s, trial, update } = props
  const { user, dialog } = useApp()
  const mine = same(s.owner, user)
  const previous = s.original?.questions.find((q) => q.id === s.questionId) || s.anchor
  const checked = same(s.checksBy || '', user) ? s.checks : []
  const issue = reviewIssue(s, trial, true) || closeIssue(s, trial)
  return (
    <>
      {mine && (
        <div className="warning between">
          The submitting author cannot approve this version. Ask a colleague to review it under
          their local profile.
          <button className="btn" onClick={() => dialog('profile')}>
            Switch profile
          </button>
        </div>
      )}
      <div className="wf-cols">
        <section className="wf-card stack">
          <h2>
            {s.original ? 'Before revision' : s.anchor ? 'Related question' : 'Proposed decision'}
          </h2>
          {previous && <QuestionCard q={previous} />}
          <DecisionSummary s={s} />
          <FeedbackHistory s={s} />
        </section>
        <section className="wf-card stack">
          <h2>Submitted · v{s.revision}</h2>
          <QuestionCard q={question(s)} previous={previous} />
          <ProtocolPicker trial={trial} evidence={s.draft.evidence} readOnly />
        </section>
      </div>
      {!!s.screens?.length && <ScreenPanel {...props} readOnly />}
      {s.qa ? <QARecord s={s} /> : <RunHistory runs={s.draftRuns} />}
      {s.stress?.locked && (
        <section className="wf-card stack">
          <TestBench {...props} readOnly />
        </section>
      )}
      <ReviewPanel {...props} locked={mine} />
      <div className="wf-cols">
        <section className="wf-card stack">
          <h2>Independent review · {checked.length}/3</h2>
          {!mine && issue && <p className="warning">{issue}</p>}
          {checks.map(([key, label, guide]) => (
            <label className="wf-check" key={key}>
              <input
                type="checkbox"
                disabled={mine}
                checked={checked.includes(key)}
                data-testid={'check-' + key}
                onChange={(e) =>
                  update({
                    checksBy: user,
                    checked: false,
                    checks: e.target.checked ? [...checked, key] : checked.filter((k) => k !== key),
                  })
                }
              />
              <span>
                {label}
                <small>{guide}</small>
              </span>
            </label>
          ))}
          <label className="wf-check">
            <input
              type="checkbox"
              data-testid="wf-approve"
              checked={s.checked && checked.length === 3}
              disabled={mine || checked.length !== 3 || !!issue}
              onChange={(e) => update({ checked: e.target.checked })}
            />
            I approve this exact question, rule and rubric for contribution.
            {s.qa && ' Close this QA review and retain the test history.'}
          </label>
        </section>
        <section className="wf-card stack">
          <Critic {...props} canUse={!mine} />
          {!mine && <Note {...props} />}
        </section>
      </div>
    </>
  )
}

export function Workflow({ id, trialId, mode }: { id?: string; trialId: string; mode?: string }) {
  const { project, trials, papersEnabled } = useApp()
  const s = project.guided?.find((f) => f.id === id)
  const trial = trials.find((t) => t.id === s?.trialId)
  if (!id && mode === 'paper' && !papersEnabled)
    return <p>Question sets are unavailable on this server. <a className="link" href="#workflow">Guided workflows</a></p>
  if (!id && mode === 'paper') return (
    <Suspense fallback={<p>Opening study…</p>}>
      <PaperPage key={project.id + trialId} trialId={trialId} />
    </Suspense>
  )
  if (!id && mode === 'set') return <StudySetPage key={project.id + trialId} trialId={trialId} />
  if (!id) return <Hub trialId={trialId} mode={mode} />
  if (s?.setAside && s.questionSetId)
    return (
      <a className="link" href={setUrl(s.trialId, s.questionSetId)}>
        Restore this draft from its question set
      </a>
    )
  if (!s || !trial)
    return (
      <div className="wf-card">
        This workflow is unavailable in this project.{' '}
        <a className="link" href="#workflow">
          Open workflows
        </a>
      </div>
    )
  return <Run s={s} trial={trial} />
}

function Run({ s, trial }: { s: Session; trial: Trial }) {
  const { edit, project, ds, user, dialog, toast } = useApp()
  const [error, bad] = useState(''),
    [history, view] = useState(false)
  const d = ds.find((d) => d.id === s.decisionId)
  const stale = !current(s, d)
  const review = s.mode === 'review'
  const names = steps(s)
  const profile =
    s.step === 3
      ? 'Reviewer'
      : s.step >= 4
        ? 'Contributor'
        : review && s.step < 2
          ? 'Reviewer'
          : 'Author'
  const mine = same(s.owner, user)
  const locked = s.step === 3 && mine
  const done = !!s.outcome || s.step === 5
  useEffect(() => {
    bad('')
    window.scrollTo(0, 0)
  }, [s.step, s.paused, s.outcome, s.qa?.stage])
  const qaStep = review && s.step === 1
  const stage = phase(s)
  function transaction(fn: (data: Studio) => Studio) {
    try {
      edit((data) => {
        const live = data.projects
          .find((p) => p.id === project.id)
          ?.guided?.find((f) => f.id === s.id)
        if (live !== s)
          throw Error('The workflow changed. Check the latest step before applying this action.')
        return fn(data)
      })
      bad('')
      return true
    } catch (e) {
      bad((e as Error).message)
      return false
    }
  }
  const update = (patch: Partial<Session>) =>
    transaction((data) => put(data, project.id, { ...s, ...patch }))
  const props = { s, trial, update }
  const difficulty = sessionDifficulty(s)
  function focus(message: string, selector: string) {
    bad(message)
    const item = document.querySelector<HTMLElement>(selector)
    item?.scrollIntoView({ block: 'center' })
    item?.focus({ preventScroll: true })
    toast(message)
  }
  function feedback(keep = false) {
    if (!d || !s.note.trim())
      return focus('Write a note explaining your decision.', '[data-testid=wf-note]')
    if (keep && !s.verified)
      return focus(
        'Check the original against the protocol before keeping it.',
        '[data-testid=wf-verified]',
      )
    if (keep) {
      if (
        !verifiedProtocol(trial, s.draft.evidence) ||
        s.evidenceHash !== trial.workflowProtocol?.hash
      )
        return focus('Verify the linked protocol passages again.', '[data-testid=wf-verified]')
      const issue = qaIssue(s, trial, true)
      if (issue) return focus(issue, '[data-testid=qa-nav]')
    }
    if (
      transaction((data) => {
        const next = saveReview(data, s, d!, user, 'comment', s.note)
        return keep
          ? put(next, project.id, {
              ...checkpoint(s, user, 'Kept original with feedback' + checkpointLabel(s, trial)),
              qa: advanceQA(s, trial, user, true),
              outcome: 'kept',
            })
          : next
      })
    )
      toast('Feedback saved for v' + d.revision)
  }
  function next() {
    if (stale) return
    if (s.step === 0) {
      const fields = designElementFields(question(s).element, s.draft.category)
      if (review ? !s.assessment : !s.direction)
        return focus('Choose one option to continue.', '.wf-option')
      if (!review && fields.design_element === 'Others' && !fields.design_element_other)
        return focus('Name a specific design element.', '.wf-card input')
      if (!review && !s.intent.trim())
        return focus('Describe what is still untested.', '[data-testid=wf-intent]')
      update(
        checkpoint(
          review ? { ...s, qa: s.qa || startQA() } : s,
          user,
          review ? s.assessment : s.direction + ' · ' + s.intent,
        ),
      )
    } else if (s.step === 1) {
      if (!review && !s.intent.trim())
        return focus('Describe the case to draft.', '.wf-assist textarea')
      if (!verifiedProtocol(trial, s.draft.evidence))
        return focus('Link a supporting protocol passage first.', '.protocol-pick')
      if (!s.verified)
        return focus('Confirm the linked text and its context.', '[data-testid=wf-verified]')
      const issue = review && qaIssue(s, trial)
      if (issue)
        return focus(
          issue,
          stage === 3
            ? '[data-testid=wf-note]'
            : stage === 2
              ? '[data-testid=qa-tests]'
              : '[data-testid=qa-nav]',
        )
      if (review && stage < 3) {
        update({ qa: advanceQA(s, trial, user) })
        return
      }
      transaction((data) => {
        const next = review ? saveReview(data, s, d!, user, 'comment', s.note) : data
        return put(
          next,
          project.id,
          checkpoint(
            {
              ...s,
              note: '',
              target: 'prompt',
              critique: undefined,
              owner: user,
              ...(review ? { qa: advanceQA(s, trial, user) } : {}),
              ...(s.heldDraft
                ? {
                    draft: changeDraft({ ...s, draft: s.heldDraft }, { evidence: s.draft.evidence })
                      .draft!,
                    heldDraft: undefined,
                  }
                : {}),
            },
            user,
            'Verified ' +
              s.draft.evidence.length +
              ' passage(s)' +
              (review
                ? ' · feedback on v' + s.revision + checkpointLabel(s, trial)
                : ' · ' + s.intent),
          ),
        )
      })
    } else if (s.step === 2) {
      if (!mine) return dialog('profile')
      const why = draftError(s, trial, ds)
      if (why || !s.checked) {
        const key =
          [
            ['suggested draft', 'candidate'],
            ['public question', 'prompt'],
            ['reference answer', 'answer'],
            ['R verification', 'verification'],
            ['decision title', 'title'],
            ['decision rule', 'rule'],
            ['when the rule', 'scope'],
            ['criterion', 'criterion'],
            ['criteria', 'criterion'],
          ].find(([part]) => why.includes(part))?.[1] || 'ready'
        return focus(
          why || 'Confirm your draft before sending it.',
          why.includes('locked answers')
            ? '[data-testid=qa-tests]'
            : '[data-testid=wf-' + key + ']',
        )
      }
      transaction((data) => submit(data, project.id, s, user))
    } else if (s.step === 3) {
      if (locked) return dialog('profile')
      const issue = reviewIssue(s, trial, true) || closeIssue(s, trial)
      if (issue)
        return focus(
          issue,
          issue.includes('feedback')
            ? '[data-testid=wf-note]'
            : issue.includes('test answer')
              ? '[data-testid=qa-tests]'
              : '[data-testid=review-panel]',
        )
      const missing = checks.find(
        ([key]) => !same(s.checksBy || '', user) || !s.checks.includes(key),
      )
      if (missing)
        return focus(
          'Check ' + missing[1].toLowerCase() + ' first.',
          '[data-testid=check-' + missing[0] + ']',
        )
      if (!s.checked)
        return focus('Confirm your approval of this version.', '[data-testid=wf-approve]')
      transaction((data) => resolve(data, project.id, s, user, true))
    }
  }
  function receipt(r: Receipt) {
    const title =
      r.mode === 'uploaded'
        ? 'HF confirmed submission'
        : r.mode === 'manual'
          ? 'Matched user-provided record'
          : 'Local download requested · HF pending'
    update(
      checkpoint(
        checkpoint(
          { ...s, receipt: r },
          user,
          'Checked ' + r.count + ' questions for ' + r.username,
        ),
        user,
        title,
      ),
    )
  }
  const instructions = [
    review
      ? 'Make a first assessment before seeing suggestions.'
      : 'Choose an untested question about a protocol rule.',
    review
      ? 'Link the protocol, check calculations and review findings. Keep the question or send feedback for revision.'
      : 'Locate and confirm the text needed to answer the question.',
    'Complete the public prompt and private scoring materials, then send this version for review.',
    'Compare the versions, verify the evidence and approve or return with feedback.',
    'Check the complete set of questions and select a handoff method.',
    'Verify the record below. Upstream review is tracked separately.',
  ]
  return (
    <div className="wf stack" data-testid="wf-run" data-step={s.step}>
      <div className="between wf-top">
        <a
          className="link"
          href={s.questionSetId ? setUrl(trial.id, s.questionSetId) : hub(trial.id)}
        >
          <ChevronLeft /> {s.questionSetId ? 'Back to question set' : 'Workflows'}
        </a>
        <div className="actions">
          <button className="link" onClick={() => dialog('profile')}>
            {profile} · {user}
          </button>
          <button className="btn" onClick={() => view(true)}>
            <History /> Checkpoints · {s.checkpoints.length}
          </button>
          {!done && !s.paused && !stale && (
            <button className="btn" onClick={() => update({ paused: true })}>
              <Pause /> Save & pause
            </button>
          )}
        </div>
      </div>
      <header className="wf-head">
        <div className="wf-overline">
          {trial.name} · {taskName(s)} question {s.sourceLabel && ' · ' + s.sourceLabel}
          {difficulty && ' · ' + difficultyLabel(difficulty) + ' difficulty'}
        </div>
        <h1>
          {s.outcome ? 'Original retained' : names[s.step]}{' '}
          <span>{!s.outcome && s.step + 1 + ' / 6'}</span>
        </h1>
        <p>
          {s.outcome
            ? 'The original question is unchanged. Your feedback is available in Feedback loop.'
            : instructions[s.step]}
        </p>
      </header>
      {!s.outcome && (
        <ol className="wf-progress" aria-label="Workflow steps">
          {names.map((name, i) => (
            <li
              key={name}
              aria-current={i === s.step ? 'step' : undefined}
              className={i < s.step || done ? 'complete' : ''}
            >
              <span>{i < s.step || done ? <Check size={15} /> : i + 1}</span>
              {name}
            </li>
          ))}
        </ol>
      )}
      {s.outcome ? (
        <section className="wf-card stack">
          <FeedbackHistory s={s} />
          <QARecord s={s} />
          <a className="link" href="#feedback">
            Feedback loop
          </a>
          <a className="link" href={hub(trial.id, 'review')}>
            Review another question
          </a>
        </section>
      ) : s.receipt ? (
        <section className="wf-card stack" data-testid="wf-receipt">
          <h2>
            {s.receipt.mode === 'downloaded'
              ? 'Local export · HF submission pending'
              : s.receipt.mode === 'manual'
                ? 'Matched manual record · remote status unverified'
                : 'HF submission confirmed · upstream review pending'}
          </h2>
          <p>
            {s.receipt.trialId} · {s.receipt.username} · {s.receipt.count} questions ·{' '}
            {stamp(s.receipt.at)}
          </p>
          {s.receipt.submissionId && (
            <p>
              {s.receipt.submissionId} · {s.receipt.version} {s.receipt.commit}
            </p>
          )}
          <small>Bundle SHA-256 · {s.receipt.hash}</small>
          <div className="actions">
            {!stale && s.receipt.mode === 'downloaded' && (
              <button
                className="btn"
                onClick={() =>
                  update({
                    step: 4,
                    receipt: undefined,
                    previousReceipts: [...(s.previousReceipts || []), s.receipt!],
                    past: [...s.past, ...s.checkpoints.slice(4)],
                    checkpoints: s.checkpoints.slice(0, 4),
                  })
                }
              >
                Reopen contribution
              </button>
            )}
            <a className="btn soft" href={hub(trial.id)}>
              Return to workflows
            </a>
            {!stale && <CalibrationLink decision={d} question={s.questionId} />}
            {!stale && d?.status === 'approved' && (
              <a
                className="btn"
                href={'#harbor?' + new URLSearchParams({ decision: d.id, question: s.questionId })}
              >
                Compare with and without a skill
              </a>
            )}
            <a className="link" href="#feedback">
              Feedback loop
            </a>
          </div>
        </section>
      ) : stale ? (
        <section className="wf-card stack">
          <h2>The source version has changed</h2>
          <p>
            This checkpoint is retained. Start from the latest version to avoid overwriting someone
            else’s work.
          </p>
          <QuestionCard q={question(s)} />
          <a className="link" href={hub(trial.id, 'review')}>
            Open current questions
          </a>
        </section>
      ) : s.paused ? (
        <section className="wf-card stack">
          <h2>Paused at step {s.step + 1}</h2>
          {qaStep && (
            <p>
              Benchmark QA · {stage + 1}/4 · {phases[stage]}
            </p>
          )}
          <p>
            Your draft and completed checks are kept in this project. Wait for the Studio saved
            indicator before closing the tab.
          </p>
          <button className="btn brandbtn" onClick={() => update({ paused: false })}>
            Resume step {s.step + 1} <ArrowRight />
          </button>
        </section>
      ) : (
        <>
          {s.step === 0 && <First {...props} />}
          {qaStep && <QANav {...props} />}
          {s.step === 1 && <EvidenceStep {...props} />}
          {s.step === 2 && (
            <>
              {!mine && (
                <div className="warning between">
                  <span>Current author · {s.owner}</span>
                  <button className="btn" onClick={() => update({ owner: user, checked: false })}>
                    Take over as author · {user}
                  </button>
                </div>
              )}
              <fieldset disabled={!mine} className="stack min-w-0">
                <Draft {...props} />
              </fieldset>
            </>
          )}
          {s.step === 3 && <Peer {...props} />}
          {s.step === 4 && s.qa?.resolution && (
            <section className="wf-card stack">
              <QARecord s={s} compact />
              <a className="link" href="#feedback">
                Open in Feedback loop
              </a>
            </section>
          )}
          {s.step === 4 && <CalibrationLink decision={d} question={s.questionId} />}
          {s.step === 4 && d && (
            <Contribute
              trial={trial}
              project={project}
              approved={d}
              onReceipt={receipt}
              contributor={s.contributor}
              onContributor={(contributor) => update({ contributor })}
            />
          )}
          {s.step < 4 && (
            <footer className="wf-footer">
              <div>
                {qaStep && stage > 0 ? (
                  <button className="link" onClick={() => update(reopenQA(s, stage - 1))}>
                    <ChevronLeft />
                    Previous QA checkpoint
                  </button>
                ) : s.step > 0 && s.step < 3 ? (
                  <button className="link" onClick={() => update(rewind(s, s.step - 1))}>
                    <ChevronLeft /> Back · reopen {names[s.step - 1]}
                  </button>
                ) : (
                  <small>{s.checkpoints.length} checkpoints complete</small>
                )}
              </div>
              <div className="actions">
                {qaStep && stage !== 2 && (
                  <>
                    <button className="btn" onClick={() => feedback()}>
                      Save feedback
                    </button>
                    {stage === 3 && (
                      <button className="btn" onClick={() => feedback(true)}>
                        Keep original
                      </button>
                    )}
                  </>
                )}
                {s.step === 3 && !locked && (
                  <>
                    <button className="btn" onClick={() => feedback()}>
                      Save feedback
                    </button>
                    <button
                      className="btn"
                      onClick={() =>
                        s.note.trim()
                          ? transaction((data) => resolve(data, project.id, s, user, false))
                          : focus('Explain what needs to change.', '[data-testid=wf-note]')
                      }
                    >
                      Request changes
                    </button>
                  </>
                )}
                <button className="btn brandbtn" data-testid="wf-next" onClick={next}>
                  {locked
                    ? 'Switch to reviewer'
                    : s.step === 2 && !mine
                      ? 'Switch to author'
                      : qaStep
                        ? [
                            'Continue to Critic',
                            'Test the rubric',
                            s.stress?.cases.length
                              ? 'Review feedback'
                              : 'Skip tests and review feedback',
                            'Revise with feedback',
                          ][stage]
                        : s.step === 3 && s.qa
                          ? 'Approve and close QA'
                          : forward[s.step]}{' '}
                  <ArrowRight />
                </button>
              </div>
            </footer>
          )}
        </>
      )}
      <ErrorBox error={error} />
      {history && (
        <Modal title="Checkpoints" close={() => view(false)}>
          <div className="wf stack">
            <p>
              {s.owner} · {trial.name} · Last saved edit {stamp(s.updated)}
            </p>
            <PanelHistory runs={s.panels} />
            <QARecord s={s} />
            {s.manualPanel && (
              <p>
                Manual review · {s.manualPanel.by} · {s.manualPanel.reason}
              </p>
            )}
            {!!s.rChecks?.runs.length && <Numbers {...props} locked />}
            {names.map((name, i) => {
              const point = s.checkpoints.find((c) => c.step === i)
              return (
                <div className="wf-criterion" key={i}>
                  <b>
                    {i + 1} · {name}
                  </b>
                  {point ? (
                    <>
                      <p>{point.summary}</p>
                      <small>
                        {point.by} · {stamp(point.at)}
                        {point.difficulty && ' · ' + difficultyLabel(point.difficulty)}
                      </small>
                    </>
                  ) : (
                    <small>
                      {s.outcome
                        ? 'Not needed'
                        : i === s.step
                          ? 'Current step · ' + instructions[i]
                          : 'Pending'}
                    </small>
                  )}
                </div>
              )
            })}
            {s.past.length > 0 && (
              <details>
                <summary>Reopened checkpoints · {s.past.length}</summary>
                {s.past.map((c, i) => (
                  <p key={i}>
                    {names[c.step]} · {c.summary} · {c.by} · {stamp(c.at)}
                    {c.difficulty && ' · ' + difficultyLabel(c.difficulty)}
                  </p>
                ))}
              </details>
            )}
            {s.previousReceipts?.map((r, i) => (
              <small key={i}>
                Previous handoff · {r.username} · {stamp(r.at)} · {r.hash}
              </small>
            ))}
            <button className="btn" onClick={() => view(false)}>
              Close
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
