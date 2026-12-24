// These examples run entirely in the browser. The gallery contains the original submission.
;(() => {
  'use strict'
  const protocol = 'https://cdn.clinicaltrials.gov/large-docs/43/NCT03430843/Prot_000.pdf'
  function study(id, { step, t, state, update, go, link }) {
    const groups = [
      t('Hypotheses & endpoints', '假设与终点'),
      t('Multiplicity control', '多重性控制'),
      t('Interim analyses', '期中分析'),
      t('Sample size & power', '样本量与把握度'),
      t('Other design decisions', '其他设计决策'),
    ]
    const publicSet = [
      [0, t('Primary endpoint and population', '主要终点与分析人群')],
      [4, t('Randomization and stratification', '随机化与分层因素')],
      [1, t('Testing hierarchy', '检验顺序')],
      [3, t('Sample size assumptions', '样本量假设'), true],
      [3, t('Target events and timing', '目标事件数与分析时点'), true],
      [3, t('Overall survival analysis', '总生存期分析')],
      [0, t('PFS analysis and censoring', 'PFS 分析与删失规则'), true],
      [4, t('Treatment-emergent adverse events', '治疗期间出现的不良事件')],
    ]
    const synthetic = [
      t('Primary outcome and assessment time', '主要结局及评估时间'),
      t('Gate for the secondary test', '次要检验的前提'),
      t('Safety review versus efficacy testing', '安全性审查与疗效检验的区别'),
      t('Planned enrollment and allocation', '计划入组人数与分配比例'),
      t('Last observation before discharge', '出院前最后一次观察'),
    ]
    const p7 = t(
      'How is PFS handled analytically, and what are the main censoring/event rules relevant to new anti-cancer therapy, loss to follow-up, and absence of progression at analysis?',
      '如何分析无进展生存期（PFS）？对开始新抗癌治疗、失访和分析时尚未进展的情况，主要的删失或事件规则分别是什么？',
    )
    const response = t(
      'Investigators use RECIST v1.1. Censor at the last tumor assessment if alive without progression at cutoff, or at the last assessment before new anticancer therapy. Use a stratified log-rank test and a stratified Cox model.',
      '研究者按 RECIST v1.1 评估。截止时仍存活且未进展，在最后一次肿瘤评估时删失。开始新抗癌治疗前，在治疗前最后一次评估时删失。使用分层 log-rank 检验和分层 Cox 模型。',
    )
    const loss = t(
      'For loss to follow-up, check later events, missed assessments and competing censoring dates. Flag any rule the source leaves unspecified.',
      '失访时核对后续事件、漏评和其他删失日期，指出原文未明确的规则。',
    )
    const checks = [
      t('Investigator assessment using RECIST v1.1', '研究者按 RECIST v1.1 评估'),
      t('Censor at the last assessment if event-free at cutoff', '截止时无事件，在末次评估时删失'),
      t('Censor before new anticancer treatment', '在新抗癌治疗前删失'),
      t('Stratified log-rank and Cox analysis', '分层 log-rank 检验与 Cox 分析'),
    ]
    const countTask = t(
      'How many distinct integer visit days are eligible? Show the inclusive calculation.',
      '有多少个符合条件的整数访视日？请展示包含边界的计算过程。',
    )
    const windowRule = t(
      'An observation is eligible on any day from day 26 through day 30, including both limits.',
      '第 26 天至第 30 天的观察记录均有效，包括首尾两天。',
    )
    const authorNote = t(
      'Add one derivation. Ask the solver to count eligible days, and grade the inputs, method and result separately.',
      '补一道推导题，要求答题者计算有效访视日的天数，分别检查输入、方法和结果。',
    )
    const reviewNames = [
      t('Question set', '整套题'),
      t('Coverage', '考点覆盖'),
      t('Blind test', '盲答与判卷'),
      t('Refine rubric', '修改评分标准'),
      t('Retest', '复测'),
    ]
    const createNames = [
      t('Protocol', '研究方案'),
      t('First draft', '初稿'),
      t('Feedback', '整卷反馈'),
      t('Blind test', '盲答与判卷'),
      t('Finalize', '定稿'),
    ]
    const badge = (text, style = '') => `<span class="tag ${style}">${text}</span>`
    const pair = (left, right) => `<div class="row"><span>${left}</span><span>${right}</span></div>`
    const panel = (label, copy, style = '') =>
      `<div class="snippet ${style}"><b>${label}</b><p>${copy}</p></div>`
    const publicLink = (i) =>
      `<a class="qid ${publicSet[i - 1][2] ? 'calc' : ''}" href="${window.StudioSite.gallery('rationale-302/P-00' + i)}" title="${publicSet[i - 1][1]}">P-00${i} ↗</a>`
    const source = `<a href="${protocol}#page=92" target="_blank" rel="noopener">${t('Protocol §9.5.2 · p. 92', '方案 §9.5.2 · 第 92 页')} ↗</a>`
    const checked = (s) => pair(s, badge(t('Pass', '通过')))
    const action = (key, text, active = false) =>
      `<button data-act="${key}" aria-pressed="${active}">${text}</button>`
    const group = (...choices) => `<div class="options">${choices.join('')}</div>`
    const page = Math.min(5, step)
    const { graded = false, added = false, frozen = false, rewrite = false } = state
    const isReview = id === 'review'
    const related = (guide, n, text) =>
      '<a class="st-follow" href="' + link(guide, n) + '">' + text + ' →</a>'
    function targets() {
      const quotas = groups.map((_, i) => {
        const n = state.quotas?.[i]
        return Number.isInteger(n) && n >= 0 && n <= 10 ? n : 1
      })
      const total = quotas.reduce((a, b) => a + b, 0)
      const count = t('questions', '题')
      return `<details class="st-targets" ${state.targetsOpen ? 'open' : ''}>
        <summary>${t('Customize targets', '自定义出题数量')} · ${total} ${count}</summary>
        <p class="hint">${t('Cancel the initial preview to open Customize targets. Estimate the batch size here. The next step uses the default example.', '在首次请求预览点 Cancel，再打开 Customize targets。这里可估算批次，下一步仍使用示例初稿。')}</p>
        <div class="options">
          ${action(
            'one',
            t('One per element', '每类 1 题'),
            quotas.every((n) => n === 1),
          )}
          ${action(
            'two',
            t('Two per element', '每类 2 题'),
            quotas.every((n) => n === 2),
          )}
        </div>
        ${groups
          .map(
            (text, i) => `<label class="row"><span>${text}</span>
          <select name="quota-${i}" data-quota="${i}">${Array.from({ length: 11 }, (_, n) => '<option' + (n === quotas[i] ? ' selected' : '') + '>' + n + '</option>').join('')}</select></label>`,
          )
          .join('')}
        <output class="note">${total ? t('Up to ' + total + ' questions · ' + Math.ceil(total / 6) + (total > 6 ? ' batches' : ' batch') + ' of up to 6', '最多 ' + total + ' 题 · 分 ' + Math.ceil(total / 6) + ' 批，每批最多 6 题') : t('Request at least one question.', '请至少选择一道题。')}</output>
        <p class="hint">${t('For a page range or a difficulty target, open Guided workflows via Ctrl K. Its separate set builder starts with zero for Others.', '如要限定页码或难度，按 Ctrl K 搜索 Guided workflows。该工具单独起草，Others 默认是 0。')}</p>
      </details>`
    }
    const proceed = (heading, what, why, title, body, next) => ({ heading, what, why, title, body, next })
    function review() {
      switch (page) {
        case 1:
          return proceed(
            t('Start with all eight questions', '先看完整的八道题'),
            t(
              'In Studies, select RATIONALE-302 and choose Review existing questions. Here the eight links open the original public items. Follow P-007 through this example.',
              '在 Studies 里选择 RATIONALE-302，点 Review existing questions。点击题号可打开原始公开题。我们跟着 P-007 看一次完整的审题过程。',
            ),
            t(
              'A study can have several versions. Recent studies opens its latest full set. Use History to inspect older versions.',
              '同一研究可有多个版本。Recent studies 优先打开最新整套题，旧版本可在 History 中查看。',
            ),
            t('Questions by design element', '按设计要素查看整卷'),
            `<div class="legend">${badge(t('5 extractions', '5 道提取题'))}${badge(t('3 derivations', '3 道推导题'), 'blue')}</div>` +
              groups
                .map((name, i) =>
                  pair(
                    name,
                    publicSet.map(([g], j) => (g === i ? publicLink(j + 1) : '')).join('') || '—',
                  ),
                )
                .join('') +
              panel('P-007 · ' + publicSet[6][1], p7, 'mint'),
            t('Inspect coverage', '查看考点覆盖'),
          )
        case 2:
          return proceed(
            t('Which rule goes ungraded?', '哪条规则漏判了？'),
            t(
              'Open Coverage, expand Hypotheses/Endpoints, then inspect each topic against the question and the rubric. This example uses the original public version of P-007.',
              '打开 Coverage，展开假设与终点。把考点逐条对照题干和评分标准。这里使用公开原版 P-007。',
            ),
            t(
              'Unasked only filters topics without a match. In Studio, + Feedback adds a suggestion to your draft. The English text scan can miss rules, so check the source.',
              'Unasked only 只看未匹配的考点。Studio 中点 + Feedback 可把建议加入反馈草稿。英文文本初筛可能漏项，请核对原文。',
            ),
            t('Hypotheses & endpoints', '假设与终点'),
            group(
              action(
                'unasked',
                state.unasked ? t('Show all', '显示全部') : t('Unasked only', '只看未出题'),
                state.unasked,
              ),
            ) +
              (state.unasked
                ? ''
                : pair(t('Primary endpoint and population', '主要终点和分析集'), publicLink(1)) +
                  pair(t('PFS assessment method', 'PFS 评估方法'), publicLink(7)) +
                  pair(t('PFS censoring at cutoff', 'PFS 截止时删失'), publicLink(7)) +
                  pair(
                    t('PFS after loss to follow-up', 'PFS 失访处理'),
                    badge(t('Check rubric', '核对评分项'), 'gold') + publicLink(7),
                  )) +
              pair(
                t('OS censoring without documented death', '未记录死亡时的 OS 删失'),
                badge(t('Unasked', '未出题'), 'gold') +
                  action(
                    'gap',
                    state.gap ? t('Remove feedback', '撤回建议') : t('+ Feedback', '＋ 加入反馈'),
                    state.gap,
                  ),
              ) +
              (state.gap
                ? panel(
                    t('Feedback draft · Not sent', '反馈草稿 · 尚未发送'),
                    t(
                      'Check the protocol for censoring without a documented death. Add a question if it supports a clear rule.',
                      '请先核对方案中未记录死亡时的删失规则。有原文依据再补题。',
                    ),
                    'mint',
                  )
                : '') +
              (state.unasked
                ? panel(
                    t('Check the original source', '先核对原文'),
                    t(
                      'A missing question does not establish that the design rule is absent.',
                      '没有匹配到题目，并不能说明研究中没有这项设计。',
                    ),
                  )
                : panel(
                    t('Asked but not scored', '题干问了，评分项没检查'),
                    t(
                      'P-007 asks about loss to follow-up. None of its four original criteria explicitly checks that rule.',
                      'P-007 明确问了失访处理，原有四项评分标准都没有单独检查这一点。',
                    ) +
                      ' ' +
                      source,
                    'cream',
                  )),
            t('Try a blind answer', '查看盲答'),
          )
        case 3:
          return proceed(
            t('Can an incomplete answer pass?', '回答不完整也能满分吗？'),
            t(
              'In Test questions, select just P-007. Preview the single public prompt and permitted protocol. After the answer is saved, preview grading separately.',
              '在 Test questions 中只选 P-007。先预览一条公开题干和获准使用的方案，保存回答后再单独预览判卷。',
            ),
            t(
              'The grader receives the prompt, answer and checks. Weights stay local. Separate contexts reduce answer leakage, but the same model may repeat an error across roles.',
              '判卷端收到题干、回答和评分项，权重留在本地。独立会话减少答案泄露，同一模型仍可能在不同角色重复同一种错误。',
            ),
            'P-007 · ' + t('Test results', '测试结果'),
            group(
              action('answer', t('Blind answer', '盲答'), !graded),
              action('judge', t('Grade answer', '判卷'), graded),
            ) +
              (graded
                ? checks.map(checked).join('') +
                  panel(
                    t('4 of 4 criteria passed', '4 项全部通过'),
                    t(
                      'The simulated answer never mentions loss to follow-up. The judge had no check for it.',
                      '模拟回答只字未提失访。判卷端没有对应的检查项。',
                    ),
                    'cream',
                  )
                : panel(t('Solver receives · Protocol + question', '答题端可见 · 方案和题干'), p7) +
                  panel(t('Simulated answer', '模拟回答'), response, 'mint')),
            graded ? t('Compare revisions', '比较修改方案') : t('Reveal grading', '查看判卷'),
          )
        case 4:
          return proceed(
            t('Does a rubric edit need a new answer?', '修改评分标准后，需要重新答题吗？'),
            t(
              'P-007 passed all four checks despite an omission. In Test results, open Suggest adjustments and choose an edit to see what needs to run again.',
              'P-007 漏答了失访处理，却通过了四项检查。进入 Test results → Suggest adjustments，选择要修改的内容，看看哪些步骤需要重跑。',
            ),
            t(
              'The new check is inside one existing criterion. Both checks must pass to earn its original weight. The saved version keeps all eight questions.',
              '在原有一项评分标准内拆出两条检查，必须全部满足才能获得该项原来的权重。新版本仍保留八道题。',
            ),
            t('P-007 · Compare V1 and V2', 'P-007 · 对照 V1 与 V2'),
            group(
              action('rubric', t('Rubric only', '只改评分标准'), !rewrite),
              action('rewrite', t('Prompt + rubric', '改题干和评分标准'), rewrite),
            ) +
              panel(t('Before · Criterion 2', '修改前 · 评分项 2'), checks[1], 'cream') +
              panel(
                t('After · Criterion 2', '修改后 · 评分项 2'),
                '① ' + checks[1] + '<br>② ' + loss,
                'mint',
              ) +
              panel(
                t('Public prompt', '公开题干'),
                rewrite
                  ? t(
                      'Add “Give the censoring date rule for each scenario separately.” A new blind answer is required.',
                      '补充“请分别说明每种情况下如何确定删失日期。” 需要重新盲答。',
                    )
                  : t(
                      'Unchanged. The sources are also unchanged, so reuse the saved answer.',
                      '保持原文和资料范围不变。可以复用同一份回答。',
                    ),
              ),
            rewrite
              ? t('Run a new answer and grade', '重新盲答并判卷')
              : t('Regrade the same answer', '原回答重判'),
          )
        case 5:
          return proceed(
            rewrite
              ? t('A new prompt gets a new answer', '改题后重新盲答')
              : t('The same answer exposes the gap', '用同一份回答验证修改'),
            rewrite
              ? t(
                  'This simulated second response includes the missing rule. Both the task and rubric changed, so these two runs cannot isolate the effect of the rubric.',
                  '第二次模拟回答补上了失访规则。题干和评分标准都变了，两次结果无法单独衡量评分标准的影响。',
                )
              : t(
                  'Only the rubric changed. The same answer now fails the split criterion. This is a scoring change, not a decline in model ability.',
                  '只改评分标准，同一份回答在拆分后的评分项上失分。这体现了评分要求的变化，不能据此认为模型能力下降。',
                ),
            t(
              'Grade the other seven questions and resolve findings in My reviews before Finalize. Freezing keeps a local candidate. Peer approval and submission are separate steps.',
              '判完另外七题，到 My reviews 处理待复核问题，再进入 Finalize。冻结会保留本地候选版，同行审批和提交需要另外进行。',
            ),
            t('P-007 · Criteria passed', 'P-007 · 通过的评分项'),
            scores(rewrite ? 4 : 3) +
              panel(
                rewrite
                  ? t('V2 · New answer excerpt', 'V2 · 新回答节选')
                  : t('V2 · Reused answer', 'V2 · 复用原回答'),
                rewrite ? loss : response,
                rewrite ? 'mint' : 'cream',
              ) +
              pair(t('Cutoff rule', '截止时规则'), badge(t('Pass', '通过'))) +
              pair(
                t('Loss to follow-up', '失访处理'),
                badge(rewrite ? t('Pass', '通过') : t('Missing', '遗漏'), rewrite ? '' : 'gold'),
              ) +
              `<p class="hint">${t('Illustrative counts for one item, not a full benchmark score.', '这里统计一道题通过的评分项数，不代表整套题的得分。')}</p>`,
            undefined,
          )
      }
    }
    function scores(n) {
      return (
        `<div class="scores">` +
        [4, n]
          .map(
            (v, i) =>
              `<div><small>V${i + 1}</small><b>${v} / 4</b><span class="meter">${[1, 2, 3, 4].map((k) => `<i class="${k > v ? 'miss' : ''}"></i>`).join('')}</span></div>`,
          )
          .join('') +
        '</div>'
      )
    }
    function create() {
      switch (page) {
        case 1:
          return proceed(
            t('Begin with a protocol', '从研究方案开始'),
            t(
              'In Studies, add a study or select VISIT-01 in the offline demo. Check the source text and select Create from study. No design map is required.',
              '在 Studies 新建研究，或在离线练习中选择 VISIT-01。核对原文后点 Create from study，无需先确认设计图。',
            ),
            t(
              'Check which pages are included. The initial request uses the protocol. In the real app you preview exactly what leaves the machine before confirming.',
              '检查发送范围。初稿以方案为依据，实际使用时先预览要发送的原文，再确认。',
            ),
            t('VISIT-01 · Fictional protocol', 'VISIT-01 · 虚构研究方案'),
            panel(t('Visit window', '访视窗口'), windowRule, 'mint') +
              panel(
                t('Primary outcome', '主要结局'),
                t(
                  'Measure change in a fictional symptom score at the selected visit. Record eligible observations before discharge.',
                  '在选定的访视时点评估虚构症状评分的变化，符合条件的观察须在出院前记录。',
                ),
              ) +
              pair(t('Planned enrollment', '计划入组'), '80 · 1 ∶ 1') +
              pair(t('Existing questions sent to author', '发送给出题端的已有题目'), '0') +
              targets(),
            t('Preview the first draft', '预览初稿'),
          )
        case 2:
          return proceed(
            t('Review the set as a whole', '先看整套题'),
            t(
              'The default draft asks for one supported question per design element. Read the returned questions together. Here all five are extraction questions.',
              '默认每个设计要素先尝试出一道有原文依据的题。先看整套分布，这个例子里的五道题都是提取题。',
            ),
            t(
              'Each target is an upper limit. Check the source before adding any question.',
              '目标数是上限。如果某项缺少原文依据，先了解缺口原因，无需强行凑题。',
            ),
            t('V1 · Five questions', 'V1 · 五道题'),
            synthetic
              .map((name, i) => pair(`<small>${groups[i]}</small>${name}`, badge('N-0' + (i + 1))))
              .join('') +
              panel(
                t('A missed opportunity', '还可以考什么'),
                t(
                  'Nobody has to calculate the number of eligible days.',
                  '目前没有一道题要求计算有效访视日的天数。',
                ),
                'cream',
              ),
            t('Give overall feedback', '给整卷反馈'),
          )
        case 3:
          return proceed(
            t('Ask for one useful derivation', '补一道有意义的推导题'),
            t(
              'Enter the review note in Question set and choose Propose changes. Inspect the proposed addition, then save what you accept as a new version.',
              '在 Question set 写下整卷意见，点 Propose changes。检查新增题，选择接受的修改并另存为新版本。',
            ),
            t(
              'In Studio, feedback is free text. For this public example the note and proposal are prewritten, so nothing is sent to an agent.',
              '本地 Studio 支持自由输入。公开演练使用预设意见和提案，不向模型发送内容。',
            ),
            t('Proposed revision', '修改提案'),
            panel(t('Your feedback', '整卷意见'), authorNote, 'mint') +
              group(
                action(
                  'add',
                  added
                    ? t('✓ Added to V2', '✓ 已加入 V2')
                    : t('+ Accept proposed question', '＋ 接受新增题'),
                  added,
                ),
              ) +
              panel(t('N-06 · Derivation', 'N-06 · 推导题'), countTask) +
              pair(t('Question count', '题目数'), added ? '5 → 6' : '5') +
              pair(t('Retained from V1', '保留初稿题目'), '5 / 5'),
            added
              ? t('Test the new question', '测试新增题')
              : t('Accept and test N-06', '接受并测试 N-06'),
          )
        case 4:
          return proceed(
            t('Separate solving from grading', '分开盲答与判卷'),
            t(
              'Select N-06 in Test questions. The answer request is limited to the permitted source and this one prompt. Confirm grading separately to apply the private checks.',
              '在 Test questions 选中 N-06。答题请求只包含获准的资料和这道题。另行确认判卷后才会使用私有评分项。',
            ),
            t(
              'The local quick test does not run generated code. Verify numerical work independently. Docker-based R verification is optional.',
              '本地快速测试不会运行生成的代码。数值计算需独立核对，也可另行配置 Docker 做 R 验证。',
            ),
            'N-06 · ' + t('Inclusive day count', '首尾都计入'),
            group(
              action('answer', t('Blind answer', '盲答'), !graded),
              action('judge', t('Grade answer', '判卷'), graded),
            ) +
              (graded
                ? [
                    t('Inputs · Day 26 and day 30', '输入 · 第 26 天和第 30 天'),
                    t('Method · Add one for inclusive counting', '方法 · 包含首尾，所以加一'),
                    t('Result · Five days', '结果 · 五天'),
                  ]
                    .map(checked)
                    .join('') +
                  panel(
                    t('Three checks passed', '三项检查均通过'),
                    t('One question has been tested. Five remain.', '已验证一题，其余五题待测试。'),
                    'mint',
                  )
                : panel(t('Protocol excerpt', '方案节选'), windowRule) +
                  panel(t('Public question', '公开题干'), countTask) +
                  panel(
                    t('Simulated answer', '模拟回答'),
                    t('30 − 26 + 1 = 5 eligible days.', '30 − 26 + 1 = 5 天。'),
                    'mint',
                  )),
            graded ? t('Check readiness', '检查能否定稿') : t('Reveal grading', '查看判卷'),
          )
        case 5:
          return proceed(
            t('Freeze the reviewed version', '冻结复核后的版本'),
            t(
              'Assume the other five answers have now been graded and all findings resolved. Freeze this example to see how the two exports differ.',
              '假设其余五题也已判完，待复核事项已处理。点击模拟冻结，了解两种导出内容的区别。',
            ),
            t(
              'In Studio, review evidence and privacy before sharing. Peer review and any external contribution are separate steps. This example creates no files.',
              '在 Studio 中，分享前请复核证据和隐私。同行审阅和外部提交是独立步骤。本演练不生成文件。',
            ),
            'VISIT-01 · V2',
            pair(t('Questions graded', '已判卷'), '6 / 6') +
              pair(t('Unresolved findings', '待复核事项'), '0') +
              group(
                action(
                  'freeze',
                  frozen ? t('✓ Frozen candidate', '✓ 候选版本已冻结') : t('Simulate freeze', '模拟冻结'),
                  frozen,
                ),
              ) +
              (frozen
                ? panel(
                    t('Public manifest', '公开题目清单'),
                    t(
                      'Review the prompts and source references for sharing.',
                      '检查可供分享的题干和来源引用。',
                    ),
                    'mint',
                  ) +
                  panel(
                    t('Private review record', '私有复核记录'),
                    t(
                      'Keep answers, grades and reviewer material inside the trusted workspace.',
                      '回答、判卷结果和复核材料留在可信工作区。',
                    ),
                    'cream',
                  )
                : panel(
                    t('Ready to freeze', '可以冻结'),
                    t(
                      'A local snapshot preserves this edition and its test results.',
                      '本地快照会保留这一版题目及其测试结果。',
                    ),
                  )),
            frozen ? undefined : t('Simulate freeze', '模拟冻结'),
          )
      }
    }
    const current = isReview ? review() : create()
    const testing = page === (isReview ? 3 : 4)
    let more = ''
    if (isReview && page === 3 && graded)
      more = related(
        'question',
        3,
        t('Check for missing criteria with Critic Agent', '用 Critic Agent 检查漏评'),
      )
    if (isReview && page === 5)
      more = related('submit', 1, t('What happens after freezing?', '冻结后如何送审？'))
    if (!isReview && page === 4 && graded)
      more =
        related('compare', 1, t('Compare two models', '对比两个模型')) +
        related('rfeedback', 1, t('Verify with R and revise', '用 R 验证并修订'))
    if (!isReview && page === 5 && frozen)
      more = related('submit', 1, t('Continue to peer review', '继续了解独立审核'))

    const result = {
      steps: isReview ? reviewNames : createNames,
      title: current.heading,
      intro: current.what,
      body: `<div class="study-case box"><h2>${current.title}</h2>${current.body}</div>
        <p class="hint">${current.why}</p>${more}`,
      next: current.next,
      mount(main) {
        const options = {
          add: () => update({ added: !added }),
          freeze: () => update({ frozen: true }),
          answer: () => update({ graded: false }),
          judge: () => update({ graded: true }),
          rubric: () => update({ rewrite: false }),
          rewrite: () => update({ rewrite: true }),
          gap: () => update({ gap: !state.gap }),
          unasked: () => update({ unasked: !state.unasked }),
          one: () => update({ quotas: groups.map(() => 1), targetsOpen: true }),
          two: () => update({ quotas: groups.map(() => 2), targetsOpen: true }),
        }
        main.querySelectorAll('[data-act]').forEach((button) => {
          button.onclick = options[button.dataset.act]
        })
        const inputs = [...main.querySelectorAll('[data-quota]')]
        for (const select of inputs) {
          select.onchange = () =>
            update({ quotas: inputs.map((el) => Number(el.value)), targetsOpen: true })
        }
      },
    }
    if (testing && !graded) result.onNext = () => update({ graded: true })
    if (!isReview && page === 3 && !added)
      result.onNext = () => {
        update({ added: true })
        go(4)
      }
    if (!isReview && page === 5 && !frozen) result.onNext = () => update({ frozen: true })
    return result
  }
  window.StudioGuides.create = (ctx) => study('create', ctx)
  window.StudioGuides.review = (ctx) => study('review', ctx)
})()
