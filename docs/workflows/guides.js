// Only simulated lesson choices live in this tab. The public site has no Studio API access.
;(() => {
  'use strict'
  const site = window.StudioSite
  const { t } = site
  const main = document.getElementById('guide-main')
  const toc = document.getElementById('guide-toc')
  const chapters = document.getElementById('chapters')
  const steps = document.getElementById('guide-steps')
  const indexToggle = document.querySelector('#guide-index button')
  const stepsToggle = toc.querySelector('button')
  const catalog = {
    create: ['Create a question set', '从方案出题', 'VISIT-01'],
    review: ['Review an existing set', '审阅已有题库', 'RATIONALE-302'],
    question: ['Questions & rubrics', '单题与评分标准'],
    submit: ['Review & submit', '独立审核与提交'],
    compare: ['Compare models', '模型对比', 'VISIT-01'],
    rfeedback: ['R verification & feedback', 'R 验证与反馈', 'VISIT-01'],
    skills: ['Skill & solver comparison', 'Skill 与 Solver 对照'],
    ratings: ['Rating disagreements', '人机判卷分歧'],
  }
  const sections = [
    ['Study guides', '研究演练', ['create', 'review']],
    ['Review & handoff', '复核与交付', ['question', 'submit']],
    ['Advanced checks', '进阶验证', ['compare', 'rfeedback', 'skills', 'ratings']],
  ]
  const label = (id) => t(...catalog[id])
  const storeKey = 'tdb-guides-v2'
  let records = Object.create(null)
  try {
    const saved = JSON.parse(sessionStorage.getItem(storeKey))
    for (const id of Object.keys(catalog)) {
      const value = saved?.[id]
      if (value && typeof value === 'object' && !Array.isArray(value)) records[id] = value
    }
  } catch {}
  function save() {
    try {
      sessionStorage.setItem(storeKey, JSON.stringify(records))
    } catch {}
  }
  function link(id, n = 1) {
    const base = '#' + id + '/' + n
    if (id === 'review' && n >= 4 && records.review?.rewrite) return base + '/rewrite'
    if (id === 'question' && n === 3 && [1, 2, 3].includes(records.question?.criticCase)) {
      return base + '/critic/' + records.question.criticCase
    }
    return base
  }
  function setOpen(open) {
    for (const btn of [indexToggle, stepsToggle]) {
      btn.setAttribute('aria-expanded', String(btn === open))
    }
  }
  for (const btn of [indexToggle, stepsToggle]) {
    btn.onclick = () => setOpen(btn.getAttribute('aria-expanded') === 'true' ? null : btn)
  }
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    const open = document.querySelector('.nav-toggle[aria-expanded=true]')
    if (open) {
      setOpen(null)
      open.focus()
    }
  })
  function nav(id, n, names) {
    const group = sections.find((x) => x[2].includes(id))
    const name = id ? label(id) : t('Guide index', '演练目录')
    chapters.parentElement.setAttribute('aria-label', t('Guides', '全站演练'))
    indexToggle.textContent = '☰ ' + t('Menu', '目录')
    chapters.innerHTML = sections
      .map(
        (section) =>
          '<section><h2>' +
          t(...section) +
          '</h2>' +
          section[2]
            .map(
              (key) =>
                '<a href="' +
                link(key) +
                '" ' +
                (key === id ? 'aria-current="page"' : '') +
                '>' +
                label(key) +
                '</a>',
            )
            .join('') +
          '</section>',
      )
      .join('')
    toc.hidden = !id
    if (!id) return ''
    const title = t('In this guide', '本篇步骤')
    steps.setAttribute('aria-label', title)
    stepsToggle.textContent = n + ' / ' + names.length + '　' + names[n - 1]
    steps.innerHTML =
      '<h2>' +
      title +
      '</h2>' +
      names
        .map(
          (text, i) =>
            '<a href="' +
            link(id, i + 1) +
            '" ' +
            (i + 1 === n ? 'aria-current="step"' : '') +
            '><span class="number">' +
            String(i + 1).padStart(2, '0') +
            '</span>' +
            text +
            '</a>',
        )
        .join('')
    const path = [
      '<a href="#guides">' + t('All guides', '全部演练') + '</a>',
      t(...group),
      name,
      catalog[id][2],
    ]
      .filter(Boolean)
      .join('<span class="sep" aria-hidden="true">›</span>')
    return (
      '<nav class="crumbs" aria-label="' +
      t('Breadcrumb', '当前位置') +
      '">' +
      path +
      '<span class="count">' +
      n +
      ' / ' +
      names.length +
      '</span></nav>'
    )
  }
  function home() {
    nav()
    const path = (id, desc, start) =>
      `<a class="home-path ${id}" href="${link(id)}">
        <span>${catalog[id][2]} · ${t('5 steps', '5 步')}</span>
        <h2>${label(id)}</h2><p>${desc}</p><strong>${start} →</strong>
        ${document.getElementById(id + '-art').innerHTML}
      </a>`
    const task = (id, desc) =>
      `<a class="home-task" href="${link(id)}"><div><b>${label(id)}</b><span>${desc}</span></div></a>`
    document.title = t('Guides', '演练指南') + ' · TrialDesignBench Studio'
    main.innerHTML = `<h1>${t('Interactive guides', '交互式演练')}</h1>
      <p class="lede">${t('Practice with simulated model answers and grades. No sign-in or installation required.', '无需安装或登录。演练使用模拟回答和评分，不会调用模型。')}</p>
      <div class="pairs home-paths">
        ${path('create', t('Draft from a fictional protocol, add a derivation and test the set.', '从虚构方案起草整套题，给 AI 提反馈，补充推导题，试答后定稿。'), t('Start drafting', '开始出题'))}
        ${path('review', t('Inspect eight public questions. Compare two revisions of P-007.', '查看 8 道公开题的盲答结果，比较 P-007 改评分标准和改题干的效果。'), t('Start reviewing', '开始审题'))}
      </div>
      <h2 class="guide-heading">${t('Investigate a test result', '拿到测试结果后')}</h2>
      ${task('compare', t('Do two models pass the same decisive checks?', '两个模型能否通过同样的关键评分项？'))}
      ${task('rfeedback', t('Can a solver correct its answer using R output?', '看到 R 的运行结果后，模型能否纠正原回答？'))}
      <h2 class="guide-heading">${t('Review and submit', '复核与交付')}</h2>
      ${task('question', t('Inspect evidence, probe a rubric with Critic Agent and try a blind answer.', '核对原文，用 Critic Agent 测试评分漏洞，再做单题盲答。'))}
      ${task('submit', t('Take a frozen candidate through peer review and verify the receipt.', '从本地冻结到逐题同行复核，提交后核对回执。'))}
      <h2 class="guide-heading">${t('Compare experiments', '对照实验')}</h2>
      ${task('skills', t('Compare Harbor runs with and without a skill and add a six-step solver.', '对照有无 Skill 的两次 Harbor 运行，加入六步 Solver 比较。'))}
      ${task('ratings', t('Trace human and model grading disagreements on the same answer.', '用同一份回答，定位人工和模型判卷的分歧。'))}`
  }

  // Guide functions produce translated copy for one step and bind only their local controls.
  function render() {
    document.querySelector('.skip').textContent = t('Skip to guide', '跳到演练内容')
    const match = location.hash.match(/^#([a-z]+)\/([1-9]\d?)(?:\/(rewrite|critic\/[123]))?$/)
    if (!match || !Object.hasOwn(catalog, match[1])) return home()
    const [, id, raw, variant] = match
    const guide = window.StudioGuides[id]
    const n = Number(raw)
    const state = (records[id] ??= {})
    if (id === 'review' && n >= 4) state.rewrite = variant === 'rewrite'
    if (id === 'question' && n === 3 && variant?.startsWith('critic/')) {
      state.criticCase = Number(variant.slice(-1))
    }
    function go(step) {
      location.hash = link(id, step)
    }
    function update(patch) {
      const focused = document.activeElement
      const inputs = 'button,input,select,textarea,summary'
      const position = Array.from(main.querySelectorAll(inputs)).indexOf(focused)
      const name = focused?.getAttribute('name')
      const value = focused?.value
      const open = Array.from(main.querySelectorAll('details'), (d) => d.open)
      Object.assign(state, patch)
      save()
      history.replaceState(history.state, '', link(id, n))
      render()
      main.querySelectorAll('details').forEach((d, i) => {
        if (open[i]) d.open = true
      })
      const items = Array.from(main.querySelectorAll(inputs))
      const same = name && items.find((el) => el.name === name && el.value === value)
      const next = same || items[position]
      if (next && next.tagName === focused.tagName) next.focus({ preventScroll: true })
    }
    const ctx = { t, zh: site.zh, step: n, state, go, update, link }
    const lesson = guide(ctx)
    if (n > lesson.steps.length) {
      history.replaceState(null, '', link(id))
      return render()
    }
    save()
    const last = n === lesson.steps.length
    document.title = lesson.steps[n - 1] + ' · ' + label(id) + ' · TrialDesignBench Studio'
    main.innerHTML =
      nav(id, n, lesson.steps) +
      `<h1>${lesson.title}</h1><p class="lede">${lesson.intro}</p>
      <div class="lesson">${lesson.body}</div>
      <footer class="guidance">
        <a class="back" href="${n > 1 ? link(id, n - 1) : '#guides'}">← ${n > 1 ? t('Previous step', '上一步') : t('All guides', '全部演练')}</a>
        <button class="btn primary" data-next>${lesson.next || (last ? t('Finish and return', '完成并返回目录') : t('Next', '下一步') + ' · ' + lesson.steps[n])} →</button>
      </footer>
      <div class="guide-meta">
        ${
          id === 'compare' || id === 'rfeedback'
            ? ''
            : '<span>' +
              t('Simulation only · No live model calls', '仅供演练 · 不调用真实模型') +
              '</span>'
        }
        ${
          id === 'review' || id === 'question'
            ? '<a href="../LICENSE.txt">© 2026 trialdesignbench authors · MIT</a>'
            : ''
        }
        <a href="https://github.com/xjw1001001/TrialDesignBench-Studio/blob/main/${t('INSTALL.md', 'README.zh-CN.md#安装')}">${t('Install Studio', '安装 Studio')} ↗</a>
      </div>`
    main.querySelector('[data-next]').onclick = () => {
      if (lesson.onNext) return lesson.onNext()
      if (last) location.hash = 'guides'
      else go(n + 1)
    }
    lesson.mount?.(main)
  }
  function navigate() {
    setOpen(null)
    render()
    main.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
  document.querySelector('.skip').onclick = (event) => {
    event.preventDefault()
    main.focus()
  }
  for (const panel of [chapters, steps]) {
    panel.addEventListener('click', (event) => {
      const anchor = event.target.closest('a')
      if (anchor && anchor.hash === location.hash) navigate()
    })
  }
  site.onLanguage(() => {
    const open = Array.from(main.querySelectorAll('details'), (el) => el.open)
    render()
    main.querySelectorAll('details').forEach((el, i) => {
      if (i < open.length) el.open = open[i]
    })
  })
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.guide-nav')) setOpen(null)
  })
  window.addEventListener('hashchange', navigate)
  render()
})()
