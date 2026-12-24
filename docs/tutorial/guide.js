import { groups, chapters, copy, quizzes } from './lessons.js'
import { frames } from './frames.js'
import { criticEntry, criticLesson } from './critic.js'

const $ = (s) => document.querySelector(s)
const app = $('#app'),
  modal = $('#overlay')
const order = groups.flatMap((g) => g.parts)
const paths = order.flatMap((id) => frames[id].map((_, i) => id + '/' + (i + 1)))
const total = paths.length
const store = 'tdb.tutorial.1'
function read() {
  try {
    return JSON.parse(localStorage.getItem(store)) || {}
  } catch {
    return {}
  }
}
let locale =
  new URL(location.href).searchParams.get('lang') ||
  read().locale ||
  (navigator.language.startsWith('zh') ? 'zh' : 'en')
const t = (en, zh) => (locale === 'zh' ? zh : en)
const pair = (arr) => t(...arr)
const escape = (str) =>
  String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const svg = (id, size = 17) =>
  '<svg aria-hidden="true" class="icon" width="' +
  size +
  '" height="' +
  size +
  '"><use href="#' +
  id +
  '"/></svg>'
const pad = (n) => String(n).padStart(2, '0')
const part = (id) => groups.findIndex((g) => g.parts.includes(id))
const chapter = (id) => pair(chapters[id])
const path = (id, i = 0) => id + '/' + (i + 1)
const href = (to, cls, caption) => '<a href="#' + to + '" class="' + cls + '">' + caption + '</a>'
const aButton = (id, label, cls = '', extra = '') =>
  '<button data-action="' + id + '" class="' + cls + '" ' + extra + '>' + label + '</button>'
const title = (id, i) => pair(copy[id][i])
const visited = new Set(
  Array.isArray(read().viewed) ? read().viewed.filter((v) => paths.includes(v)) : [],
)
let resume = paths.includes(read().resume) ? read().resume : paths[0]
let current, timer
function save() {
  try {
    localStorage.setItem(store, JSON.stringify({ locale, viewed: [...visited], resume }))
  } catch {}
}
function notify(text) {
  $('#toast').textContent = text
  $('#toast').classList.add('on')
  clearTimeout(timer)
  timer = setTimeout(() => $('#toast').classList.remove('on'), 1900)
}
function short(id) {
  return frames[id].length + ' ' + t(frames[id].length === 1 ? 'step' : 'steps', '步')
}
function nextPath(id) {
  return id === 'author'
    ? 'new'
    : id === 'new'
      ? 'agent'
      : id === 'agent'
        ? 'evaluation'
        : order[order.indexOf(id) + 1]
}
function intro() {
  const n = visited.size
  const finished = n === total
  const start = finished ? paths[0] : resume
  const cards = groups
    .map((g, i) => {
      const primary = g.parts[0]
      const links = g.parts
        .map((id) => {
          const done = frames[id].every((x, k) => visited.has(path(id, k)))
          return href(
            path(id),
            'module',
            '<span>' +
              chapter(id) +
              '</span><small>' +
              (done ? svg('check', 15) : '') +
              short(id) +
              svg('arrow', 15) +
              '</small>',
          )
        })
        .join('')
      return (
        '<article class="case c' +
        i +
        '"><a class="cover" href="#' +
        path(primary) +
        '"><div class="art"><svg viewBox="0 0 360 142" aria-hidden="true"><rect width="360" height="142" fill="url(#dots)"/><use href="#art' +
        i +
        '"/></svg></div><div class="inner"><div class="case-label">' +
        t('Case', '案例') +
        ' ' +
        pad(i + 1) +
        ' <i></i> ' +
        g.trial +
        '</div><h2>' +
        pair(g.title) +
        '</h2><p>' +
        pair(g.desc) +
        '</p></div></a><div class="modules">' +
        links +
        '</div></article>'
      )
    })
    .join('')
  app.innerHTML =
    '<div class="landing"><section class="intro"><div><div class="eyebrow">' +
    t('Interactive tutorials', '交互教程') +
    ' <i></i> ' +
    t('3 walkthroughs', '3 组图解') +
    ' <i></i> ' +
    total +
    t(' steps', ' 步') +
    '</div><h1>' +
    t('Build a trial benchmark', '动手构建试验设计评测集') +
    '</h1><p>' +
    t(
      'Follow the highlighted controls in Studio screenshots. Practice without signing in, sending data or changing a workspace.',
      '跟着 Studio 实机截图，点击高亮处逐步练习。无需登录，演示不会发送资料或改动工作区。',
    ) +
    '</p></div><div class="start">' +
    href(
      start,
      'primary',
      (finished
        ? t('Start again', '重新开始')
        : n
          ? t('Continue tutorial', '继续学习')
          : t('Start tutorial', '开始学习')) + svg('arrow', 19),
    ) +
    (n ? '<small>' + n + ' / ' + total + ' ' + t('steps viewed', '步已看') + '</small>' : '') +
    '</div></section>' +
    criticEntry(t) +
    '<div class="grid">' +
    cards +
    '</div>' +
    '<section class="more"><h2>' +
    t('Before you start', '开始前先了解') +
    '</h2>' +
    faq(
      t('What is real in these examples?', '哪些内容来自真实试验？'),
      t(
        'The first two cases use public statistical analysis plans (SAPs). Patient scenarios, model responses and VISIT-01 ratings are simulated. The demonstration uses screenshots of a development version of Studio. Some features may differ from the published code.',
        '前两个案例使用公开的统计分析计划（SAP）。患者情景、模型回复和 VISIT-01 评分均为模拟。截图来自 Studio 开发版，部分功能与公开代码可能有差异。',
      ) +
        ' <a href="../#sources">' +
        t('Public source notes', '公开来源') +
        ' ↗</a>',
    ) +
    faq(
      t(
        'How do decisions, questions and criteria fit together?',
        '决策、题目和评分标准是什么关系？',
      ),
      t(
        'A trial contains design decisions. A decision records a rule and the passages supporting it. Multiple questions can test that rule. Each question has its own prompt and scoring criteria. The author submits the decision with its questions for review.',
        '一个试验包含多条设计决策。每条决策记录规则和原文依据，可以用多道题考察。同一道题有自己的题干和评分标准。作者将决策和相关题目一起送审。',
      ),
    ) +
    faq(
      t('How do I practice in Studio itself?', '怎么在自己的 Studio 里练习？'),
      t(
        'Follow the local setup guide. Use the disposable workshop for manual scoring and the separate walkthrough for the two raters. Live agent calls require AI settings and your confirmation. Only use sources you have permission to share.',
        '按照本地安装说明启动 Studio。人工打分用临时工作区，双评分者对比使用单独的演示工作区。真实模型请求需要配置 AI settings 并确认发送，请只用获准分享的资料。',
      ) +
        '<div class="commands"><code>python scripts/dev.py --demo</code><code>python scripts/dev.py --walkthrough</code></div><a href="https://github.com/xjw1001001/TrialDesignBench-Studio/blob/main/INSTALL.md">' +
        t('Local setup guide', '本地安装说明') +
        ' ↗</a>',
    ) +
    '</section></div>'
}
const faq = (q, a) =>
  '<details><summary>' + q + '</summary><div class="detail">' + a + '</div></details>'
function marker(f, cls = 'hotspot') {
  const [x, y, w, h] = f.box
  const px = 6,
    py = 6
  const style =
    'left:' +
    ((x - px) / f.w) * 100 +
    '%;top:' +
    ((y - py) / f.h) * 100 +
    '%;width:' +
    ((w + px * 2) / f.w) * 100 +
    '%;height:' +
    ((h + py * 2) / f.h) * 100 +
    '%'
  const off = x + w + 50 > f.w ? ' leftmark' : ''
  return (
    '<button class="' +
    cls +
    off +
    '" data-action="next" aria-label="' +
    escape(t('Continue with ', '点击继续 · ') + f.target) +
    '" style="' +
    style +
    '"><span></span></button>'
  )
}
function stage(f, label) {
  return (
    '<div class="shot" style="aspect-ratio:' +
    f.w +
    '/' +
    f.h +
    '"><img alt="' +
    escape(label + ' · ' + f.target) +
    '" draggable="false" src="./images/' +
    f.image +
    '" width="' +
    f.w +
    '" height="' +
    f.h +
    '">' +
    marker(f) +
    '</div>'
  )
}
function links(id, i) {
  return (
    '<nav class="dots" aria-label="' +
    t('Chapter steps', '本章步骤') +
    '">' +
    frames[id]
      .map(
        (s, n) =>
          '<a title="' +
          escape(n + 1 + ' · ' + title(id, n)) +
          '" aria-label="' +
          escape(n + 1 + ' · ' + title(id, n)) +
          '" href="#' +
          path(id, n) +
          '" ' +
          (n === i ? 'aria-current="step"' : '') +
          ' class="' +
          (visited.has(path(id, n)) ? 'seen' : '') +
          '"></a>',
      )
      .join('') +
    '</nav>'
  )
}
function controls(id, i) {
  const prev = i > 0 ? path(id, i - 1) : ''
  const last = i === frames[id].length - 1
  return (
    '<div class="controls">' +
    href(
      prev,
      'secondary',
      svg('back') + (i === 0 ? t('All cases', '目录') : t('Back', '上一步')),
    ) +
    aButton(
      'next',
      (last
        ? quizzes[id]
          ? t('Quick check', '小测验')
          : t('Next case', '练习补题')
        : t('Next', '下一步')) + svg('arrow'),
      'primary',
    ) +
    '</div>'
  )
}
function chrome(id) {
  const g = groups[part(id)]
  return (
    '<div class="trail">' +
    href('', 'all', svg('back') + t('All tutorials', '教程首页')) +
    '<span class="separator">/</span><span>' +
    (id === 'new' ? t('New study', '新试验') : g.trial) +
    '</span><strong>' +
    chapter(id) +
    '</strong><div class="extras">' +
    aButton(
      'outline',
      svg('list') + '<span>' + t('Contents', '步骤目录') + '</span>',
      'secondary',
      'aria-label="' + t('Contents', '步骤目录') + '"',
    ) +
    aButton(
      'share',
      svg('share') + '<span>' + t('Share step', '复制链接') + '</span>',
      'secondary',
      'aria-label="' + t('Share step', '复制链接') + '"',
    ) +
    '</div></div>'
  )
}
function sourceLinks(id) {
  const doc = id === 'author' ? '24/NCT03036124' : id === 'agent' ? '43/NCT03430843' : null
  if (!doc) return ''
  const pages = id === 'author' ? [17, 18] : [33, 9]
  return (
    '<nav class="sources" aria-label="SAP"><span>' +
    t('Original SAP', '核对 SAP 原文') +
    '</span>' +
    pages
      .map(
        (page) =>
          '<a href="https://cdn.clinicaltrials.gov/large-docs/' +
          doc +
          '/SAP_001.pdf#page=' +
          page +
          '" target="_blank" rel="noopener noreferrer">' +
          t('p. ' + page, '第 ' + page + ' 页') +
          ' ↗</a>',
      )
      .join('') +
    '</nav>'
  )
}
function lesson(id, i) {
  const f = frames[id][i],
    n = frames[id].length
  const msg = t(f.description, copy[id][i][2])
  const sample = f.paste
    ? '<div class="material">' +
      aButton('sample', t('See sample text', '查看示例文本'), 'text') +
      aButton('copy', svg('copy', 14) + t('Copy', '复制'), 'text') +
      '</div>'
    : ''
  const image =
    '<section class="viewer"><div class="shotwrap">' +
    stage(f, title(id, i)) +
    '</div><div class="tools"><small><i></i>' +
    t('Select the orange outline to continue.', '点橙框进入下一步。') +
    '</small>' +
    aButton('zoom', svg('zoom') + t('Enlarge', '放大查看'), 'text') +
    '</div></section>'
  const panel =
    '<section class="panel"><div class="body"><div class="eyebrow">' +
    t('Step ', '步骤 ') +
    pad(i + 1) +
    ' / ' +
    pad(n) +
    '</div>' +
    links(id, i) +
    '<h1>' +
    title(id, i) +
    '</h1><p>' +
    escape(msg) +
    '</p>' +
    sample +
    '<button class="target" data-action="next"><span class="square"></span><span>' +
    escape(f.target) +
    '</span>' +
    svg('arrow', 16) +
    '</button></div>' +
    controls(id, i) +
    '</section>'
  app.innerHTML =
    chrome(id) +
    '<div class="lesson">' +
    image +
    panel +
    '</div>' +
    '<div class="caption"><span>' +
    svg('info', 16) +
    t(
      'Screenshot practice. No actions are sent to Studio.',
      '这是截图演练，操作不会提交到 Studio。',
    ) +
    '</span>' +
    sourceLinks(id) +
    '<span>' +
    t('Use ← and → to move between steps.', '也可以按 ← 和 → 切换步骤。') +
    '</span></div>'
  const next = frames[id][i + 1]
  if (next) {
    const preload = new Image()
    preload.src = './images/' + next.image
  }
}
function quiz(id) {
  const [q, answers] = quizzes[id]
  const next = nextPath(id)
  const g = groups[part(id)]
  app.innerHTML =
    chrome(id) +
    '<section class="quiz c' +
    part(id) +
    '"><div class="art"><svg viewBox="0 0 360 142" aria-hidden="true"><rect width="360" height="142" fill="url(#dots)"/><use href="#art' +
    part(id) +
    '"/></svg></div><div class="body"><div class="eyebrow">' +
    t('Quick check', '小测验') +
    ' <i></i> ' +
    g.trial +
    '</div><h1>' +
    pair(q) +
    '</h1><div class="answers">' +
    answers
      .map((a, i) =>
        aButton(
          'answer',
          '<b>' + String.fromCharCode(65 + i) + '</b><span>' + pair(a) + '</span>',
          'choice',
          'data-index="' + i + '" aria-pressed="false"',
        ),
      )
      .join('') +
    '</div><p id="explain" aria-live="polite">' +
    t('Choose an answer to see the reasoning.', '选一项查看解析。') +
    '</p><div class="controls">' +
    href(path(id, frames[id].length - 1), 'secondary', svg('back') + t('Back', '上一步')) +
    href(
      next ? path(next) : '',
      'primary',
      (next ? t('Next · ', '继续 · ') + chapter(next) : t('All tutorials', '返回教程首页')) +
        svg('arrow'),
    ) +
    '</div></div></section>'
}

function showDialog(mode, heading, content) {
  modal.className = mode
  modal.innerHTML =
    '<div class="modalhead"><h2 id="modal-title">' +
    escape(heading) +
    '</h2>' +
    aButton('close', svg('close', 21), 'secondary', 'aria-label="' + t('Close', '关闭') + '"') +
    '</div>' +
    content
  modal.setAttribute('aria-labelledby', 'modal-title')
  modal.showModal()
}
function zoom(f) {
  showDialog(
    'zoom',
    f.target,
    '<div class="zoomtools">' +
      aButton('fit', svg('expand') + t('Fit screen', '查看全图'), 'text') +
      aButton('focus', svg('zoom') + t('Focus on control', '定位操作区'), 'text') +
      '</div><div class="scrollshot">' +
      stage(f, f.target) +
      '</div>',
  )
  scaleView(f, false)
}
function scaleView(f, fit) {
  const area = $('.scrollshot'),
    shot = area.querySelector('.shot')
  const width = fit
    ? Math.min(area.clientWidth, (area.clientHeight * f.w) / f.h)
    : Math.max(f.w, area.clientWidth)
  shot.style.width = width + 'px'
  const [x, y, w, h] = f.box
  const scale = width / f.w
  area.scrollLeft = (x + w / 2) * scale - area.clientWidth / 2
  area.scrollTop = (y + h / 2) * scale - area.clientHeight / 2
}
function outline() {
  const { id, i } = current
  const contents = order
    .map((key) => {
      const label =
        (key === 'new' ? t('New study', '新试验') : groups[part(key)].trial) + ' · ' + chapter(key)
      return (
        '<details ' +
        (key === id ? 'open' : '') +
        '><summary>' +
        label +
        '</summary>' +
        frames[key]
          .map((f, j) =>
            href(
              path(key, j),
              key === id && i === j ? 'selected' : '',
              '<b>' +
                pad(j + 1) +
                '</b>' +
                title(key, j) +
                (visited.has(path(key, j)) ? svg('check') : ''),
            ),
          )
          .join('') +
        (quizzes[key] ? href(key + '/check', 'check', t('Quick check', '小测验')) : '') +
        '</details>'
      )
    })
    .join('')
  showDialog(
    'outline',
    t('Contents', '步骤目录'),
    '<div class="outline-body">' + contents + '</div>',
  )
}
function render(focus = false) {
  const [id, step] = location.hash.slice(1).split('/')
  const valid = order.includes(id),
    check = valid && step === 'check' && !!quizzes[id]
  const i = Number(step) - 1
  const real = valid && Number.isInteger(i) && i >= 0 && i < frames[id].length
  current = check || real ? { id, i, check } : null
  if (modal.open) modal.close()
  document.documentElement.lang = t('en', 'zh-Hans')
  $('#language').textContent = t('中文', 'English')
  $('.guides-home').textContent = t('All guides', '全部演练')
  $('.guides-home').href = '../workflows/?lang=' + t('en', 'zh')
  $('#home').textContent = t('Chapters', '截图教程')
  $('#home').hidden = !current && id !== 'critic'
  $('#gallery').setAttribute('aria-label', t('Question gallery', '公开题库'))
  if (id === 'critic') {
    document.title = 'Critic Agent · ' + t('Test the rubric', '检验评分标准') + ' | TrialDesignBench Studio'
    criticLesson(app, t, i)
    if (focus) app.focus({ preventScroll: true })
    window.scrollTo(0, 0)
    return
  }
  document.title =
    (current
      ? chapter(id) + ' · ' + (check ? t('Quick check', '小测验') : title(id, i))
      : t('Interactive tutorials', '交互教程')) + ' | TrialDesignBench Studio'
  if (real) {
    resume = path(id, i)
    visited.add(resume)
    save()
    lesson(id, i)
  } else if (check) quiz(id)
  else intro()
  if (focus) app.focus({ preventScroll: true })
  window.scrollTo(0, 0)
}
function goNext() {
  if (!current || current.check) return
  const { id, i } = current
  if (modal.open) modal.close()
  location.hash = frames[id][i + 1]
    ? path(id, i + 1)
    : quizzes[id]
      ? id + '/check'
      : path(nextPath(id))
}
function sample(f) {
  showDialog(
    'sample',
    t('Sample text', '示例文本'),
    '<pre dir="ltr">' +
      escape(f.paste) +
      '</pre>' +
      aButton('copy', svg('copy') + t('Copy text', '复制文本'), 'primary'),
  )
}
function answer(el) {
  const { id } = current
  const [, , right, why] = quizzes[id]
  const correct = Number(el.dataset.index) === right
  for (const b of document.querySelectorAll('.choice')) {
    b.className = 'choice'
    b.setAttribute('aria-pressed', String(b === el))
  }
  el.classList.add(correct ? 'right' : 'wrong')
  $('#explain').innerHTML =
    '<b>' +
    (correct ? t('Correct. ', '答对了。') : t('Take another look. ', '再想一想。')) +
    '</b>' +
    pair(why)
}
document.addEventListener('click', async (e) => {
  if (e.target.closest('.viewer .shot img') && current && !current.check) {
    zoom(frames[current.id][current.i])
    return
  }
  if (modal.open && e.target.closest('a')) modal.close()
  const b = e.target.closest('button')
  if (!b) return
  if (b.id === 'language') {
    locale = t('zh', 'en')
    const url = new URL(location.href)
    url.searchParams.set('lang', locale)
    history.replaceState(null, '', url)
    save()
    render()
    return
  }
  if (!current) return
  const f = frames[current.id][current.i],
    act = b.dataset.action
  if (act === 'close') modal.close()
  if (act === 'next') goNext()
  if (act === 'zoom') zoom(f)
  if (act === 'focus' || act === 'fit') scaleView(f, act === 'fit')
  if (act === 'outline') outline()
  if (act === 'sample') sample(f)
  if (act === 'answer') answer(b)
  if (act === 'copy' || act === 'share') {
    const url = new URL(location.href)
    url.searchParams.set('lang', locale)
    const value = act === 'share' ? url.href : f.paste
    try {
      await navigator.clipboard.writeText(value)
      const label = t('Copied', '已复制')
      if (modal.open) {
        const prev = b.innerHTML
        b.textContent = label
        setTimeout(() => (b.innerHTML = prev), 1500)
      } else notify(label)
    } catch {
      if (modal.open) modal.close()
      showDialog('sample', t('Select and copy', '选中后复制'), '<textarea readonly></textarea>')
      modal.querySelector('textarea').value = value
      modal.querySelector('textarea').select()
    }
  }
})
document.addEventListener('keydown', (e) => {
  if (!current || modal.open || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.repeat) return
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return
  e.preventDefault()
  const { id, i, check } = current
  if (e.key === 'ArrowRight') {
    if (check) location.hash = nextPath(id) ? path(nextPath(id)) : ''
    else goNext()
  } else location.hash = check ? path(id, frames[id].length - 1) : i ? path(id, i - 1) : ''
})
window.addEventListener('hashchange', () => render(true))
modal.addEventListener('click', (e) => {
  if (
    e.target === modal &&
    (e.clientX < modal.getBoundingClientRect().left ||
      e.clientX > modal.getBoundingClientRect().right ||
      e.clientY < modal.getBoundingClientRect().top ||
      e.clientY > modal.getBoundingClientRect().bottom)
  )
    modal.close()
})
render()
