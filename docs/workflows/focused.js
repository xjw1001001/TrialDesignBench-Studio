// Local teaching examples. Controls change only the example shown in this guide.
;(() => {
  const guides = window.StudioGuides
  const box = (label, body) => `<div class="box fx-example"><strong>${label}</strong>${body}</div>`
  const row = (name, value) => `<div class="fx-row"><span>${name}</span><b>${value}</b></div>`
  const note = (text) => `<div class="note">${text}</div>`
  const hint = (text) => `<p class="hint">${text}</p>`
  const more = (label, body) => `<details class="fx-more"><summary>${label}</summary>${body}</details>`
  const action = (key, value, label, active) =>
    `<button type="button" class="btn" data-fx="${key}" data-value="${value}"${active === undefined ? '' : ` aria-pressed="${active}"`}>${label}</button>`
  const options = (key, labels, selected, offset = 0) =>
    `<div class="fx-options">${labels.map((label, i) => action(key, i + offset, label, i + offset === selected)).join('')}</div>`
  const pick = (index, length, fallback = 0) =>
    Number.isInteger(index) && index >= 0 && index < length ? index : fallback
  const route = (ctx, id, step, label) => `<a class="fx-link" href="${ctx.link(id, step)}">${label} →</a>`

  function chapter(ctx, labels, render) {
    const current = pick(ctx.step - 1, labels.length) + 1
    const [title, intro, body] = render(current)
    return {
      steps: labels,
      title,
      intro,
      body: `<div class="fx-content">${body}</div>`,
      mount(main) {
        for (const control of main.querySelectorAll('button[data-fx]')) {
          control.onclick = () => {
            const { fx, value } = control.dataset
            ctx.update({ [fx]: Number(value) })
          }
        }
      },
    }
  }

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
        rows: [
          yes(t('Identifies OS', '指出 OS'), 3),
          yes(t('Identifies ITT', '指出 ITT'), 3),
          [t('Defines the OS time origin and event', '说明 OS 的起点和事件'), 2, false, true],
        ],
        drop: 2,
        finding: t(
          'A answers both explicit questions but loses two points for an unrequested definition. Studio’s local checks missed this mismatch. A reviewer should ask the author which skill the question is meant to test.',
          'A 回答了题干明示的两问，仍可能因为没写定义丢掉 2 分。本次本地规则检查没有识别这处不一致。评审人需要向作者确认到底想考哪项能力。',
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

  function critique(ctx) {
    const { t, state } = ctx
    const list = cases(t)
    const index = pick(state.criticCase - 1, list.length)
    const item = list[index]
    const key = 'vote' + index
    const vote = pick(state[key], 3, -1)
    const modeKey = 'mode' + index
    const revised = state[modeKey] === 1
    const labels = [
      t('A scores higher', 'A 得分更高'),
      t('Same score', '得分相同'),
      t('B scores higher', 'B 得分更高'),
    ]
    const rows = item.rows.filter((_, i) => !revised || i !== item.drop)
    if (revised && item.extra) rows.push(item.extra)
    const total = rows.reduce((sum, entry) => sum + entry[1], 0)
    const score = (col) => rows.reduce((sum, entry) => sum + (entry[col] ? entry[1] : 0), 0)
    const result = score(2) === score(3) ? 1 : score(2) > score(3) ? 0 : 2
    const study = item.study.toLowerCase()
    const url = window.StudioSite.gallery(`${study}/${item.item}`)
    return [
      item.title,
      t(
        'Ctrl K → Critic Agent. Compare constructed answers with fixed verdicts. These scores illustrate Add weights only.',
        'Ctrl K → Critic Agent。下面用构造的回答和预设判定，演示 Add 评分项如何影响得分。',
      ),
      options(
        'criticCase',
        list.map((x) => x.topic),
        index + 1,
        1,
      ) +
        box(
          `<a href="${url}">${item.study} · ${item.item} ↗</a>`,
          `<p>${item.prompt}</p>` +
            more(t('What both answers include', '两份回答的共同部分'), `<p>${item.shared}</p>`) +
            `<div class="fx-answers"><p><b>A</b> ${item.a}</p><p><b>B</b> ${item.b}</p></div>`,
        ) +
        `<b>${t('Predict the original scores', '先猜原标准下的得分差异')}</b>` +
        options(key, labels, vote) +
        (vote === -1
          ? ''
          : options(
              modeKey,
              [t('Original rubric', '原评分标准'), t('Revised rubric', '修改后')],
              Number(revised),
            ) +
            `<div class="fx-scores" role="status"><b>A　${score(2)}/${total}</b><b>B　${score(3)}/${total}</b><span>${labels[result]}</span></div>` +
            note(revised ? item.change : item.finding) +
            more(
              t('Inspect each check', '逐项查看得分'),
              `<table><thead><tr><th>${t('Criterion', '评分项')}</th><th>A</th><th>B</th></tr></thead><tbody>` +
                rows
                  .map(
                    ([name, weight, a, b]) =>
                      `<tr><td>${name}</td><td>${a ? weight : 0}</td><td>${b ? weight : 0}</td></tr>`,
                  )
                  .join('') +
                `</tbody></table>${item.deduct && !revised ? hint(item.deduct + ' · 0') : ''}`,
            ) +
            more(
              t('Check the evidence', '核对依据'),
              `<p>${item.note}</p><a href="${item.sap}" target="_blank" rel="noopener">SAP ↗</a>`,
            )) +
        hint(
          t(
            'These examples leave the public questions unchanged. Verify the source passages in Studio before using Ask Critic Agent.',
            '演练不会修改公开题库。在 Studio 使用 Ask Critic Agent 前，先核对原文片段。',
          ),
        ),
    ]
  }

  guides.question = (ctx) => {
    const { t, state: s } = ctx
    return chapter(
      ctx,
      [
        t('Choose a task', '选择任务'),
        t('Verify evidence', '核对证据'),
        'Critic Agent',
        t('Test a draft', '试答草稿'),
        t('Peer review', '同行复核'),
      ],
      (step) => {
        if (step === 1) {
          const mode = pick(s.task, 3)
          return [
            t('Which question are you working on?', '你要处理哪一道题？'),
            t(
              'Start in Studies for an editable set. For an independent proposal or review, open Guided workflows from Ctrl K.',
              '编辑整套题从 Studies 开始。单独提案或复核，可以用 Ctrl K 打开 Guided workflows。',
            ),
            options(
              'task',
              [
                t('Add to a set', '整卷补题'),
                t('New proposal', '单题提案'),
                t('Existing item', '复核原题'),
              ],
              mode,
            ) +
              [
                box(
                  'Question set → Add questions → Add manually',
                  t(
                    'Check Coverage for a missing topic first. To ask AI for a draft, use + Feedback and review the proposed change.',
                    '先在 Coverage 核实缺口。若要让 AI 补题，点 + Feedback，再审阅修改提案。',
                  ),
                ),
                box(
                  'Guided workflows → Propose a question',
                  t(
                    'Choose the study and a gap. In Verify evidence, link the passage before you open Write.',
                    '选定研究和考点，在 Verify evidence 链接原文，再进入 Write。',
                  ),
                ),
                box(
                  'Guided workflows → Review a question',
                  t(
                    'Read the original question, private answer and scoring criteria in First look. Record the gap before revising.',
                    '先在 First look 对照原题、私有答案和评分标准，记下缺口再修订。',
                  ),
                ),
              ][mode] +
              hint(
                t(
                  'For a frozen study release, begin from each item’s Open guided review to keep its link to that edition.',
                  '如果要提交一整套冻结题库，需从各题的 Open guided review 进入，保留与冻结版的关联。',
                ),
              ) +
              route(ctx, 'submit', 1, t('Review a frozen set', '复核整套冻结题库')),
          ]
        }
        if (step === 2) {
          const count = pick(s.evidence, 2)
          return [
            t('Does one passage support all four checks?', '一段证据能支撑四项评分吗？'),
            t(
              'The DAPA-HF authoring example uses SAP v3.0, sections 2.1.1 and 2.1.2, pages 17–18. Two fictional participants each need an efficacy and a safety classification.',
              'DAPA-HF 写题示例使用 SAP v3.0 第 17–18 页的 2.1.1、2.1.2 节。两名虚构受试者都要分别判断疗效和安全性分析分组。',
            ),
            box(
              t('Choose the linked evidence', '选择要关联的证据'),
              options(
                'evidence',
                [t('Efficacy only', '仅疗效规则'), t('Link both sections', '关联两节')],
                count,
              ) +
                row(t('Efficacy · randomized group', '疗效 · 随机分组'), '2 / 2') +
                row(t('Safety · treatment received', '安全性 · 实际用药'), count ? '2 / 2' : '0 / 2'),
            ) +
              note(
                count
                  ? t(
                      'The safety rule spans two pages. Check all three excerpts, then split the answer table into four independent criteria.',
                      '安全性规则跨页。核实三段摘录后，把答案表拆成四条独立评分项。',
                    )
                  : t(
                      'The efficacy rule alone cannot support the two safety checks. Link the second section too.',
                      '只看疗效规则，无法核实两条安全性评分项。试试关联两节。',
                    ),
              ) +
              hint(
                t(
                  'This SAP exercise is separate from the protocol-only release. To find it in Studio, use Studies → Study library → Add trial → DAPA-HF.',
                  '这个 SAP 练习单独进行。进入 Studies → Study library → Add trial 找到 DAPA-HF。仅限 Protocol 的提交另有要求。',
                ),
              ),
          ]
        }
        if (step === 3) return critique(ctx)
        if (step === 4) {
          const mode = pick(s.draft, 3)
          return [
            t('Test a missing branch', '试答能发现漏掉的分支吗？'),
            t(
              'In Write or Revise, open Try this draft. Confirm Preview model answer and Preview grading separately. Only the public question and protocol go to the solver.',
              '在 Write 或 Revise 展开 Try this draft。分别确认 Preview model answer 和 Preview grading。答题端只看到公开题干和方案。',
            ),
            box(
              t(
                'Fictional protocol · What happens to B when A succeeds or fails?',
                '虚构方案 · A 成功或失败时，B 分别怎么处理？',
              ),
              options(
                'draft',
                [t('Original', '原标准'), t('Split checks', '拆分评分项'), t('Fresh answer', '重新试答')],
                mode,
              ) +
                `<p>${t('“If A succeeds, test B.', '“若 A 成功，检验 B。')}${mode === 2 ? t(' If A fails, stop.', '若 A 失败，停止检验。') : ''}”</p>` +
                row(t('Test B after success', '成功后检验 B'), '+2') +
                (mode ? row(t('Stop after failure', '失败后停止'), mode === 2 ? '+2' : '0') : '') +
                row(t('Simulated score', '模拟得分'), ['2/2', '2/4', '4/4'][mode]),
            ) +
              note(
                [
                  t(
                    'Full marks, but the failure case is missing. Split out the second requirement.',
                    '原回答漏掉了失败分支，却拿到满分。试试拆分评分项。',
                  ),
                  t(
                    'The same answer now loses two points. A fixed sample isolates the rubric change.',
                    '固定同一份样例，新评分项能识别遗漏，少得 2 分。',
                  ),
                  t(
                    'The new answer covers both cases. A fresh run tests another response, so its score alone cannot isolate the effect of a rubric edit.',
                    '新回答覆盖了两种情形。换了回答，单看分数就无法判断评分标准本身的影响。',
                  ),
                ][mode],
              ) +
              hint(
                t(
                  'Use Rubric stress test to keep a sample fixed. A changed prompt or source requires a fresh blind answer.',
                  '用 Rubric stress test 固定样例。若改题干或答题资料，必须重新盲答。',
                ),
              ),
          ]
        }
        const ready = pick(s.qa, 2)
        return [
          t('What should the reviewer see?', '同行复核需要哪些依据？'),
          t(
            'Send for review locks a specific Guided revision. A different reviewer opens My reviews → Peer review and checks the change against the source.',
            'Send for review 会锁定本次 Guided 修订。另一位评审人进入 My reviews → Peer review，对照原文复核。',
          ),
          box(
            t(
              'A calculation changed after the last independent check.',
              '上一次独立复算后，计算方法发生了变化。',
            ),
            options(
              'qa',
              [t('Reuse the earlier check', '沿用旧核验'), t('Recheck this version', '核验当前版本')],
              ready,
            ),
          ) +
            note(
              ready
                ? t(
                    'Rerun the calculation independently. Verify units and tolerance, then review the evidence and each changed criterion before approval.',
                    '独立复算，核实单位与容差。批准前再核查证据与变更的各项评分标准。',
                  )
                : t(
                    'The older calculation cannot verify a new method. Request changes and retain the original report in Checkpoints.',
                    '旧结果无法验证新方法。点 Request changes 退回，在 Checkpoints 保留原记录。',
                  ),
            ) +
            route(ctx, 'submit', 2, t('Review a linked frozen question', '复核关联的冻结题目')),
        ]
      },
    )
  }

  guides.submit = (ctx) => {
    const { t, state: s } = ctx
    return chapter(
      ctx,
      [
        t('Freeze the set', '冻结整卷'),
        t('Check approvals', '逐题审批'),
        t('Inspect the bundle', '核对提交包'),
        t('Read the receipt', '核对回执'),
      ],
      (step) => {
        if (step === 1) {
          const scope = pick(s.scope, 2)
          return [
            t('Is the study ready for handoff?', '冻结后就能交接吗？'),
            t(
              'Resolve open findings and grade every question before Finalize → Freeze candidate. This creates a local candidate. Export files keeps the public manifest separate from private review material.',
              '判完所有题目并处理待复核问题后，进入 Finalize → Freeze candidate 冻结本地候选版。Export files 分开导出公开清单与私有复核资料。',
            ),
            box(
              t('Fictional frozen set · 3 questions', '虚构冻结版 · 3 道题'),
              options(
                'scope',
                [t('One question uses SAP', '一题使用 SAP'), t('All protocol-only', '全卷仅用 Protocol')],
                scope,
              ) +
                row(t('Local candidate', '本地候选版'), t('Frozen', '已冻结')) +
                row(
                  t('Source scope', '资料范围'),
                  scope ? t('Eligible', '符合要求') : t('Blocked', '不符合要求'),
                ),
            ) +
              note(
                scope
                  ? t(
                      'Open each frozen question and choose Open guided review. Use the exact same protocol and pages throughout.',
                      '打开冻结版的每一道题，点 Open guided review。全程沿用同一版 Protocol 和相同页面。',
                    )
                  : t(
                      'The frozen-set submission requires protocol-only sources and evidence for every item. Keep this version local. If changing scope, recheck support, rerun affected answers and freeze the new edition.',
                      '整卷提交要求所有题目的资料和证据均仅来自 Protocol。当前版留在本地。若改变资料范围，需重新核对依据、重答受影响的题目并冻结新版。',
                    ),
              ),
          ]
        }
        if (step === 2) {
          const approval = pick(s.approval, 3)
          return [
            t('Match every approval to the frozen revision', '把逐题审批与冻结版本对齐'),
            t(
              'Open guided review links an imported question to Review and a new question to Propose. Send each to an independent reviewer through My reviews → Peer review.',
              'Open guided review 将导入题送到 Review，新题送到 Propose。逐题送审，另一位评审人从 My reviews → Peer review 进入。',
            ),
            box(
              t('Three items · Two already match this edition', '整卷三题 · 已有两题匹配当前冻结版'),
              row('P-001 · ' + t('Imported', '导入题'), t('Approved', '已批准')) +
                row('N-003 · ' + t('New', '新增题'), t('Approved', '已批准')) +
                `<p><b>P-002</b> · ${t('Choose the third record', '选择第三份记录')}</p>` +
                options(
                  'approval',
                  [
                    t('Earlier edition', '旧版审批'),
                    t('Changed in Guided', '在 Guided 中改题'),
                    t('Exact match', '与冻结版一致'),
                  ],
                  approval,
                ) +
                row(t('Eligible approvals', '匹配的审批记录'), approval === 2 ? '3 / 3' : '2 / 3'),
            ) +
              note(
                [
                  t(
                    'An earlier approval cannot cover this frozen edition. Each question needs its own matching Guided approval.',
                    '旧版审批无法覆盖当前冻结版。每道题都要有匹配的独立 Guided 审批。',
                  ),
                  t(
                    'Bring the change back to the set. Revise, test, freeze and obtain approvals tied to the updated version.',
                    '把修改带回整卷。修订、测试、冻结新版，再完成与新版关联的逐题审批。',
                  ),
                  t(
                    'All three linked approvals match. Recheck question identity, evidence and scoring criteria before handoff.',
                    '三份审批均匹配。交接前再核实题目身份、证据与评分项。',
                  ),
                ][approval],
              ),
          ]
        }
        if (step === 3) {
          const scenario = pick(s.bundle, 3)
          return [
            t('Inspect the entire submission', '核对完整提交包'),
            t(
              'Open Contribute → Preview questions JSON. Verify the DOI, contributor, baseline, prompts and private criteria for one study.',
              '进入 Contribute → Preview questions JSON。逐项核对这项研究的 DOI、贡献者、原始版本、题干与私有评分标准。',
            ),
            box(
              t('Two imported questions and one addition', '两道原题和一道新增题'),
              options(
                'bundle',
                [
                  t('Missing P-002', '漏掉 P-002'),
                  t('Includes Deduct', '含 Deduct 项'),
                  t('Complete set', '完整题库'),
                ],
                scenario,
              ) +
                row(t('Original slots', '保留原题'), scenario ? '2 / 2' : '1 / 2') +
                row(t('New questions', '追加题目'), '1') +
                row(t('Criteria', '评分项'), scenario === 1 ? 'Add + Deduct' : 'Add'),
            ) +
              note(
                [
                  t(
                    'Keep every original question from the pinned submission. A revision stays in its original slot.',
                    '保留锁定的原始提交中的全部题目。修订题仍在原位置。',
                  ),
                  t(
                    'A Deduct row blocks this path. Review and retest a supported change, then freeze and obtain approvals again.',
                    'Deduct 项会阻止提交。修订后复测，再次冻结并完成审批。',
                  ),
                  t(
                    'The original slots are intact. Confirm all matching approvals, named “Others” topics and scoring dimensions. Share the private bundle only with authorized recipients.',
                    '已保留所有原题。核对每题审批、Others 的具体说明和评分维度。提交包包含私有内容，仅向获授权的接收者交接。',
                  ),
                ][scenario],
              ) +
              hint(
                t(
                  'If the source submission has changed, reconcile the baseline first. Checking inherited content alone cannot replace a frozen-set approval.',
                  '上游题库有更新时先核对原始版本。仅勾选已核对继承题，无法替代整卷逐题审批。',
                ),
              ),
          ]
        }
        const mode = pick(s.receipt, 3)
        return [
          t('What does the receipt prove?', '回执能证明什么？'),
          t(
            'Compare three simulated outcomes. Practice workspaces stop at local export. No file or submission is created here.',
            '比较三种模拟结果。练习工作区只走本地导出。此处不会创建文件或提交。',
          ),
          options(
            'receipt',
            [
              t('Local export', '本地导出'),
              t('Manual HF intake', '手动提交 HF'),
              t('Direct upload', '直接上传'),
            ],
            mode,
          ) +
            [
              box(
                'downloaded · ' + t('HF submission pending', '尚未提交 HF'),
                t(
                  'Download questions JSON → Finish with local export records a browser download request. Verify the file locally.',
                  'Download questions JSON → Finish with local export 记录了浏览器的下载请求。请在本地核实文件。',
                ),
              ),
              box(
                'manual · ' + t('Remote status unverified', '远端状态未验证'),
                t(
                  'Submit through HF Intake, then use Match saved submission JSON. Studio checks the supplied record locally against the DOI, contributor, version and questions.',
                  '在 HF Intake 提交后，用 Match saved submission JSON 匹配保存的记录。Studio 在本地比对 DOI、贡献者、版本和题目。',
                ),
              ),
              box(
                'uploaded · ' + t('Stored version verified', '已核实写入版本'),
                t(
                  'An authorized operator enables direct upload. Inspect the destination and contents before Confirm new submission. The server verifies the record at the returned HF commit.',
                  '授权管理员启用直传后，先核对目标与内容，再点 Confirm new submission。服务器按返回的 HF 提交版本核验记录。',
                ),
              ),
            ][mode] +
            hint(
              t(
                'HF is Hugging Face. Even a verified upload awaits upstream review. If a write is uncertain, recover the receipt before trying again.',
                'HF 指 Hugging Face。已核实写入仍需上游审核。写入状态不明时先找回回执，再决定是否重试。',
              ),
            ),
        ]
      },
    )
  }

  guides.skills = (ctx) => {
    const { t, state: s } = ctx
    return chapter(
      ctx,
      [
        t('Pair setup', '设置对照'),
        t('Replay and grade', '复跑与盲评'),
        t('Six-call solver', '六步 Solver'),
        t('Compare and retest', '对照与重测'),
      ],
      (step) => {
        if (step === 1) {
          const altered = pick(s.model, 2)
          return [
            t('Change one thing at a time', '只改变是否使用 Skill'),
            t(
              'Ctrl K → Evaluation lab → Harbor · Compare skills. Choose an approved question with protocol evidence and Add checks. Local replay requires Harbor and Docker.',
              'Ctrl K → Evaluation lab → Harbor · Compare skills。选一道已获批、具备 Protocol 依据和 Add 评分项的题。实际复跑需要 Harbor 和 Docker。',
            ),
            box(
              t('Fictional pair · Same public question and protocol', '模拟对照 · 相同的公开题干和方案'),
              options(
                'model',
                [t('Same solver', '同一模型'), t('Change model too', '同时换模型')],
                altered,
              ) +
                row(t('Without skill', '无 Skill'), 'Model X') +
                row(t('With skill', '有 Skill'), altered ? 'Model Y' : 'Model X'),
            ) +
              note(
                altered
                  ? t(
                      'Two factors changed. Start a fresh pair with one solver ID for both arms.',
                      '两个因素同时改变。新建对照，两组使用相同的答题模型 ID。',
                    )
                  : t(
                      'Only the second arm sees the skill. Inspect both requests for private material before Start Harbor pair.',
                      '只有第二组看到 Skill。在 Start Harbor pair 前，核对两份请求均未包含私有评分资料。',
                    ),
              ) +
              hint(
                t(
                  'This compares a skill on one task. To compare two different answering models instead, use the study guide below.',
                  '这里比较同一题有无 Skill 的差别。需要比较两个答题模型时，请看下方的整卷演练。',
                ),
              ) +
              route(ctx, 'compare', 1, t('Compare models', '模型对比')),
          ]
        }
        if (step === 2) {
          const phase = pick(s.pair, 3)
          return [
            t('Does a successful replay guarantee full credit?', '复跑通过就能拿满分吗？'),
            t(
              'Each arm has 15 minutes after its packet is released. Collect two independent answers and R scripts. With ChatGPT, preview and confirm one answer call per arm.',
              '每组自发放任务包起限时 15 分钟。独立收集两份回答和 R 脚本。使用 ChatGPT 时每组各预览并确认一次答题请求。',
            ),
            options(
              'pair',
              [t('Collect', '收答案'), t('Replay', '隔离复跑'), t('Blind grade', '独立盲评')],
              phase,
            ) +
              box(
                t('Illustrative outputs', '模拟结果'),
                row(
                  t('Without skill', '无 Skill'),
                  ['output.json + output.R', t('2 identical runs', '两次输出一致'), '3/4'][phase],
                ) +
                  row(
                    t('With skill', '有 Skill'),
                    ['output.json + output.R', t('2 identical runs', '两次输出一致'), '4/4'][phase],
                  ),
              ) +
              note(
                [
                  t(
                    'Start Replay both in Harbor within the window. Keep generated code inside the isolated environment.',
                    '在时限内点 Replay both in Harbor。生成的代码只在隔离环境中运行。',
                  ),
                  t(
                    'Both scripts printed repeatable, nonempty output. Check the numbers and units. Successful replay unlocks the shuffled grading packets.',
                    '两份脚本均产生非空且可复现的输出。核对数值及单位。两组都通过后，才能拿到打乱顺序的盲评包。',
                  ),
                  t(
                    'Give each private packet to an independent judge session. Import ordered verdicts, then Score and save both judgments. Equal replay outcomes can still lead to different rubric scores.',
                    '两个私有判卷包分别交给独立评审会话。按顺序导入判定，点 Score and save both judgments。复跑都成功，评分仍可能不同。',
                  ),
                ][phase],
              ),
          ]
        }
        if (step === 3) {
          const mode = pick(s.solver, 2)
          return [
            t('When do the six calls count as a comparison?', '六步答题如何纳入对照？'),
            t(
              'Each call has its own preview and confirmation. The API-only solver gets the public task and protocol, with no skill, rubric or reference answer.',
              '每次请求都单独预览和确认。API-only solver 收到公开任务和方案，不含 Skill、评分标准和参考答案。',
            ),
            options(
              'solver',
              [t('Add a third answer', '追加第三份回答'), t('Practice separately', '单独练习')],
              mode,
            ) +
              box(
                mode
                  ? 'Evaluation lab → API-only solver → Try a protocol and question'
                  : 'Add API-only solver',
                mode
                  ? t(
                      'Choose a verified protocol, enter the public question and select Preview API workflow. This standalone run has no paired baseline.',
                      '选已核实的方案，输入公开题干，点 Preview API workflow。单独练习没有配对基线。',
                    )
                  : t(
                      'Open the scored Harbor pair. Keep the question revision, protocol and solver model unchanged. Allow six more calls.',
                      '打开已评分的 Harbor 对照。锁定同一题目版本、方案和答题模型，另留 6 次调用预算。',
                    ),
              ) +
              row('1 – 3', t('Read · find evidence · plan', '读题 · 找依据 · 定方法')) +
              row('4 – 6', t('Draft · audit · finalize', '起草 · 自查 · 定稿')) +
              hint(
                t(
                  'Keep the six receipts and checkpoint private. Replay and grading happen separately.',
                  '六次回执与检查点须私下保存。复跑和判卷另行进行。',
                ),
              ),
          ]
        }
        const changed = pick(s.retest, 2)
        return [
          t('Trace the score difference', '追踪分差'),
          t(
            'For the third submission, confirm R replay, download the blind packet and import the independent verdict. Score and save before opening three-way feedback.',
            '为第三份回答确认 R 复跑，下载盲评包并导入独立判定。点 Score and save 后打开三组对照。',
          ),
          box(
            t('Example · All three scripts replayed successfully', '模拟结果 · 三组脚本均复跑成功'),
            row(t('Without skill · 1 answer call', '无 Skill · 1 次答题'), '3/4') +
              row(t('With skill · 1 answer call', '有 Skill · 1 次答题'), '4/4') +
              row(t('API-only solver · 6 calls', 'API-only solver · 6 次调用'), '4/4'),
          ) +
            hint(
              t(
                'Check receipts, model IDs, R output and the disputed criterion. One item with unequal call budgets cannot establish a general benefit.',
                '核查回执、模型 ID、R 输出和争议评分项。单道题且调用预算不同，无法证明普遍收益。',
              ),
            ) +
            options(
              'retest',
              [t('Repeat the task', '原题再测'), t('Rewrite the question', '修改题干')],
              changed,
            ) +
            note(
              changed
                ? t(
                    'Choose Review question. Obtain new peer approval and start a fresh pair for the revised task.',
                    '点 Review question。修改后重新取得同行批准，再为新版建立对照。',
                  )
                : t(
                    'Use Save solver note for the criterion, then Retest to append a new attempt to this frozen pair. Earlier grades remain available.',
                    '在对应评分项点 Save solver note。用 Retest 给同一冻结对照追加一次尝试，保留原成绩。',
                  ),
            ),
        ]
      },
    )
  }

  guides.ratings = (ctx) => {
    const { t, state: s } = ctx
    return chapter(
      ctx,
      [
        t('Choose a workshop', '选择练习'),
        t('Score manually', '手动评分'),
        t('Revisit a miss', '反馈与重测'),
        t('Inspect disagreement', '人机分歧'),
      ],
      (step) => {
        if (step === 1) {
          const mode = pick(s.workshop, 2)
          return [
            t('Two ways to explore VISIT-01', '两种 VISIT-01 练习'),
            t(
              'Both practice workspaces use fictional data. To try one locally, build Studio first and start the matching command in the project directory.',
              '两个练习工作区都用虚构数据。在本地体验前先构建 Studio，再从项目目录启动相应命令。',
            ),
            options(
              'workshop',
              [t('Score by hand', '自己打分'), t('Compare graders', '比较判卷人')],
              mode,
            ) +
              box(
                mode ? t('Preloaded ratings', '预置评分记录') : t('Empty score history', '没有历史成绩'),
                `<code>python scripts/dev.py --${mode ? 'walkthrough' : 'demo'}</code>` +
                  `<code>http://127.0.0.1:${mode ? '8767/#feedback' : '8766/#exports/synthetic-visit'}</code>`,
              ) +
              (mode
                ? route(ctx, 'ratings', 4, t('Jump to the disagreement', '直接查看判卷分歧'))
                : hint(
                    t(
                      'In Evaluation lab, open the trial’s evaluation and exports. Choose Build & test task → Test rubric. The solver should see only the public task.',
                      '从 Evaluation lab 打开该研究的评测与导出，点 Build & test task → Test rubric。确认答题者只看到公开任务。',
                    ),
                  )),
          ]
        }
        if (step === 2) {
          const mark = pick(s.mark, 2)
          return [
            t('Does “Yes” explain the decision?', '只答“是”算解释了吗？'),
            t(
              'In the fictional protocol, days 26 through 30 are eligible, including both endpoints. For day 30 the first answer simply says “Yes.”',
              '虚构方案规定第 26 至 30 天符合条件，含首尾两天。被问及第 30 天时，第一份回答只说“是”。',
            ),
            box(
              t('Manual scoring · P-001', '手动判卷 · P-001'),
              row(t('Correct decision · High', '正确结论 · High'), '3/3') +
                row(
                  t('Explains inclusion of day 30 · Low', '说明第 30 天包含在内 · Low'),
                  mark ? '1/1' : '0/1',
                ) +
                options(
                  'mark',
                  [t('Fail explanation', '解释未通过'), t('Pass explanation', '解释通过')],
                  mark,
                ),
            ) +
              row(
                t(
                  'P-002 · Chooses day 29 and explains the tie',
                  'P-002 · 选第 29 天且说明等距时取较晚日',
                ),
                '4/4',
              ) +
              row(
                t('Score & save · Simulated', 'Score & save · 模拟'),
                mark ? '8/8 · 100%' : '7/8 · 87.5%',
              ) +
              note(
                mark
                  ? t(
                      'Full marks would silently award an explanation the answer never gave. Review the one-point verdict.',
                      '这样会给未写出的解释计分。重新核对这 1 分。',
                    )
                  : t(
                      'The decision earns three points. “Yes” alone gives no reason for including the boundary.',
                      '结论正确得 3 分。只答“是”，没有给出包含边界的理由。',
                    ),
              ),
          ]
        }
        if (step === 3) {
          const issue = pick(s.issue, 2)
          return [
            t('Should the criterion change?', '这条评分标准需要改吗？'),
            t(
              'Open Review feedback and compare the answer, question, evidence and exact criterion. Save note keeps the original score intact.',
              '打开 Review feedback，逐项核对回答、题干、证据与标准。Save note 保留原始成绩。',
            ),
            box(
              t('P-001 · Missing boundary explanation', 'P-001 · 漏答边界理由'),
              options(
                'issue',
                [t('Incomplete answer', '回答不完整'), t('Ambiguous criterion', '标准含糊')],
                issue,
              ) +
                (issue
                  ? t(
                      'Use Revise criterion to specify the requirement, then Create revision. Submit the draft for independent review.',
                      '用 Revise criterion 明确要求，点 Create revision，提交新草稿供独立复核。',
                    )
                  : t(
                      'Keep the standard if it already asks for a clear explanation. Record what the answer omitted.',
                      '若评分标准已经明确要求解释，就保留原标准，记下回答的遗漏。',
                    )),
            ) +
              note(
                t(
                  'After approval, rebuild and retest. Rescore a saved model answer only if the public task is unchanged. A changed prompt needs a fresh answer.',
                  '批准后重新构建并复测。仅在公开任务不变时才能复用已保存的模型答案重判。改题干后要重新作答。',
                ),
              ) +
              hint(
                t(
                  'In Feedback loop, open the original finding and inspect the linked follow-up before recording a conclusion.',
                  '在 Feedback loop 打开最初的问题，检查关联的复测结果，再记录结论。',
                ),
              ),
          ]
        }
        const metric = pick(s.metric, 2)
        return [
          t('Why are 75% and 87.5% both correct?', '为什么 75% 和 87.5% 都对？'),
          t(
            'In the separate --walkthrough workspace, open Evaluation lab → Report ai-A → Review disagreements. The human and model grade the same answers.',
            '在独立的 --walkthrough 练习中打开 Evaluation lab → Report ai-A → Review disagreements。人工和模型评判的是同一组回答。',
          ),
          box(
            t(
              'P-001 · “Yes. Day 30 is at the edge of the visit window.”',
              'P-001 · “是。第 30 天处于访视窗口的边界。”',
            ),
            row(t('Human · explanation passes', '人工 · 解释通过'), '8/8 · 100%') +
              row(t('Model · explanation fails', '模型 · 解释未通过'), '7/8 · 87.5%'),
          ) +
            options('metric', [t('Agreement', '评分一致率'), t('Model grade', '模型判分')], metric) +
            note(
              metric
                ? t(
                    '87.5% = 7/8 weighted points. The only failed check has weight one.',
                    '87.5% = 7/8 加权得分。唯一未通过的评分项权重为 1。',
                  )
                : t(
                    '75% = 3/4 matching verdicts. The graders disagree only on whether saying “at the edge” explains inclusion.',
                    '75% = 四项判定中有三项相同。唯一分歧是“处于边界”能否算作解释了包含边界。',
                  ),
            ) +
            hint(
              t(
                'Compare models tests two different answers. This exercise compares two graders of one response.',
                'Compare models 比较两个模型的回答。这里比较两位评阅人对同一回答的判定。',
              ),
            ),
        ]
      },
    )
  }
})()
