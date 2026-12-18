// Titles and guidance sit next to the original, English Studio controls.
export const groups = [
  {
    trial: 'DAPA-HF',
    title: ['Write your first question', '从 SAP 到第一道题'],
    desc: [
      'Use a dosing error to test two analysis rules. Turn a new answer table into four scoring criteria.',
      '用给药错误考察两种分析规则。看过样题后，用自己的答案表生成四项评分标准。',
    ],
    parts: ['author'],
  },
  {
    trial: 'RATIONALE-302',
    title: ['Plan with an agent', '和 Agent 一起补题'],
    desc: [
      'Explore a blank cell on the coverage map. Check what the study says, choose an angle and revise a draft.',
      '从覆盖图的空白格出发，核对期中分析的原文，选出题方向，再让 Agent 按反馈修改。',
    ],
    parts: ['agent', 'new'],
  },
  {
    trial: 'VISIT-01',
    title: ['Review, revise and retest', '从评分分歧到复核重测'],
    desc: [
      'Find the missing explanation in a day 30 answer. Revise one criterion and link a new result.',
      '第 30 天的判断答对了，为什么还丢分？定位漏答、修订评分标准，再关联新结果。',
    ],
    parts: ['evaluation', 'feedback', 'review', 'retest', 'ratings'],
  },
]
export const chapters = {
  author: ['Question authoring', '导入试验与出题'],
  agent: ['Agent workspace', '给已有试验补题'],
  new: ['Start from a new study', '从新试验开始'],
  evaluation: ['Evaluation lab', '评测与打分'],
  feedback: ['Feedback loop', '反馈与修订'],
  review: ['Review queue', '独立审核'],
  retest: ['Retest and resolve', '重测与结案'],
  ratings: ['Human vs. model ratings', '人和模型打分不一致时'],
}
export const copy = {
  author: [
    [
      'Open the trial library',
      '新建一项试验',
      '在 Trial library 点 Add trial。打开 First time? 下的 DAPA-HF 示例，点 Use example values，自动带入试验信息。',
    ],
    [
      'Import the analysis plan',
      '选对源文件',
      '核对 DAPA-HF、Phase III 和 DOI。在 SAP v3.0 这一行点 Import PDF，等到系统识别出 52 页。',
    ],
    [
      'Choose the manual route',
      '走手动出题路线',
      '可勾选在当前浏览器保留 PDF 原件。这次先不勾 Plan questions with Agent。点 Add trial，然后在阅读页找到 DAPA-HF 操作提示。',
    ],
    [
      'Link the two rules',
      '把两条规则连到题目上',
      '点 Link both sections，关联第 2.1.1 和 2.1.2 节。安全性分析集的规则跨页，所以两节会得到三段证据。',
    ],
    [
      'Check the linked passages',
      '先核对证据，再看样题',
      '逐段查看第 17、18 页，确认主要疗效分析按随机分组，安全性分析还要看实际用药。打开 View worked example。',
    ],
    [
      'Leave the example unsaved',
      '看懂样题，再自己出题',
      '样题中的两人随机分到达格列净组。四个分组判断加一条解释共 14 分。点 Back 返回，选 Paste，保留证据，换成自己的题。',
    ],
    [
      'Change the patients and the answer',
      '换两个病例，生成新题',
      '把下方材料粘进 Pasted material。虚构的 003 和 004 都随机分到安慰剂组，但实际用药不同。点 Structure locally，把答案表拆成四个评分点。',
    ],
    [
      'Audit four scoring criteria',
      '核对评分标准并送审',
      '确认四个分组各对应一条 High 标准，每条 3 分。可先点 Save draft。准备好后点 Submit for review，再点 Confirm submission，交给另一人审核。',
    ],
  ],
  new: [
    [
      'Plan before writing a question',
      '新试验也能直接交给 Agent',
      '在 Add trial 填写试验标识 DEMO-01，粘贴下方虚构的来源文本。勾选 Plan questions with Agent，再点 Add trial。',
    ],
    [
      'Choose one design topic',
      '先检查一个设计主题',
      '这项新试验还没有题。点 Clear selection，只勾选 Interim analyses，再点 Check selected topics，让系统先在本地查找相关段落。',
    ],
    [
      'Save a finding without a question',
      '只记录结论，不出题',
      '原文明确没有计划期中分析。确认引文和 Explicitly absent 无误，选 Record finding only，再点 Record finding。',
    ],
    [
      'Confirm the finding was saved',
      '确认题库没有多出一道题',
      '计划显示 0 items，仍可查看结论和依据。之后可以点 Revise choices 改选，或到 Coverage map 查看 Finding 标签。下一节用 RATIONALE-302 练习另一种选择。',
    ],
  ],
  agent: [
    [
      'Investigate an empty cell',
      '空白格代表什么？',
      '进入公开项目的 Overview，展开 Coverage map，再点 Full map。在 RATIONALE-302 列找到 Interim analyses，点加号。空白只说明该格没有题目，设计是否存在要查原文。',
    ],
    [
      'Open the agent workspace',
      '选协作方式',
      '点 Work with Agent，让 Studio 在已有文本里找线索。想先自己读，可点 Read source，想手动出题，可点 Draft from source。',
    ],
    [
      'Check before you ask',
      '先核对第 33 页和第 9 页',
      '点击页码查看原文。第 33 页明确没有计划中的期中分析，第 9 页描述独立委员会的安全监测。核对已选证据和 Explicitly absent，右侧留空，直接点 Suggest options。',
    ],
    [
      'Review what the model will see',
      '先看发给模型的内容',
      '用 Inspect the outgoing content 核对证据片段、相关题目和讨论内容。在 Studio 里配置 AI settings 后，只在允许分享这些内容时才发送。这里展示的是模拟回复。',
    ],
    [
      'Choose one of the alternatives',
      '让 Agent 提问，你来选择',
      '选推荐的区分题，点 Add direction 采纳。也可以写自己的答案，或在输入框用中文追问。只有明确加入的方向才会用于出题。',
    ],
    [
      'Decide whether to draft',
      '决定出几道，或只记结论',
      '保留 Distinguish two concepts，再点 Review plan。每多选一个方向就多计划一道题。若只需标记这份 SAP 没有计划期中分析，改选 Record finding only。',
    ],
    [
      'Compare the two drafting routes',
      '先用本地模板试一道',
      '检查计划数量、所选证据和方向。点 Prepare local drafts (1) 生成可编辑模板，文字偏好需要手动应用。若想让模型遵循所选要求，可改用 Draft with AI 并单独确认。',
    ],
    [
      'Review or reject a draft',
      '这道题需要收窄范围吗？',
      '先读候选题。若满意，点 Review draft 可编辑、核对和保存。这里希望聚焦一次委员会会议，因此选 Reject & retry。',
    ],
    [
      'Give a concrete revision',
      '给出可执行的修改意见',
      '输入下方示例，要求只用一次假设的 IDMC 安全会议。点 Reject proposal 后原稿保存在 Plan history，该方向可以重做，题库数量不变。',
    ],
    [
      'Choose which feedback to share',
      '让反馈进入下一次出题',
      '勾选 Use my feedback in the next AI draft，点 Draft with AI，在预览里确认包含这条意见。生成后点 Review draft，核对证据和评分标准，再选择保存或送审。',
    ],
  ],
  evaluation: [
    [
      'Start a practice evaluation',
      '进入模拟评测',
      '在 Evaluation lab 选择虚构试验 VISIT-01。点 Open evaluation & exports。这一节用人工输入的答案和判分练习，不计为真实模型成绩。',
    ],
    [
      'Build the approved task',
      '用两个已批准的决策生成任务',
      '检查 Visit eligibility 和 Tied observations 都已批准并选中。点 Build & test task，生成答题者要看到的任务。',
    ],
    [
      'Check the public instructions',
      '核对答题者能看到什么',
      '检查两道题和试验条件是否清楚。参考答案与评分标准不会出现在给答题者的指令中。点 Test rubric，练习人工评分。',
    ],
    [
      'Score the decision and the reason',
      '把结论和理由分开打分',
      'P-001 填 Yes.，判断正确选 High pass，未解释边界选 Low fail。点 Next unrated question。P-002 填下方第 29 天的答案，两项均选 pass，再点 Score & save。',
    ],
    [
      'Trace the missing point',
      '为什么是 87.5%？',
      '两题各有 3 分的 High 和 1 分的 Low。第一题只得 3 分，第二题 4 分，总分 7/8。点 Review feedback，找到具体丢掉的那一分。',
    ],
  ],
  feedback: [
    [
      'Go back to the protocol',
      '先还原题目和证据',
      '记录的答案只有 Yes.。点 Open source，在新标签页核对虚构方案中的第 26 至 30 天包含首尾两天。回到反馈页，确认漏掉的是对上界的解释。',
    ],
    [
      'Classify the issue',
      '判断该改答案还是评分标准',
      '若认为标准已足够清楚，可选 Incomplete or wrong answer。本例为了明确解释要求，选 Ambiguous scoring criterion，写入下方意见并点 Save note。原评分保留。',
    ],
    [
      'Revise just one criterion',
      '只改有问题的那一项',
      '点 Revise criterion。保存备注不会改动已批准的题目或评分标准。这里仅修订第 1 题的低权重标准。',
    ],
    [
      'Inspect the suggested wording',
      '检查 Agent 建议的措辞',
      '可以手写，也可点 Ask AI for a revision，预览后点 Send 1 request。本例是模拟建议。确认建议能从原文得到支持，再点 Use wording 填入可编辑框。',
    ],
    [
      'Preserve the first version',
      '创建第二版草稿',
      '核对 Revised criterion，确认只要求明确说出第 30 天仍被包含。点 Create revision，生成 v2 草稿。v1 提交和原成绩单仍可追溯。',
    ],
    [
      'Submit the revision',
      '把修订版交给审核人',
      '检查题干没有变化，修订只影响评分标准。点 Submit for review，再点 Confirm submission，锁定该版，等待独立审核。',
    ],
  ],
  review: [
    [
      'Find the submitted revision',
      '在待审列表定位第二版',
      '在 Review queue 按试验展开 VISIT-01，找到 Visit eligibility 的 v2。点 Open review，查看这次提交的决策和题目。',
    ],
    [
      'Hand off to a reviewer',
      '由另一人复核',
      '作者不能自己批准这次提交。在本地演练中点 Switch profile，选 Demo Reviewer，再点 Save profile。真实审核应交给另一位评审人。',
    ],
    [
      'Compare the rule with the source',
      '原文、规则和题目对得上吗？',
      '通过 Inspect source 核对第 26 至 30 天包含首尾。展开 Q1，逐项检查两个评分点和私有参考答案，留意题干是否确实要求解释。',
    ],
    [
      'Approve or request changes',
      '批准，还是要求修改？',
      '检查 C2 是否明确要求解释边界。如果仍有问题，在 Comment on 选 Q1 · Criterion 2，写清意见后点 Request changes。这次通过，点 Approve，再点 Confirm approval。',
    ],
  ],
  retest: [
    [
      'Build the reviewed version',
      '用已审核的新版本重建任务',
      '独立审核通过后，点 Build or export this trial。第 2 版仅调整评分标准。回到 Build & test task，再打开 Test rubric。',
    ],
    [
      'Score the revised answer',
      '重测时写明理由',
      '给 P-001 v2 输入下方补全理由的答案，两项均选 pass。P-002 沿用第 29 天的答案，两项均选 pass。点 Score & save，新建第二份人工成绩单。',
    ],
    [
      'Interpret the new score',
      '如何解读 100%？',
      '第二份人工成绩单是 100%。这次答案与评分标准都变了，无法据此认定模型进步。关闭窗口，从侧栏 Feedback loop 回到原先的 Visit eligibility 记录。',
    ],
    [
      'Find a matching follow-up',
      '关联后续成绩单',
      '在 Needs review 找到原来的 P-001。填写结案说明。只有产生合适的重测结果后才会出现 Compare retest results。在 Follow-up scorecard 里选择 P-001 v2。',
    ],
    [
      'Resolve the original finding',
      '核对前后差异并结案',
      '对照原来的 fail 和新结果 pass，确认新答案确实解释了包含第 30 天。写入下方说明，点 Resolve。在 Resolved 中仍可查看两次成绩和处理记录。',
    ],
  ],
  ratings: [
    [
      'Open report ai-A',
      '找到同一份回答的两组评分',
      '打开独立的 Synthetic ratings 演示。在 Evaluation lab 打开 VISIT-01 的评测，在成绩单列表中点 Report ai-A，查看模型对回答 A 的示例评分。',
    ],
    [
      'Separate agreement from score',
      '75% 和 87.5% 分别是什么？',
      '两名评分者看的是同一组回答。四项中有三项一致，所以一致率为 75%。按权重计分，人给 100%，模型给 87.5%。点 Review disagreements。',
    ],
    [
      'Isolate the disputed check',
      '只看有分歧的评分点',
      '点 Disagreements · 1。先确认题目要求和虚构方案的原文，再看 Recorded answer，避免从红色 fail 标签直接推断答案错了。',
    ],
    [
      'Read both judgments',
      '为什么人给通过，模型没给？',
      '回答提到了第 30 天位于边界。模型认为没有明确解释边界被包含，因此判 fail。人工判 pass，但没有记录原因。需要复核的是“说出边界”能否算作“解释包含边界”。',
    ],
  ],
}
// Each checkpoint gives a reason, even when a learner chooses a distractor.
export const quizzes = {
  author: [
    [
      'Which group should patient 003 enter for primary efficacy and for safety?',
      '003 的主要疗效分析和安全性分析分别归哪组？',
    ],
    [
      ['Placebo for both', '两者都归安慰剂组'],
      ['Placebo for efficacy, dapagliflozin for safety', '疗效归安慰剂组，安全性归达格列净组'],
      ['Dapagliflozin for both', '两者都归达格列净组'],
    ],
    1,
    [
      'The fictional participant was assigned placebo but took only dapagliflozin. Check the two rules separately.',
      '这个虚构病例随机分到安慰剂组，但只服用了达格列净。两种分析必须分别应用各自的规则。',
    ],
  ],
  agent: [
    ['Why is the finding marked “Explicitly absent”?', '为什么可以记录为 Explicitly absent？'],
    [
      ['The coverage cell was empty.', '因为覆盖图中没有题目。'],
      ['A committee monitored safety.', '因为有委员会监测安全。'],
      [
        'The SAP explicitly rules out a planned interim analysis.',
        '因为 SAP 明确说明未计划期中分析。',
      ],
    ],
    2,
    [
      'Page 33 supports the finding. Page 9 describes safety oversight. A missing excerpt alone would leave this unresolved.',
      '第 33 页给出直接依据。第 9 页说明安全监测。如果只是没有找到依据，应保留为待核实。',
    ],
  ],
  evaluation: [
    ['Why does a correct “Yes” lose a point?', 'Yes 判断正确，为什么还扣一分？'],
    [
      ['The answer omits the required explanation.', '漏掉了评分标准要求的解释。'],
      ['Day 30 falls outside the window.', '第 30 天已超出时间窗。'],
      ['The two answers must have equal length.', '两道题的回答长度必须相同。'],
    ],
    0,
    [
      'The decision earns 3 points. The explanation earns the remaining point only when the answer states that the boundary is included.',
      '判断正确给 3 分。另 1 分看是否解释清楚上界也包含在内。',
    ],
  ],
  feedback: [
    ['What changes when you save a review note?', '保存 Review note 后发生什么？'],
    [
      ['The approved standard changes immediately.', '已批准的标准立即生效为新版本。'],
      ['A note is linked to the original result.', '这条备注与原始结果关联起来。'],
      ['The first score is overwritten.', '第一次评分被覆盖。'],
    ],
    1,
    [
      'A note preserves the observation. A revision creates a separate draft for review.',
      '备注记录问题。创建修订才会产生需要审核的新草稿。',
    ],
  ],
  review: [
    [
      'The reviewer thinks the second criterion is ambiguous. What next?',
      '如果审核人发现第二条标准有歧义，下一步做什么？',
    ],
    [
      ['Approve it and edit the score later.', '先批准，以后再改分。'],
      ['Ask the author to approve it.', '请作者自行批准。'],
      [
        'Target criterion 2, explain the issue and request changes.',
        '指向第 2 条标准，说明问题并要求修改。',
      ],
    ],
    2,
    [
      'A targeted comment gives the author a specific change to make. Approval should follow a separate review.',
      '定位到具体评分点，作者才知道要改哪一项。改好后仍需独立复核。',
    ],
  ],
  retest: [
    [
      'Does the change from 87.5% to 100% prove the model improved?',
      '从 87.5% 到 100%，能证明模型进步了吗？',
    ],
    [
      [
        'No. These are manual examples with a different answer and rubric.',
        '不能。这是人工演练，答案和评分标准都变了。',
      ],
      ['Yes. The second score is higher.', '能，第二次分数更高。'],
    ],
    0,
    [
      'The link demonstrates traceability. Compare models under the same task and scoring rules for a performance claim.',
      '这证明结果可追溯。若要比较模型表现，应使用相同任务和评分标准。',
    ],
  ],
  ratings: [
    ['What does 75% agreement mean here?', '这里的一致率 75% 是什么意思？'],
    [
      ['The judge awarded 75 points.', '模型给了 75 分。'],
      [
        'The two raters matched on three of four checks.',
        '两位评分者在 4 项检查中有 3 项判断相同。',
      ],
    ],
    1,
    [
      'Agreement counts matching verdicts. The weighted score also accounts for each criterion’s importance.',
      '一致率统计判断相同的项目数。得分还会考虑每一项的权重。',
    ],
  ],
}
