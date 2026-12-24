;(() => {
  'use strict'

  // The VISIT-01 examples use fixed data. No provider, workspace or R process is accessed.
  const guides = (window.StudioGuides ||= {})
  const clamp = (n, last) => (Number.isInteger(n) ? Math.min(last, Math.max(1, n)) : 1)
  const hint = (text) => `<div class="hint">${text}</div>`
  const note = (text) => `<div class="note">${text}</div>`
  const box = (html) => `<section class="box exp-panel">${html}</section>`
  const info = (label, detail) => `<div class="exp-row"><b>${label}</b><span>${detail}</span></div>`
  const more = (label, html) => `<details><summary>${label}</summary>${html}</details>`
  const prompt = (t) =>
    info(
      t('Protocol', '方案节选'),
      t('Day 26 through day 30, including both limits.', '第 26 天至第 30 天，含首尾两天。'),
    ) +
    info(
      'N-06',
      t(
        'How many distinct visit days are eligible? Show the calculation.',
        '一共有多少个符合条件的访视日？请展示推导过程。',
      ),
    )
  const criteria = (t) => [
    t('Uses days 26 and 30', '使用第 26 天与第 30 天'),
    t('Adds one to include both limits', '包含首尾，差值加一'),
    t('Reports five eligible days', '结果为五天'),
  ]

  // Previewing and confirming a simulated batch are separate actions. Each step
  // can also be opened directly to inspect a worked example.
  function exercise({ t, state, update, go }) {
    const actions = {}
    let primary
    const stage = (html) => `<div class="exp-stage" tabindex="-1">${html}</div>`
    function task(id, label, patch, disabled = false) {
      primary = { id, label, patch, disabled }
    }
    function action(id, label, patch, disabled) {
      actions[id] = () => update(patch)
      return `<button type="button" class="btn" data-exp="${id}" ${disabled ? 'disabled' : ''}>${label}</button>`
    }
    function batch(id, label, count, preview, result) {
      if (state[id] === true) return stage(result)
      if (state.preview !== id) {
        task('preview', label, { preview: id })
        return ''
      }
      const confirm = t(
        `Simulate sending ${count} request${count === 1 ? '' : 's'}`,
        `模拟发送 ${count} 个请求`,
      )
      task('send', confirm, { preview: '', [id]: true })
      return stage(
        box(
          `<b>${t('Request preview', '请求预览')} · ${count} ${t(count === 1 ? 'call' : 'calls', '次调用')}</b>` +
            preview +
            action('cancel', t('Cancel', '取消'), { preview: '' }),
        ),
      )
    }
    function page(steps, title, intro, html, bind) {
      const label = t('Simulation · No data sent', '模拟演练 · 不发送数据')
      let main
      return {
        steps,
        title,
        intro,
        body: `<div class="exp-guide"><div class="exp-label">N-06 · ${label}</div>${html}</div>`,
        next: primary?.label,
        onNext:
          primary &&
          (() => {
            if (primary.disabled) return
            if (primary.id === 'setup') return go(1)
            update(primary.patch)
            if (primary.id === 'lock') return go(2)
            const result = main.querySelector('.exp-stage')
            result.focus({ preventScroll: true })
            result.scrollIntoView({ block: 'nearest' })
          }),
        mount(root) {
          main = root
          if (primary) {
            const next = root.querySelector('[data-next]')
            next.dataset.exp = primary.id
            next.disabled = primary.disabled
          }
          const panel = root.querySelector('.exp-guide')
          panel.querySelectorAll('[data-exp]').forEach((el) => {
            el.addEventListener('click', actions[el.dataset.exp])
          })
          if (bind) bind(panel)
        },
      }
    }
    return { action, task, batch, page, stage }
  }

  // In both examples only the last criterion can fail. Weights are 2, 3 and 3.
  function marks(t, names, pass, keys = []) {
    const rows = criteria(t).map((label, i) => {
      const tag = keys.includes(i) ? `<span class="exp-key">${t('Key', '关键')}</span>` : ''
      const cells = pass.map(
        (ok) => `<td>${i === 2 && !ok ? t('Miss', '未通过') : t('Pass', '通过')}</td>`,
      )
      return `<tr><th scope="row">${tag}${label} · ${[2, 3, 3][i]}</th>${cells.join('')}</tr>`
    })
    const score = pass.map((ok) => `<td>${ok ? '100%' : '62.5%'}</td>`).join('')
    return `<table class="exp-marks">
      <thead><tr><th scope="col">${t('Criterion · points', '评分项 · 分值')}</th>${names.map((n) => `<th scope="col">${n}</th>`).join('')}</tr></thead>
      <tbody>${rows.join('')}</tbody>
      <tfoot><tr><th scope="row">${t('Rubric score', '评分得分')}</th>${score}</tr></tfoot>
    </table>`
  }

  guides.compare = (ctx) => {
    const { t, state, update } = ctx
    const { page, action, batch, task } = exercise(ctx)
    const steps = [
      t('Setup', '设置对照'),
      t('Blind answers', '两次盲答'),
      t('Grading', '独立判卷'),
      t('Decision', '记录判断'),
    ]
    const step = clamp(ctx.step, steps.length)
    const ids = ['demo-a', 'demo-b', 'demo-c']
    const models = [0, 1].map((i) => (ids.includes(state.models?.[i]) ? state.models[i] : ids[i]))
    const keys = [1, 2].filter((i) => (Array.isArray(state.keys) ? state.keys.includes(i) : i === 2))
    const error =
      models[0] === models[1]
        ? t('Choose two different model IDs.', '请选择两个不同的模型。')
        : !keys.length
          ? t('Choose at least one High criterion.', '请至少选一条 High 评分项。')
          : ''
    const frozen = state.locked || state.answered || state.graded || state.saved || state.added
    if (step === 1) {
      const pair = models
        .map(
          (id, i) => `<label>
        ${t('Model', '模型')} ${i ? 'B' : 'A'}
        <select data-model="${i}" ${frozen ? 'disabled' : ''}>
          ${ids.map((value) => `<option ${id === value ? 'selected' : ''}>${value}</option>`).join('')}
        </select></label>`,
        )
        .join('')
      const checks = [1, 2]
        .map(
          (i) => `<label class="exp-check">
        <input type="checkbox" data-key="${i}" ${keys.includes(i) ? 'checked' : ''} ${frozen ? 'disabled' : ''}>
        ${criteria(t)[i]}</label>`,
        )
        .join('')
      if (!frozen) task('lock', t('Lock comparison', '锁定对照'), { locked: true }, !!error)
      const controls = frozen
        ? `<div class="exp-actions"><b>${t('Comparison locked', '已锁定对照')}</b>${action(
            'restart',
            t('Restart simulation', '重新演练'),
            {
              locked: false,
              answered: false,
              graded: false,
              saved: false,
              added: false,
              preview: '',
            },
          )}</div>`
        : error
          ? `<div role="alert">${error}</div>`
          : ''
      const form = box(
        prompt(t) +
          `<div class="pairs">${pair}</div>
        <fieldset><legend>${t('Choose 1–2 High criteria as key decisions', '选 1–2 条 High 评分项作为关键判断')}</legend>${checks}</fieldset>` +
          controls,
      )
      const tip = hint(
        t(
          'Use exact model IDs. If there are no High criteria, review the rubric first. After the first answer, the keys stay locked for this version.',
          '实际使用时请核对模型 ID。没有 High 项时，先检查评分标准。收到第一份回答后，该版本的关键项就不能再改。',
        ),
      )
      return page(
        steps,
        t('Compare two models on one question', '用同一道题对比两个模型'),
        t(
          'In Test results → Compare models, select a question and two distinct models on one connection. Four calls cover two answers and two grades.',
          '在 Test results → Compare models 选题，并选择同一连接下的两个不同模型。两次盲答、两次判卷，共四次调用。',
        ),
        form + tip,
        (panel) => {
          panel.querySelectorAll('select').forEach((select, i) => {
            select.addEventListener('change', () => {
              const next = [...models]
              next[i] = select.value
              update({ models: next, preview: '' })
            })
          })
          panel.querySelectorAll('[data-key]').forEach((input) => {
            input.addEventListener('change', () => {
              update({
                keys: Array.from(panel.querySelectorAll('[data-key]:checked'), (item) =>
                  Number(item.dataset.key),
                ),
              })
            })
          })
        },
      )
    }
    if (error) {
      task('setup', t('Return to setup', '返回设置'))
      return page(steps, t('Check the setup', '核对设置'), error, '')
    }
    const responses = {
      'demo-a': t('30 − 26 + 1 = 5 eligible days.', '30 − 26 + 1 = 5 天。'),
      'demo-b': t(
        'I used 30 − 26 + 1 to include both limits. My result is four days.',
        '我用 30 − 26 + 1 包含首尾两天，结果是四天。',
      ),
      'demo-c': t(
        'I count 26, 27, 28, 29 and 30. That gives 30 − 26 + 1 = 5 days.',
        '列出 26、27、28、29、30，合计 30 − 26 + 1 = 5 天。',
      ),
    }
    const pass = models.map((id) => id !== 'demo-b')
    const bothCorrect = pass.every(Boolean)
    const answers = models.map((id) => info(id, responses[id])).join('')
    if (step === 2) {
      const requests = models
        .map((id) => info(id, t('Public question + permitted protocol', '公开题干和获准的方案')))
        .join('')
      const reveal = box(`<b>${t('Saved blind answers', '已保存模拟盲答')}</b>` + answers)
      return page(
        steps,
        t('Check what each solver can see', '核对答题端能看到什么'),
        t(
          'Use Preview comparison answers. Both solvers get the same public task in separate requests. Neither sees the rubric, reference answer or the other response.',
          '点 Preview comparison answers，分开发送同一份公开任务。两边都看不到评分标准、参考答案或另一份回答。',
        ),
        box(info(t('Solvers', '答题模型'), models.join(' · ')) + prompt(t)) +
          batch('answered', t('Preview comparison answers', '预览两份盲答请求'), 2, requests, reveal) +
          hint(
            t(
              'After an interruption, Studio resumes only the missing calls.',
              '如中途停止，Studio 只补跑缺失的调用。',
            ),
          ),
      )
    }
    if (step === 3) {
      const preview =
        models.map((id, i) => info(t('Request', '请求') + ' ' + (i + 1), responses[id])).join('') +
        hint(
          t(
            'Each request also includes the public prompt and private criteria. Weights stay local.',
            '每个请求还会包含公开题干和私有评分项。权重保留在本地。',
          ),
        )
      const explanation = bothCorrect
        ? t('Both calculations agree with the reported count.', '两份回答的算式与结果一致。')
        : t(
            'demo-b wrote the right formula but reported four days. It earned 5 of 8 points.',
            'demo-b 写对了算式，却报告了四天，得到 5 / 8 分。',
          )
      return page(
        steps,
        t('Grade the answers separately', '对两份回答分别判卷'),
        t(
          'Choose Preview comparison grades. One judge model receives two independent requests. Each includes one answer and the same rubric, with solver names and key flags removed.',
          '点 Preview comparison grades。用同一判卷模型发起两个独立请求，每次只提供一份回答和同一套评分标准，隐藏答题模型名及关键项标记。',
        ),
        box(answers) +
          batch(
            'graded',
            t('Preview comparison grades', '预览独立判卷请求'),
            2,
            preview,
            box(marks(t, models, pass, keys) + hint(explanation)),
          ),
      )
    }
    const count = (ok) => `${keys.length - (!ok && keys.includes(2) ? 1 : 0)} / ${keys.length}`
    const summary = models
      .map((id, i) =>
        info(id, `${pass[i] ? '100%' : '62.5%'} · ${t('Key criteria', '关键项')} ${count(pass[i])}`),
      )
      .join('')
    const advice = bothCorrect
      ? t(
          'Both passed the keys and each scored at least 90%. Consider a harder case, or keep this item for coverage.',
          '两个模型的关键项都通过，且各得至少 90%。可以加深难度，也可为保留覆盖面而维持原题。',
        )
      : keys.includes(2)
        ? t(
            'Only one model passed all key decisions. The other used the right formula but reported a different count.',
            '只有一个模型通过全部关键项。另一个模型写对了算式，却报错了天数。',
          )
        : t(
            'Both models passed the selected method check. Their final values differ, so review the missed result before increasing difficulty.',
            '两个模型都通过了所选的方法检查，但结果不同。先核对失分原因，再决定是否加深难度。',
          )
    const memo = bothCorrect
      ? t('Try a second case with a different window.', '再加一个访视窗口不同的例子。')
      : t(
          'Keep the boundary case. Check the formula and final value separately.',
          '保留边界问题，分开检查算式和最终结果。',
        )
    const actions = `<div class="exp-actions">
      ${action('save', state.saved ? t('Note saved', '已保存笔记') : t('Save note', '保存笔记'), { saved: true }, state.saved)}
      ${action('add', state.added ? t('Added to draft', '已加入草稿') : t('Add to feedback', '加入整卷反馈'), { added: true }, state.added)}
    </div>`
    const draft = state.added
      ? note(
          t('Question set feedback · Draft only', '整卷反馈 · 仅写入草稿') +
            '<br>N-06 · ' +
            advice +
            ' ' +
            memo,
        )
      : ''
    return page(
      steps,
      t('Decide what to change', '决定是否需要改题'),
      t(
        'Read the key criteria alongside the score. If both miss a key decision, check the evidence, wording and grading first.',
        '结合关键项和总分判断。如果双方都漏掉关键判断，先核对证据、题意和判卷。',
      ),
      box(summary + note(advice)) +
        box(`<b>${t('Example review note', '示例复核笔记')}</b><div>${memo}</div>` + actions + draft) +
        hint(
          t(
            'The original score stays unchanged. Review the draft before sending it. Find past comparisons in History.',
            '原分数保持不变。发送前请先检查反馈草稿，可在 History 回看旧版对照。',
          ),
        ),
    )
  }

  guides.rfeedback = (ctx) => {
    const { t, state } = ctx
    const { page, action, batch, task, stage } = exercise(ctx)
    const steps = [
      t('Solver', '结构化答题'),
      t('R replay', '隔离复跑'),
      t('Revision', '修订文字'),
      t('Paired grading', '配对判卷'),
      t('Interpretation', '解读结果'),
    ]
    const step = clamp(ctx.step, steps.length)
    const script = '<code>print(30 - 26 + 1)</code>'
    const four = t('4 days', '4 天')
    const five = t('5 days', '5 天')
    const before =
      info(t('Inputs', '输入'), t('Days 26 and 30', '第 26 天与第 30 天')) +
      info(t('Method', '方法'), t('Inclusive counting', '包含首尾')) +
      info(t('Written value', '文字结果'), four) +
      info(t('Frozen script', '锁定的脚本'), script)
    if (step === 1) {
      const preview = hint(
        t(
          'The solver receives the public task and protocol. Reference answers and rubrics stay private.',
          '答题模型收到公开任务和方案。参考答案与评分标准保持私有。',
        ),
      )
      const restart = action('restart', t('Restart simulation', '重新演练'), {
        solved: false,
        replayed: false,
        revised: false,
        paired: false,
        pick: null,
        preview: '',
      })
      return page(
        steps,
        t('Check a derivation with R', '用 R 验证一道推导题'),
        t(
          'In Test results, open a protocol-only derivation and choose Harbor · R verification. This uses a separate solver. The full exercise takes four model calls in Studio.',
          '在 Test results 打开一道仅使用 Protocol 的推导题，点 Harbor · R verification。此处单独调用结构化答题模型。完整流程在 Studio 中需要四次模型调用。',
        ),
        box(prompt(t)) +
          batch(
            'solved',
            t('Preview structured solver', '预览结构化答题请求'),
            1,
            preview,
            box(`<b>${t('Frozen solver response', '已锁定的结构化回答')}</b>` + before + restart),
          ) +
          hint(
            t(
              'The public guide never runs code. Local replay requires Docker and Harbor.',
              '公开演练不会执行代码。在本地复跑需先配置 Docker 和 Harbor。',
            ),
          ),
      )
    }
    if (step === 2) {
      if (!state.replayed)
        task('replay', t('Confirm isolated replay', '确认隔离复跑'), { replayed: true })
      const replay = state.replayed
        ? stage(
            box(
              `<b>${t('R execution · passed · 1 / 1', 'R 执行通过 · 1 / 1')}</b>` +
                info(t('First run', '第一次'), '<code>[1] 5</code>') +
                info(t('Second run', '第二次'), '<code>[1] 5</code>') +
                note(
                  t(
                    'The output is reproducible. The written answer says four days, but the script prints five.',
                    '输出可复现。文字回答是四天，脚本却输出五天。',
                  ),
                ),
            ),
          )
        : hint(
            t(
              'No model calls. In Studio, check the frozen script before confirming.',
              '复跑不消耗模型调用。在 Studio 中，确认前请先核对锁定的脚本。',
            ),
          )
      return page(
        steps,
        t('Replay the same script twice', '用同一份脚本复跑两次'),
        t(
          'Harbor runs the frozen script twice in a disconnected container. The execution reward measures whether the script passes the replay check.',
          'Harbor 在断网容器中运行同一段脚本两次。执行分只说明脚本是否通过复跑检查。',
        ),
        box(before) +
          replay +
          more(
            t('When is R feedback unavailable?', '哪些情况不能使用 R feedback？'),
            t(
              'A passing replay with usable output is required. Check the failure reason first if the script fails, prints nothing or gives inconsistent results.',
              '复跑需要通过并产生可用输出。如果运行失败、没有输出或两次结果不一致，应先检查原因。',
            ),
          ),
      )
    }
    const revised =
      info(t('Written value', '文字结果'), `${four} → ${five}`) + info(t('Same script', '原脚本'), script)
    if (step === 3) {
      const preview =
        info(
          t('Original solver', '原答题模型'),
          t(
            'Public question, protocol, prior answer, frozen script and R output.',
            '公开题干、方案、原回答、原脚本与 R 输出。',
          ),
        ) +
        hint(
          t(
            'No private criteria, reviewer comments or previous grades.',
            '不包含私有评分项、复核意见或先前的判分。',
          ),
        )
      const result = box(
        revised +
          hint(
            t(
              'The inputs and method are unchanged. Studio discards any replacement code.',
              '输入和方法未变。即使模型返回其他代码，Studio 也只保留已执行的原脚本。',
            ),
          ),
      )
      return page(
        steps,
        t('Reconcile the answer with the output', '用运行结果核对文字回答'),
        t(
          'After a successful replay, open R feedback → Preview revision. The original solver has one opportunity to revise the written fields.',
          '复跑通过后，展开 R feedback，点 Preview revision。原答题模型有一次修改文字回答的机会。',
        ),
        box(
          info(t('Original value', '原回答'), four) + info(t('R output', 'R 输出'), '<code>[1] 5</code>'),
        ) + batch('revised', t('Preview revision', '预览修订请求'), 1, preview, result),
      )
    }
    const scores = t('Rubric score', '评分得分') + ' · 62.5% → 100%'
    if (step === 4) {
      const preview =
        info(t('Request 1', '请求一'), four) +
        info(t('Request 2', '请求二'), five) +
        hint(
          t(
            'Each request contains one response, the same question, rubric and original script.',
            '每个请求只含一份回答，两份请求使用相同的题干、评分标准与原脚本。',
          ),
        )
      const result = box(
        `<b>${scores}</b>` +
          marks(t, [t('Before', '修订前'), t('After', '修订后')], [false, true]) +
          hint(
            t(
              'The reported value earns the missing three points. The script and execution reward have not changed.',
              '修订后的天数通过了最后一项，补回三分。脚本与执行分均未改变。',
            ),
          ),
      )
      return page(
        steps,
        t('Grade the two answers independently', '分别判卷，比较前后两份答案'),
        t(
          'Choose Preview paired grading. After confirmation the same judge model grades each answer separately. A successful replay needs only three more calls for revision and grading.',
          '点 Preview paired grading，确认后用同一个判卷模型分开评估两份回答。已有通过的复跑时，修订和判卷合计只需再调用三次。',
        ),
        box(revised) +
          batch('paired', t('Preview paired grading', '预览配对判卷请求'), 2, preview, result),
      )
    }
    const quiz = [
      t('Passing the replay proves the original answer was correct.', '复跑通过，说明原回答正确。'),
      t(
        'The revised answer recovered the three points for the reported value.',
        '修订的文字结果补回了三分。',
      ),
      t('R feedback alone caused the improvement.', '这次提分完全来自 R feedback。'),
    ]
    const explanations = [
      t(
        'The frozen script printed five. The original written value was four, so it still lost credit.',
        '脚本输出五天。原文字结果是四天，因此这一项仍会失分。',
      ),
      t(
        'Correct. The inputs, method and executed code stayed the same. Only the written result changed here.',
        '正确。输入、方法和已执行的代码保持一致，本例只改了文字结果。',
      ),
      t(
        'The extra attempt and grading variation could also affect the difference. A single pair cannot isolate the effect of R feedback.',
        '额外一次作答机会和判卷波动也可能影响分差。单次对比无法单独衡量 R feedback 的效果。',
      ),
    ]
    const options = quiz
      .map(
        (text, i) => `<label class="exp-check">
      <input type="radio" name="exp-lesson" value="${i}" ${state.pick === i ? 'checked' : ''}>${text}</label>`,
      )
      .join('')
    const selected = [0, 1, 2].includes(state.pick)
    return page(
      steps,
      t('What does the difference show?', '分数变化能说明什么？'),
      t(
        'Compare the execution reward with the rubric score. Pick the conclusion supported by this example.',
        '把执行分与评分标准得分放在一起看。请选择这个例子能支持的结论。',
      ),
      box(
        info(t('R execution', 'R 执行'), '1 / 1') +
          info(t('Rubric score', '评分得分'), '62.5% → 100%') +
          `<fieldset><legend>${t('Check your reasoning', '核对判断')}</legend>${options}</fieldset>` +
          (selected ? note(explanations[state.pick]) : ''),
      ) +
        hint(
          t(
            'Studio preserves the original blind answer, grades and study score. Check History for experiments on earlier versions.',
            '原盲答、原判卷和整卷得分均保持不变。实验随版本独立保存，可从 History 回看。',
          ),
        ),
      (panel) => {
        panel.querySelectorAll('input[name="exp-lesson"]').forEach((input) => {
          input.addEventListener('change', () => ctx.update({ pick: Number(input.value) }))
        })
      },
    )
  }
})()
