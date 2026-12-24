// Only the pinned public snapshot is loaded here. Study text is never interpreted as HTML.
;(() => {
  'use strict'
  const site = window.StudioSite
  const { t } = site
  const $ = (selector) => document.querySelector(selector)
  const content = $('#content')
  const search = $('#search')
  const chooser = $('#select')
  const outline = $('#outline')
  const appName = ' · TrialDesignBench Studio'
  const labels = [...document.querySelectorAll('[data-zh]')].map((el) => [el, el.textContent])
  const names = [...document.querySelectorAll('[data-label-zh]')].map((el) => [
    el,
    el.getAttribute('aria-label'),
  ])
  let failed = false
  function translate() {
    for (const [el, en] of labels) el.textContent = t(en, el.dataset.zh)
    for (const [el, en] of names) el.setAttribute('aria-label', t(en, el.dataset.labelZh))
    search.placeholder = t('Search questions…', '搜索研究或题干…')
    if (failed)
      $('#loading').textContent = t(
        'Could not load the collection. Refresh the page or use the upstream submissions link below.',
        '题库加载失败。请刷新页面，或通过下方链接查看原始提交。',
      )
    document.title = t('Question gallery', '公开题库') + appName
  }
  translate()
  site.onLanguage(translate)

  const el = (tag, cls = '', text) => {
    const node = document.createElement(tag)
    if (cls) node.className = cls
    if (text != null) node.textContent = text
    return node
  }
  const original = (tag, cls, text) => {
    const node = el(tag, cls, text)
    node.lang = 'en'
    return node
  }
  const link = (label, href, cls) => {
    const a = el('a', cls, label)
    a.href = href
    return a
  }
  const questions = (n) => t(n + (n === 1 ? ' question' : ' questions'), n + ' 道题')
  const checks = (n) => t(n + (n === 1 ? ' criterion' : ' criteria'), n + ' 条评分项')
  const criteria = (p) => p.rubrics.flatMap((r) => r.criteria)
  const direction = (c) => c.scoring === 'Deduct'
  const studyHash = (s) => '#' + encodeURIComponent(s.id)
  const promptHash = (s, p) => studyHash(s) + '/' + encodeURIComponent(p.id)
  const cellHash = (s, key) => '#coverage/' + encodeURIComponent(s.id) + '/' + key
  const topics = [
    ['endpoints', 'Hypotheses/Endpoints', '假设与终点', 'Endpoints'],
    ['multiplicity', 'Multiplicity control', '多重性控制', 'Multiplicity'],
    ['sample-size', 'Sample size and power', '样本量与效能', 'Sample size'],
    ['interim', 'Interim analyses', '期中分析', 'Interim'],
    ['others', 'Others', '其他', 'Other'],
  ]
  const topic = (p) => topics.find(([, en]) => en === p.design_element) || topics.at(-1)
  const otherNames = new Map([
    ['Primary analysis model and populations', '主要分析模型与分析集'],
    ['Randomization scheme; Stratification factor', '随机化方案与分层因素'],
  ])
  const category = (p) =>
    p.design_element_other
      ? t(p.design_element_other, otherNames.get(p.design_element_other) || p.design_element_other)
      : t(topic(p)[1], topic(p)[2])
  const kind = (p) =>
    p.question_type === 'derivation_required' ? ['Derivation', '推导题'] : ['Extraction', '提取题']
  const notice = () =>
    el(
      'p',
      'notice',
      t(
        'Questions and rubrics are shown in the original English. Try each question before opening its rubric.',
        '题干和评分标准保留英文原文。建议先作答，再展开评分标准。',
      ),
    )
  function sourceLink(label, value, short) {
    const url = new URL(value)
    if (
      url.protocol !== 'https:' ||
      !['github.com', 'clinicaltrials.gov', 'cdn.clinicaltrials.gov', 'doi.org'].includes(url.hostname)
    ) {
      throw new Error('Unrecognized study link')
    }
    const a = link(label, url.href)
    if (short) a.replaceChildren(el('span', 'long', label), el('span', 'short', short))
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    const arrow = el('span', '', '↗')
    arrow.setAttribute('aria-hidden', 'true')
    a.append(arrow)
    a.title = label + t(' (opens in a new tab)', '（在新标签页打开）')
    return a
  }
  function pin(selector, sha, base, suffix = '') {
    if (!/^[a-f0-9]{40}$/i.test(sha)) return
    const a = $(selector)
    a.href = base + sha + suffix
    a.append(' · ' + sha.slice(0, 8))
    a.title = sha
  }
  let timer
  function announce(message) {
    clearTimeout(timer)
    $('.gallery-toast').textContent = message
    timer = setTimeout(() => {
      $('.gallery-toast').textContent = ''
    }, 2800)
  }
  function copyButton(s, p, parent) {
    const button = el('button', 'copy')
    button.title = t('Copy link to ', '复制题目链接 ') + s.name + ' ' + p.id
    button.setAttribute('aria-label', button.title)
    button.append($('#link-icon').content.cloneNode(true), el('span', '', t('Copy link', '复制链接')))
    button.onclick = async () => {
      const url = new URL(promptHash(s, p), location.href).href
      try {
        await navigator.clipboard.writeText(url)
        announce(t('Question link copied', '已复制题目链接'))
      } catch {
        const input = parent.querySelector('.manual') || el('input', 'manual')
        input.readOnly = true
        input.setAttribute('aria-label', t('Question link', '题目链接'))
        input.value = url
        parent.append(input)
        input.select()
        announce(t('Copy the selected link', '请复制所选链接'))
      }
    }
    return button
  }
  function rubric(p) {
    const all = criteria(p)
    const deduct = all.filter(direction).length
    const details = el('details')
    const summary = el('summary', '', t('Scoring rubric', '评分标准'))
    summary.append(el('small', '', checks(all.length)))
    if (deduct) summary.append(el('span', 'caution', deduct + t(' Deduct', ' 条扣分项')))
    const body = el('div', 'rubric')
    if (deduct)
      body.append(
        el(
          'p',
          '',
          t(
            'Studio scoring v1 excludes Deduct criteria. They are shown here with their original scoring direction.',
            'Studio 评分规则 v1 不计入扣分项。此处保留原始评分方向。',
          ),
        ),
      )
    for (const r of p.rubrics) {
      const heading = r.dimension
        ? original('h4', 'row', r.dimension)
        : el('h4', 'row', t('Criteria', '评分项'))
      heading.append(el('small', '', r.artifact))
      body.append(heading)
      if (!r.criteria.length) {
        body.append(
          el('div', 'blank', t('No criteria were supplied for this dimension.', '该维度未提供评分项。')),
        )
        continue
      }
      const list = el('ol')
      for (const c of r.criteria) {
        const item = el('li')
        const flags = el('div', 'flags')
        const level = { High: '高', Medium: '中', Low: '低' }[c.importance] || c.importance
        flags.append(
          el('span', '', t(c.importance + ' importance', '重要性 ' + level)),
          el('span', direction(c) ? 'deduct' : 'add', t(c.scoring, direction(c) ? '扣分' : '加分')),
        )
        item.append(original('span', 'criterion', c.criterion), flags)
        list.append(item)
      }
      body.append(list)
    }
    details.append(summary, body)
    return details
  }
  function question(s, p, grouped = false) {
    const card = el('article')
    card.dataset.question = promptHash(s, p)
    const prompt = el('div', 'prompt')
    const top = el('div', 'row')
    const tags = el('div', 'meta')
    const id = grouped ? link(p.id + ' ↗', promptHash(s, p), 'qid') : el('span', 'qid', p.id)
    if (grouped) id.setAttribute('aria-label', t('Open ', '打开 ') + s.name + ' ' + p.id)
    tags.append(id, el('span', '', category(p)), el('span', 'type', t(...kind(p))))
    if (p.design_element === 'Others' && !p.design_element_other?.trim()) {
      tags.append(el('span', 'caution', t('Needs classification', '待分类')))
    }
    top.append(tags, copyButton(s, p, prompt))
    prompt.append(top, original('h3', '', p.question))
    const details = rubric(p)
    if (s.id === 'rationale-302' && p.id === 'P-007') {
      details.append(
        link(
          t('Practice reviewing P-007 →', '进入 P-007 审题演练 →'),
          site.guides('#review/1'),
          'practice-link',
        ),
      )
    }
    card.append(prompt, details)
    return card
  }
  function sourceLinks(s) {
    const sources = el('div', 'sources')
    sources.append(sourceLink(t('Statistical analysis plan', '统计分析计划'), s.sap, 'SAP'))
    if (s.protocol) sources.append(sourceLink(t('Protocol', '研究方案'), s.protocol))
    sources.append(
      sourceLink(s.nct, 'https://clinicaltrials.gov/study/' + encodeURIComponent(s.nct)),
      sourceLink(t('Paper · DOI', '论文 · DOI'), 'https://doi.org/' + s.doi, t('Paper', '论文')),
      sourceLink(t('Submission JSON', '原始提交 JSON'), s.source, 'JSON'),
    )
    return sources
  }
  function studyInfo(s) {
    const block = el('section', 'study')
    const date = new Intl.DateTimeFormat(t('en-US', 'zh-CN'), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(s.submittedAt))
    const phase = (s.phase || '').replace(/^Phase (.+)$/, t('Phase $1', '$1 期'))
    const meta = el('div', 'meta')
    meta.append(el('span', '', phase), el('span', '', t('Submitted ', '提交于 ') + date))
    block.append(el('h2', '', s.name), meta, original('p', '', s.title), sourceLinks(s))
    return block
  }

  function showCoverage(studies, hash) {
    const intro = el('section', 'study')
    const name = t('Coverage map', '覆盖图')
    intro.append(
      el('h2', '', name),
      el(
        'p',
        '',
        t(
          'Choose a number to read questions for that study and design element.',
          '点击数字，查看对应研究在该设计要素下的公开题目。',
        ),
      ),
    )
    const panel = el('div', 'map')
    const table = el('table')
    table.append(
      el(
        'caption',
        'sr',
        t('Public questions by design element and study', '按设计要素和研究统计公开题目'),
      ),
    )
    const head = table.createTHead().insertRow()
    const heading = (row, text, scope) => {
      const th = el('th', '', text)
      if (text === 'Hypotheses/Endpoints') th.replaceChildren('Hypotheses/', el('wbr'), 'Endpoints')
      th.scope = scope
      row.append(th)
    }
    heading(head, t('Design element', '设计要素'), 'col')
    studies.forEach((s) => heading(head, s.name, 'col'))
    const body = table.createTBody()
    let selected
    for (const [key, en, zh] of topics) {
      const row = body.insertRow()
      const label = t(en, zh)
      heading(row, label, 'row')
      for (const s of studies) {
        const cell = row.insertCell()
        const items = s.prompts.filter((p) => topic(p)[0] === key)
        const n = items.length
        if (!n) {
          const absent = el('span', 'absent', '—')
          absent.setAttribute('aria-hidden', 'true')
          cell.append(absent, el('span', 'sr', t('No public questions', '暂无公开题目')))
          continue
        }
        const a = link(n, cellHash(s, key), n === 1 ? 'few' : n === 2 ? 'some' : 'many')
        a.setAttribute('aria-label', s.name + ' · ' + label + ' · ' + questions(n))
        if (a.hash === hash) {
          a.setAttribute('aria-current', 'true')
          selected = { s, label, items }
        }
        cell.append(a)
      }
    }
    const totals = table.createTFoot().insertRow()
    heading(totals, t('All questions', '全部题目'), 'row')
    for (const s of studies) {
      const a = link(s.prompts.length, studyHash(s))
      a.setAttribute('aria-label', t('Browse ', '浏览 ') + s.name + ' · ' + questions(s.prompts.length))
      totals.insertCell().append(a)
    }
    panel.append(
      table,
      el(
        'p',
        'map-note',
        t(
          'A dash means no public questions. This snapshot excludes private submissions and review status.',
          '横线表示暂无公开题目。本页不包含私有提交和审核状态。',
        ),
      ),
    )
    intro.append(panel)
    content.append(intro)
    document.title = name + appName
    $('#search-count').textContent = name
    if (!selected) return
    const { s, label, items } = selected
    const hits = el('section', 'map-hits')
    const bar = el('div', 'row result')
    const title = s.name + ' · ' + label + ' · ' + questions(items.length)
    bar.append(el('h2', '', title), link(t('Back to map', '返回覆盖图'), '#coverage'))
    hits.append(bar, sourceLinks(s), notice(), ...items.map((p) => question(s, p, true)))
    hits.tabIndex = -1
    content.append(hits)
    document.title = title + appName
    $('#search-count').textContent = title
  }

  function gallery(data) {
    const studies = data.studies
    const prompts = studies.flatMap((s) => s.prompts)
    const marks = prompts.flatMap(criteria)
    const deductions = marks.filter(direction).length
    pin('#revision', data.revision, 'https://github.com/BBSW-org/TrialDesignBench/tree/', '/data/json')
    pin('#catalog', data.sourceRevision, 'https://huggingface.co/datasets/trialdesignbench/source/tree/')
    let viewHash = location.hash
    let cards = []
    let tabs = []
    function sidebar() {
      chooser.replaceChildren(new Option(t('All studies', '全部研究'), ''))
      chooser.options[0].disabled = true
      tabs = studies.map((s) => {
        const a = link('', studyHash(s))
        a.append(
          el('b', '', s.name),
          el(
            'small',
            '',
            questions(s.prompts.length) + ' · ' + checks(s.prompts.flatMap(criteria).length),
          ),
        )
        chooser.add(new Option(s.name, s.id))
        return a
      })
      $('.studies').replaceChildren(...tabs)
      $('#totals').textContent =
        t(studies.length + ' studies', studies.length + ' 项研究') +
        ' · ' +
        questions(prompts.length) +
        ' · ' +
        checks(marks.length)
    }
    function visit(hash) {
      if (hash === location.hash) navigate()
      else location.hash = hash
    }
    function showStudy(study) {
      chooser.value = study.id
      tabs[studies.indexOf(study)].setAttribute('aria-current', 'page')
      const heading = el('div', 'row list-title', questions(study.prompts.length))
      heading.append(el('span', '', study.doi))
      const jump = el('select')
      jump.id = 'question-jump'
      jump.setAttribute('aria-label', t('Jump to a question', '跳转到题目'))
      jump.onchange = () => visit(jump.value)
      const jumpBar = el('div', 'quick-jump')
      jumpBar.append(el('label', '', t('Question', '题目')), jump)
      jumpBar.firstChild.htmlFor = jump.id
      const picker = el('button', '', t('Studies ↑', '选研究 ↑'))
      picker.onclick = () => $('.gallery-side').scrollIntoView()
      jumpBar.append(picker)
      content.append(studyInfo(study), heading, notice(), jumpBar)
      let selected
      for (const p of study.prompts) {
        const hash = promptHash(study, p)
        const card = question(study, p)
        if (viewHash === hash) {
          selected = p
          card.classList.add('selected')
        }
        const a = link('', hash)
        a.append(el('span', '', p.id), t(topic(p)[3], topic(p)[2]))
        a.setAttribute('aria-label', p.id + ' · ' + category(p))
        outline.append(a)
        jump.add(new Option(p.id + ' · ' + t(topic(p)[3], topic(p)[2]), hash))
        cards.push(card)
        content.append(card)
      }
      $('.question-index').hidden = false
      document.title = study.name + (selected ? ' · ' + selected.id : '') + appName
    }
    function showResults(term) {
      const bar = el('div', 'row result')
      const heading = el('h2')
      const clear = el('button', '', t('Clear search', '清空搜索'))
      clear.onclick = () => {
        search.value = ''
        draw()
        const target = content.querySelector('.selected, .map-hits')
        if (target) target.scrollIntoView()
        syncOutline()
        search.focus({ preventScroll: true })
      }
      bar.append(heading, clear)
      content.append(bar, notice())
      let hits = 0
      for (const s of studies) {
        // Keep results stable across languages and never index private grading hints.
        const results = s.prompts.filter((p) =>
          [
            s.name,
            s.title,
            s.doi,
            s.nct,
            p.id,
            p.design_element_other,
            otherNames.get(p.design_element_other),
            ...topic(p),
            ...kind(p),
            p.question,
          ]
            .join(' ')
            .toLowerCase()
            .includes(term),
        )
        if (!results.length) continue
        hits += results.length
        const title = el('div', 'result-study')
        title.append(link(s.name + ' ↗', studyHash(s)), el('span', '', questions(results.length)))
        content.append(title, ...results.map((p) => question(s, p, true)))
      }
      heading.textContent = t(
        hits + (hits === 1 ? ' match' : ' matches') + ' across all studies',
        '共找到 ' + hits + ' 道题',
      )
      $('#search-count').textContent = heading.textContent
      document.title = heading.textContent + appName
      if (!hits)
        content.append(
          el(
            'p',
            '',
            t(
              'Try a study ID, a topic such as multiplicity, or a phrase from a question.',
              '试试研究编号、设计要素（如“多重性”）或英文题干中的词句。',
            ),
          ),
        )
    }
    function draw() {
      const term = search.value.trim().toLowerCase()
      const coverage = viewHash === '#coverage' || viewHash.startsWith('#coverage/')
      const trail = el('div', 'row trail')
      trail.append(
        link(t('Question gallery', '公开题库'), '#content'),
        el('span', '', '›'),
        el(
          'span',
          '',
          term
            ? t('Search results', '搜索结果')
            : coverage
              ? t('Coverage map', '覆盖图')
              : t('Studies', '研究'),
        ),
        el('small', '', t('Public submissions · Read only', '公开提交 · 只读')),
      )
      content.replaceChildren(trail)
      outline.replaceChildren()
      cards = []
      $('.question-index').hidden = true
      $('.map-link').removeAttribute('aria-current')
      tabs.forEach((tab) => tab.removeAttribute('aria-current'))
      chooser.value = ''
      $('#search-count').textContent = ''
      if (term) showResults(term)
      else if (coverage) {
        $('.map-link').setAttribute('aria-current', 'page')
        showCoverage(studies, viewHash)
      } else {
        const study =
          studies.find((s) => viewHash === studyHash(s) || viewHash.startsWith(studyHash(s) + '/')) ||
          studies[0]
        showStudy(study)
      }
      const note = el('div', 'row end-note')
      if (deductions)
        note.append(
          el(
            'span',
            '',
            t(
              'Studio scoring v1 excludes the ' +
                deductions +
                ' criteria marked Deduct across this collection.',
              'Studio 评分规则 v1 不计入全库中的 ' + deductions + ' 条扣分项。',
            ),
          ),
        )
      note.append(link(t('Sources and licenses', '资料来源与许可'), '#sources'))
      content.append(note)
    }
    function syncOutline() {
      if (!cards.length) return
      const bar = $('#site-header').offsetHeight + $('.quick-jump').offsetHeight
      const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 1
      let i = Math.max(
        0,
        cards.findLastIndex((card) => card.getBoundingClientRect().top <= bar + 40),
      )
      if (atEnd) {
        // A short final question can prevent the preceding anchor from reaching the header.
        const linked = cards.findIndex(
          (card) => card.dataset.question === viewHash && card.getBoundingClientRect().bottom > bar,
        )
        i = linked >= 0 ? linked : cards.length - 1
      }
      const a = outline.children[i]
      if (!a.hasAttribute('aria-current')) {
        outline.querySelector('[aria-current]')?.removeAttribute('aria-current')
        a.setAttribute('aria-current', 'location')
      }
      $('#question-jump').selectedIndex = i
    }
    function navigate(initial = false) {
      const hash = location.hash
      const marker = hash === '#sources' || hash === '#content'
      if (marker && !initial) return
      viewHash = hash
      search.value = ''
      draw()
      const target = content.querySelector('.selected, .map-hits')
      if (marker) $(hash).scrollIntoView()
      else if (target) {
        if (target.classList.contains('map-hits')) target.focus({ preventScroll: true })
        target.scrollIntoView()
      } else if (!initial) window.scrollTo(0, 0)
      syncOutline()
    }
    function switchLanguage() {
      const open = new Set(
        [...content.querySelectorAll('details[open]')].map((d) => d.closest('article').dataset.question),
      )
      const bar = $('#site-header').offsetHeight
      const visible = [...content.querySelectorAll('article')].find(
        (card) => card.getBoundingClientRect().bottom > bar,
      )
      const position = visible?.getBoundingClientRect().top
      sidebar()
      draw()
      for (const card of content.querySelectorAll('article')) {
        if (open.has(card.dataset.question)) card.querySelector('details').open = true
        if (visible && position < bar + 110 && visible.dataset.question === card.dataset.question) {
          window.scrollBy(0, card.getBoundingClientRect().top - position)
        }
      }
      syncOutline()
    }
    chooser.onchange = () => visit(studyHash(studies.find((s) => s.id === chooser.value)))
    $('.browser').addEventListener('click', (e) => {
      const a = e.target.closest('a[href^="#"]')
      if (a && a.hash === location.hash && a.hash !== '#content' && a.hash !== '#sources') navigate()
    })
    window.addEventListener('hashchange', () => navigate())
    window.addEventListener('scroll', syncOutline, { passive: true })
    window.addEventListener('resize', syncOutline)
    search.oninput = () => {
      draw()
      if (content.getBoundingClientRect().top < $('#site-header').offsetHeight) window.scrollTo(0, 0)
      syncOutline()
    }
    $('#loading').hidden = true
    $('.browser').hidden = false
    sidebar()
    navigate(true)
    site.onLanguage(switchLanguage)
  }

  fetch('./submissions.json')
    .then((response) => {
      if (!response.ok) throw new Error('Missing submissions')
      return response.json()
    })
    .then(gallery)
    .catch(() => {
      failed = true
      $('.browser').hidden = true
      $('#loading').hidden = false
      translate()
    })
})()
