import { publicQuestion } from './index.js'
import { withFigureText } from './figures.js'
import { mountSolver } from './web.js'
const $ = (id) => document.getElementById(id)
let config
try {
  const response = await fetch('/api/config')
  if (!response.ok) throw Error()
  config = await response.json()
  $('model').textContent = config.model + ' · ' + config.host
  $('start').disabled = false
} catch {
  $('model').textContent = 'Local provider unavailable'
}
$('mode').onchange = () => {
  const packet = $('mode').value === 'packet'
  $('fields').disabled = packet
  $('fields').hidden = packet
  $('filetitle').textContent = packet
    ? 'Public question and pages · JSON'
    : 'Protocol · text PDF, TXT or Markdown'
  $('source').accept = packet ? '.json' : '.pdf,.txt,.md'
  $('source').value = ''
  resetSource()
}
// Standalone uploads remain local. A Studio packet is already pinned and
// cannot be amended here. Changing the PDF discards the previous page drafts.
const panel = $('figure-review')
const selector = $('figure-page')
const editor = $('figure-text')
const included = new Map()
let source,
  renderId = 0

async function inspect(file) {
  const pdf = await import('./pdf.mjs')
  pdf.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs'
  const loading = pdf.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false })
  try {
    const doc = await loading.promise
    if (doc.numPages > 800) throw Error('Choose a protocol with at most 800 pages.')
    const pages = [],
      candidates = []
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      const text = content.items
        .map((t) => (t.str || '') + (t.hasEOL ? '\n' : ' '))
        .join('')
        .trim()
      pages.push(text)
      if (/(?:^|\n)\s*(?:fig(?:ure)?\.?|diagram|图)\s*\d+/im.test(text) || !text) candidates.push(i)
      page.cleanup()
    }
    return { file, doc, loading, pages, candidates }
  } catch (err) {
    await loading.destroy()
    throw err
  }
}

function edited() {
  return editor.value !== (included.get(Number(selector.value)) ?? '')
}
function showText() {
  const page = Number(selector.value)
  editor.value = included.get(page) ?? ''
  $('figure-remove').disabled = !included.has(page)
  $('figure-count').textContent = included.size
    ? 'Included pages · ' + [...included.keys()].sort((a, b) => a - b).join(', ')
    : 'No figure text included'
  $('figure-state').textContent = ''
}

async function draw() {
  const stamp = ++renderId
  const n = Number(selector.value)
  $('figure-image').replaceChildren()
  $('figure-apply').disabled = true
  if (!panel.open || !source?.doc || !n) return
  try {
    const page = await source.doc.getPage(n)
    const size = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: 2000 / Math.max(size.height, size.width) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(viewport.width)
    canvas.height = Math.ceil(viewport.height)
    canvas.setAttribute('aria-label', 'Original PDF page ' + n)
    await page.render({ canvas, viewport }).promise
    if (renderId !== stamp) return
    $('figure-image').replaceChildren(canvas)
    $('figure-apply').disabled = false
    page.cleanup()
  } catch {
    if (renderId === stamp)
      $('figure-state').textContent = 'Could not display this page. Check the original PDF.'
  }
}

function resetSource() {
  renderId++
  if (source?.loading) void source.loading.destroy().catch(() => {})
  source = undefined
  included.clear()
  selector.disabled = false
  selector.replaceChildren()
  editor.value = ''
  $('figure-image').replaceChildren()
  panel.hidden = true
  panel.open = false
  $('start').disabled = !config
}
$('source').onchange = async () => {
  resetSource()
  $('error').textContent = ''
  const file = $('source').files[0]
  if (!file?.name.toLowerCase().endsWith('.pdf') || $('mode').value === 'packet') return
  if (file.size > 25 * 1024 * 1024) {
    $('error').textContent = 'Choose a file up to 25 MiB.'
    return
  }
  const pending = (source = { file })
  $('start').disabled = true
  panel.hidden = false
  $('figure-heading').textContent = 'Checking PDF pages locally…'
  try {
    const loaded = await inspect(file)
    if (source !== pending) return void loaded.loading.destroy()
    source = loaded
    const { candidates, pages } = source
    $('figure-heading').textContent =
      'Review PDF figures · ' + candidates.length + ' possible pages'
    $('figure-hints').textContent = candidates.length
      ? 'Check pages ' + candidates.join(', ') + '. Other pages may contain figures too.'
      : 'No clear captions found. Choose any physical page to inspect it.'
    pages.forEach((_, i) =>
      selector.add(
        new Option(String(i + 1) + (candidates.includes(i + 1) ? ' · check' : ''), String(i + 1)),
      ),
    )
    selector.value = String(candidates[0] ?? 1)
    showText()
    if (panel.open) void draw()
    $('start').disabled = !config
  } catch (err) {
    if (source !== pending) return
    panel.hidden = true
    $('error').textContent = err.message
  }
}
panel.ontoggle = draw
selector.onchange = () => {
  showText()
  void draw()
}
editor.oninput = () => {
  selector.disabled = edited()
  $('figure-state').textContent = edited() ? 'Include or discard edits before changing pages.' : ''
}
$('figure-apply').onclick = () => {
  try {
    const page = Number(selector.value)
    withFigureText(source.pages, [{ page, text: editor.value }])
    included.set(page, editor.value.trim())
    selector.disabled = false
    showText()
  } catch (err) {
    $('figure-state').textContent = err.message
  }
}
$('figure-discard').onclick = () => {
  selector.disabled = false
  showText()
}
$('figure-remove').onclick = () => {
  included.delete(Number(selector.value))
  selector.disabled = false
  showText()
}

async function pages(file) {
  if (!file.name.toLowerCase().endsWith('.pdf')) return (await file.text()).split('\f')
  if (source?.file !== file || !source.pages) throw Error('Reopen this PDF to check its pages.')
  if (edited()) {
    panel.open = true
    throw Error('Include or discard the pending figure text first.')
  }
  return withFigureText(
    source.pages,
    [...included].map(([page, text]) => ({ page, text })),
  )
}
async function provider({ stage, content, version }) {
  const r = await fetch('/api/complete', {
    method: 'POST',
    mode: 'same-origin',
    redirect: 'error',
    headers: { 'X-Solver-Client': 'local', 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage, content, version, model: config.model, confirm: true }),
  })
  const result = await r.json()
  if (!r.ok) throw Error(result.detail || 'Check the model endpoint.')
  return result
}
$('form').onsubmit = async (e) => {
  e.preventDefault()
  $('start').disabled = true
  $('error').textContent = ''
  try {
    const file = $('source').files[0]
    if (!file || file.size > 25 * 1024 * 1024) throw Error('Choose a protocol file up to 25 MiB.')
    const input =
      $('mode').value === 'packet'
        ? JSON.parse(await file.text())
        : {
            question: publicQuestion($('question').value.trim(), {
              id: $('qid').value,
              element: $('element').value.trim(),
              kind: $('kind').value,
            }),
            pages: await pages(file),
          }
    await mountSolver($('workspace'), {
      input,
      model: config.model,
      endpoint: config.host,
      provider,
      onBusy: (busy) => {
        $('reset').disabled = busy
      },
    })
    $('identity').textContent =
      input.question.id +
      ' · ' +
      input.question.design_element +
      ' · ' +
      input.pages.length +
      ' pages'
    $('prompt').textContent = input.question.question
    $('summary').hidden = false
    $('summary').open = true
    $('form').hidden = true
    $('reset').hidden = false
  } catch (err) {
    $('error').textContent =
      err instanceof SyntaxError ? 'Choose a public input JSON file.' : err.message
  } finally {
    $('start').disabled = false
  }
}
$('reset').onclick = () => location.reload()
