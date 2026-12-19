// Teaching simulations. The two columns encode explicitly assumed Add verdicts.
// All labels here are fixed bilingual copy. No question text is taken from the URL.
function cases(t) {
  const yes = (name, weight) => [name, weight, true, true]
  return [
    {
      study: 'RATIONALE-302',
      item: 'P-007',
      topic: t('Missing check', '漏评'),
      title: t('Can an incomplete answer earn full credit?', '漏答一项，也能拿满分吗？'),
      prompt: t(
        'How is PFS analyzed? Describe the event or censoring rules for new anticancer therapy, loss to follow-up and no progression at analysis.',
        'PFS 如何分析？开始新的抗癌治疗、失访、分析时尚未进展，这三种情况下如何判定事件或删失？',
      ),
      shared: t(
        'Investigators assess PFS under RECIST 1.1. Use stratified log-rank and Cox analyses. With no progression or death and no earlier censoring condition, censor at the last adequate tumor assessment. If new therapy precedes an event, use the last adequate assessment on or before its start, subject to the SAP priority rules.',
        '研究者按 RECIST 1.1 评估 PFS，采用分层 log-rank 检验和分层 Cox 模型。没有进展或死亡且无更早删失条件时，按末次充分肿瘤评估日删失。若事件前开始新治疗，按治疗开始当日或之前的末次充分评估日处理，并核对 SAP 的优先顺序。',
      ),
      a: t(
        'For loss to follow-up, check subsequent events, missed assessments and competing censoring dates. These pages do not specify one universal date for every lost participant.',
        '对于失访，还要核对后续事件、漏评及其他删失日期。这几页无法支持对所有失访者统一指定一个删失日。',
      ),
      b: t(
        'The answer ends after the shared text. It never discusses loss to follow-up.',
        '回答到共同部分为止，没有说明如何处理失访。',
      ),
      absent: 'b',
      rows: [
        yes(t('Investigator assessment under RECIST 1.1', '研究者按 RECIST 1.1 评估'), 2),
        yes(t('No progression or death at cutoff', '截止时既未进展也未死亡的处理'), 2),
        yes(t('Censoring with new therapy', '开始新治疗时的删失处理'), 2),
        yes(t('Stratified log-rank and Cox', '分层 log-rank 与 Cox'), 2),
      ],
      extra: [
        t(
          'Explains which rules apply after loss to follow-up and states any evidence gap',
          '说明失访时应核对的规则及证据限制',
        ),
        2,
        true,
        false,
      ],
      finding: t(
        'All four checks can pass without a word on loss to follow-up. The broader censoring check might already cover it. Ask two reviewers to score these answers separately before changing the rubric.',
        '即便没有谈失访，四条评分项也可能全部通过。现有删失条款也可能被评审人理解为已涵盖失访。先让两位评审人独立判分，再决定是否补项。',
      ),
      change: t(
        'If an explicit explanation matters, add one Medium check for applying the available rules to loss to follow-up. Accept a justified limit on what the source establishes.',
        '若要求单独解释失访，增加一条中等权重的评分项，允许有依据地指出原文的局限。',
      ),
      note: t(
        'The local checker flags the missing wording and an empty Calculated value dimension. Check the SAP, section 6.4.2.3, Table 2 and its notes on pages 19–21. A missing term alone cannot establish a separate clinical rule.',
        '本地检查会提示失访措辞未匹配、Calculated value 缺项。可核对 SAP 第 19–21 页第 6.4.2.3 节表 2 及注释。关键词没匹配，仍需人判断能否由已有规则推出。',
      ),
      sap: 'https://cdn.clinicaltrials.gov/large-docs/43/NCT03430843/SAP_001.pdf#page=19',
    },
    {
      study: 'RATIONALE-302',
      item: 'P-001',
      topic: t('Hidden requirement', '题外扣分'),
      title: t('Did the question ask for a definition?', '题干要求写定义了吗？'),
      prompt: t(
        'What is the primary efficacy endpoint, and in which analysis set is it tested primarily?',
        '主要疗效终点是什么？主要使用哪个分析集检验？',
      ),
      shared: t(
        'The endpoint is overall survival (OS). The primary analysis uses the intention-to-treat (ITT) population.',
        '主要疗效终点为总生存期（OS），主要分析使用意向治疗人群（ITT）。',
      ),
      a: t(
        'The answer stops after naming the endpoint and the analysis set.',
        '只回答了题干中的两问，到此结束。',
      ),
      b: t(
        'OS is the time from randomization to death from any cause.',
        'OS 是从随机化至任何原因死亡的时间。',
      ),
      absent: 'a',
      rows: [
        yes(t('Identifies OS', '指出 OS'), 3),
        yes(t('Identifies ITT', '指出 ITT'), 3),
        [t('Defines the OS time origin and event', '说明 OS 的起点和事件'), 2, false, true],
      ],
      drop: 2,
      finding: t(
        'A answers both explicit questions but loses two points for an unrequested definition. Studio’s local checks missed this mismatch. A reviewer should ask the author which skill the question is meant to test.',
        'A 回答了题干明示的两问，仍可能因为没写定义丢掉 2 分。本次本地规则检查没有识别这处不一致。评审人需要向作者确认到底想考哪项能力。'
      ),
      change: t(
        'To test identification only, remove the definition check. To test the definition too, ask for it explicitly and collect new answers because the prompt changed.',
        '如果只考识别，移除定义这一项。如果定义也要考，就在题干中明确要求，并对新题干重新收集答案。',
      ),
      note: t(
        'Control case under the original rubric. An answer that defines OS correctly but substitutes the safety set for ITT earns 5/8 if it fails only the ITT check. This is a substantive error the rubric can detect.',
        '用原评分项做一次对照。若正确写出 OS 和定义，却把 ITT 写成安全性分析集，仅这一项判错时得 5/8。现有评分项能识别这种实质性错误。',
      ),
      sap: 'https://cdn.clinicaltrials.gov/large-docs/43/NCT03430843/SAP_001.pdf',
    },
    {
      study: 'KD-3-01',
      item: 'P-002',
      topic: t('Ignored penalty', '扣分未生效'),
      title: t('Will an invented procedure cost points?', '多编一个检验程序，会扣分吗？'),
      prompt: t(
        'State the total type I error rate and describe how multiplicity is handled across endpoints, time points, subgroups and interim analyses.',
        '总体一类错误率是多少？多个终点、时间点、亚组及期中分析带来的多重性如何处理？',
      ),
      shared: t(
        'Both answers cover two-sided α = 0.05, nine secondary outcomes, four visits (months 1, 3, 6 and 12), six subgroup factors and ten sensitivity analyses. They describe the lack of adjustments, the risk of inflated family-wise error and the absence of a planned interim analysis or alpha spending.',
        '两份答案均说明双侧 α = 0.05，列出 9 个次要结局、4 个时间点（第 1、3、6、12 个月）、6 个亚组因素和 10 项敏感性分析，并讨论未校正带来的家族一类错误率膨胀风险，以及未计划期中分析或 α 消耗。',
      ),
      a: t(
        'I found no prespecified gatekeeping procedure in the supplied plan.',
        '在所给计划中没有找到预先设定的门控检验程序。',
      ),
      b: t(
        'The plan also prespecifies gatekeeping for the secondary endpoints.',
        '计划还预先规定了次要终点的门控检验程序。',
      ),
      rows: [
        yes(t('Two-sided α = 0.05', '双侧 α = 0.05'), 1),
        yes(t('Nine secondary outcomes and adjustment status', '9 个次要结局及校正情况'), 3),
        yes(t('Four time points and adjustment status', '4 个时间点及校正情况'), 3),
        yes(t('Six subgroup factors and adjustment status', '6 个亚组因素及校正情况'), 2),
        yes(t('Ten sensitivity analyses and adjustment status', '10 项敏感性分析及校正情况'), 2),
        yes(t('No planned interim analysis or alpha spending', '无计划期中分析或 α 消耗'), 3),
        yes(t('Family-wise error risk', '家族一类错误率风险'), 3),
      ],
      deduct: t('Invented procedure · High Deduct', '虚构检验程序 · High Deduct'),
      extra: [
        t(
          'Accurately reports whether the plan specifies a gatekeeping procedure',
          '准确说明计划是否规定门控检验程序',
        ),
        3,
        true,
        false,
      ],
      finding: t(
        'B adds an invented claim. With all seven Add ratings held fixed, the High Deduct flag changes nothing in v1. A judge may also fail an Add check for the contradiction, which would change the score independently.',
        'B 多编了一项程序。固定七项 Add 的判定后，v1 不会因为 High Deduct 再扣 3 分。如果评审认为前后矛盾，也可以把相关 Add 判为失败，分数就会另外变化。',
      ),
      change: t(
        'Replace the ignored penalty with an observable High Add check for accurately reporting whether gatekeeping was specified. Check for double counting and consider rebalancing other weights.',
        '将未生效的扣分项改成可核验的高权重 Add，检查是否准确说明门控程序的有无。分母也会改变，需复核权重并避免重复计分。',
      ),
      note: t(
        'The public submission treats the extra claim as invented. Confirm the underlying SAP before finalizing the criterion. This exercise changes only the intended treatment of that claim.',
        '公开评分表把额外声称存在门控程序列为虚构情形。正式修改前仍要回查 SAP。这里仅隔离这条扣分项的影响。',
      ),
      sap: 'https://cdn.clinicaltrials.gov/large-docs/68/NCT04078568/SAP_005.pdf',
    },
  ]
}

// This exercise is independent of the 46 screenshot steps and their saved progress.
export function criticEntry(t) {
  return `<a class="cl-entry" href="#critic/1">
    <span class="cl-icon" aria-hidden="true"><svg viewBox="0 0 46 42" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
    <path d="M4 9h20M4 17h14M4 25h11M4 33h14"/><circle cx="29" cy="23" r="10" fill="#fff"/><path d="m36 30 7 7M25 23l3 3 5-6"/></svg></span>
    <span><small>Critic Agent · ${t('Three comparisons', '三组对照练习')}</small>
    <strong>${t('Which answer deserves more credit?', '两份答案，哪份更应该得高分？')}</strong>
    <span>${t('Predict the outcome, inspect the scoring criteria and try a revision.', '先判断，再看逐项得分，最后改一条评分标准重测。')}</span></span>
    <b>${t('Try the exercise', '开始对照')} <span aria-hidden="true">→</span></b>
  </a>`
}

const examples = new Map()
function tally(data, revised) {
  const rows = data.rows.filter((_, i) => !revised || i !== data.drop)
  if (revised && data.extra) rows.push(data.extra)
  const sum = (col) => rows.reduce((s, row) => s + (col === null || row[col] ? row[1] : 0), 0)
  return { rows, max: sum(null), a: sum(2), b: sum(3) }
}

function demoSteps(t) {
  const steps = [
    [
      'check',
      t('Choose the evidence', '先选证据'),
      t(
        'Open Questions → Critic Agent. Pick an item and read the local findings. In Choose source passages, search for a phrase or a page such as Page 21. Expand the result, verify the context and select Use.',
        '打开 Questions → Critic Agent，选题并查看本地提示。在 Choose source passages 中搜索关键词或 Page 21，展开核对上下文后点 Use。',
      ),
      t(
        'Ask Critic Agent opens a preview. Check the prompt, rule, rubric and excerpts. Only Send 1 request contacts the model. Without excerpts it checks internal consistency only.',
        '点 Ask Critic Agent 先预览题干、决策规则、评分项和原文。确认 Send 1 request 才会调用模型。没选原文时只检查内部一致性。',
      ),
    ],
    [
      'test',
      t('Challenge the rubric', '用答案挑战评分表'),
      t(
        'With evidence, inspect the four candidates under Test answers. Review the proposed correct answer, equivalent wording, omission and plausible error. Treat their expected outcomes as hypotheses.',
        '选了原文后，在 Test answers 中核对四类假设答案，分别是正确回答、等价表达、遗漏和貌似合理的错误。先判断预期是否成立。',
      ),
      t(
        'Rate each Add criterion yourself or use Grade answer. Each judge call needs confirmation. The judge sees the prompt, one answer and Add criteria. It does not see the critic’s expected label, rationale or reference answer.',
        '可以人工逐项打分，也可以点 Grade answer。每次模型评分都需确认。Judge 只看题干、这一份答案和 Add 评分项，看不到 Critic 的预期、理由或参考答案。',
      ),
    ],
    [
      'history',
      t('Record a decision and retest', '记录建议，再复测'),
      t(
        'Choose a recommendation and write a note. Save critique records it locally. A reviewer still decides what to change. This action leaves the original question, approval status and official scores untouched.',
        '选择处理建议并记录理由。Save critique 会把报告留在本地，由人决定是否改题。保存报告不会修改原题、审批状态或正式分数。',
      ),
      t(
        'After a rubric edit, open History → Retest these answers with the current rubric. The original report remains intact. New ratings start blank. A changed prompt or study source calls for fresh answers.',
        '仅改评分项时，从 History 点 Retest these answers with the current rubric。原报告保留，新一轮从空白判分开始。题干或研究来源改变后需要新答案。',
      ),
    ],
  ]
  return `<section class="cl-how" id="cl-how">
    <div><p class="eyebrow">Studio · VISIT-01</p>
    <h2>${t('Try it in Studio', '在 Studio 里怎么操作')}</h2>
    <p>${t('These screenshots show the local development version. The study, responses and ratings are fictional. Open a step to inspect its controls.', '以下实机截图来自本地开发版，使用虚构试验和模拟回复、评分。展开各步查看具体按钮。')}</p></div>
    <div>${steps
      .map(
        ([image, title, body, note], index) => `<details>
      <summary><span>0${index + 1}</span> ${title}</summary>
      <p>${body}</p><p>${note}</p>
      <a href="./images/critic-${image}.jpg" target="_blank" rel="noopener"><img loading="lazy" src="./images/critic-${image}.jpg" alt="VISIT-01 · ${title}"/><span>${t('Full-size screenshot', '查看大图')} ↗</span></a>
    </details>`,
      )
      .join('')}</div>
  </section>`
}

export function criticLesson(app, t, step) {
  const items = cases(t)
  const index = Number.isInteger(step) && step >= 0 && step < items.length ? step : 0
  const d = items[index]
  const state = examples.get(index) ?? { vote: null, revised: false }
  examples.set(index, state)
  const score = tally(d, false)
  const after = tally(d, true)
  const link = '../#' + d.study.toLowerCase() + '/' + d.item
  const labels = [t('A earns more', 'A 分高'), t('Same score', '同分'), t('B earns more', 'B 分高')]
  app.innerHTML = `<article class="cl-page">
    <div class="cl-head">
      <div><div class="eyebrow">Critic Agent <i></i> ${t('Interactive exercise', '交互练习')}</div>
      <h1>${t('Put the rubric to the test', '试试评分表能不能分出好坏')}</h1>
      <p>${t('The critic looks for ways a rubric could reward omissions or penalize good answers. A judge grades the answer. A human decides what to change.', 'Critic 尝试找出能蒙混过关的漏答和可能被误扣分的好答案。Judge 按评分项打分，最后由人决定是否修改。')}</p></div>
      <button type="button" class="secondary" data-cl="how">${t('Studio walkthrough ↓', '查看操作图解 ↓')}</button>
    </div>
    <nav class="cl-tabs" aria-label="${t('Comparison cases', '对照题目')}">
      ${items.map((c, i) => `<a href="#critic/${i + 1}" ${index === i ? 'aria-current="step"' : ''}><span>0${i + 1}</span>${c.topic}</a>`).join('')}
    </nav>
    <div class="cl-grid">
      <section class="cl-question">
        <div class="cl-meta"><a href="${link}">${d.study} · ${d.item} ↗</a>
        <small>${t('Adapted public question', '公开题改写')}</small></div>
        <h2>${d.title}</h2><p class="cl-prompt">${d.prompt}</p>
        <div class="cl-common"><h3>${t('Both answers say', '两份答案的共同部分')}</h3><p>${d.shared}</p></div>
        <div class="cl-pair">
          ${['a', 'b'].map((key) => `<div><b>${key.toUpperCase()}</b><p class="${d.absent === key ? 'cl-ends' : ''}">${d[key]}</p></div>`).join('')}
        </div>
        <aside>${t('Synthetic answers. Scores below use assumed marks and v1 Add weights. No live model runs on this page.', '答案为教学构造。得分使用假设的逐项判定和 v1 的 Add 权重。网页不会调用模型。')}</aside>
      </section>
      <section class="cl-score" aria-label="${t('Score comparison', '分数对比')}">
        <h3>${t('Which answer deserves more credit?', '你认为哪份答案应该得分更高？')}</h3>
        <div class="cl-vote">${labels.map((label, i) => `<button type="button" data-vote="${i}" aria-pressed="false">${label}</button>`).join('')}</div>
        <div class="cl-result" aria-live="polite"></div>
      </section>
    </div>
    <div class="cl-next"><a href="#">← ${t('All tutorials', '所有教程')}</a>
      <a class="primary" href="${index === 2 ? '#review/1' : '#critic/' + (index + 2)}">${index === 2 ? t('Continue to human review', '进入人工复核教程') : t('Next comparison', '下一组对照')} →</a>
    </div>
    ${demoSteps(t)}
    <footer class="cl-foot">${t('Sources', '核对依据')} · <a href="${link}">${t('Public question and rubric', '公开题干和评分表')} ↗</a> · <a href="${d.sap}" target="_blank" rel="noopener">SAP ↗</a> · <a href="https://github.com/BBSW-org/TrialDesignBench/blob/084391c1765dfb93534a951f31ceba70b5c8279f/src/trialdesignbench/scoring.py" target="_blank" rel="noopener">${t('v1 scoring code', 'v1 计分代码')} ↗</a></footer>
  </article>`
  const result = app.querySelector('.cl-result')
  const buttons = app.querySelectorAll('[data-vote]')
  function reveal(focus = false) {
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === state.vote)))
    if (state.vote === null) {
      result.innerHTML = `<div class="cl-wait"><div aria-hidden="true"><b>A</b><span>?</span><b>B</b></div><h3>${t('Make a prediction', '先试着判一次')}</h3><p>${t('Choose above to reveal the original marks. Then try a proposed edit on the same two answers.', '点上方任一选项，查看原评分表的逐项判定，再看只改评分表能否改变结果。')}</p></div>`
      return
    }
    const original = score.a === score.b ? 1 : score.a > score.b ? 0 : 2
    const current = state.revised ? after : score
    const mark = (v, w) => (v ? `<td class="cl-pass">+${w}</td>` : '<td>0</td>')
    result.innerHTML = `<div class="cl-prediction">${t('Your call', '你的判断')} · ${labels[state.vote]} <span>${t('Original simulation', '原表模拟')} · ${labels[original]}</span></div>
    <div class="cl-switch">
      <button data-mode="0" aria-pressed="${!state.revised}">${t('Original rubric', '原评分表')}</button>
      <button data-mode="1" aria-pressed="${state.revised}">${t('Try a revision', '试改后重测')}</button>
    </div>
    <table class="cl-table">
      <thead><tr><th scope="col">${t('Assumed points', '模拟得分')}</th>${['a', 'b'].map((k) => `<th scope="col">${k.toUpperCase()}<strong>${current[k]}/${current.max}</strong></th>`).join('')}</tr></thead>
      <tbody>${current.rows.map((row) => `<tr class="${d.extra === row ? 'cl-new' : ''}"><th scope="row">${row === d.extra ? '+ ' : ''}${row[0]}</th>${mark(row[2], row[1])}${mark(row[3], row[1])}</tr>`).join('')}
      ${!state.revised && d.deduct ? `<tr class="cl-ignored"><th scope="row">${d.deduct}</th><td colspan="2">${t('Ignored', '不计分')}</td></tr>` : ''}</tbody>
    </table>
    <div class="cl-advice"><h3>${state.revised ? t('Reviewer proposal', '供人复核的改法') : t('Critic finding', 'Critic 会提醒什么')}</h3><p>${state.revised ? d.change : d.finding}</p></div>
    <p class="cl-caveat">${d.note}</p>
    <button class="cl-reset" data-reset>${t('Try again', '重新判断')} ↺</button>`
    result.querySelectorAll('[data-mode]').forEach(
      (b) =>
        (b.onclick = () => {
          state.revised = b.dataset.mode === '1'
          reveal(true)
        }),
    )
    result.querySelector('[data-reset]').onclick = () => {
      state.vote = null
      state.revised = false
      reveal()
      buttons[0].focus()
    }
    if (focus) result.querySelector('[aria-pressed=true]').focus({ preventScroll: true })
  }
  buttons.forEach(
    (b, i) =>
      (b.onclick = () => {
        state.vote = i
        state.revised = false
        reveal()
      }),
  )
  app.querySelector('[data-cl="how"]').onclick = () => {
    const first = app.querySelector('.cl-how details')
    first.open = true
    first.querySelector('summary').focus({ preventScroll: true })
    app.querySelector('.cl-how').scrollIntoView({ block: 'start' })
  }
  reveal()
}
