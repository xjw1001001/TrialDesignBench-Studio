import { publicQuestion } from './index.js'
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
}
async function pages(file) {
  if (!file.name.toLowerCase().endsWith('.pdf')) return (await file.text()).split('\f')
  const pdf = await import('./pdf.mjs')
  pdf.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs'
  const loading = pdf.getDocument({ data: await file.arrayBuffer(), isEvalSupported: false })
  try {
    const doc = await loading.promise
    if (doc.numPages > 800) throw Error('Choose a protocol with at most 800 pages.')
    const result = []
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      result.push(
        content.items
          .map((t) => (t.str || '') + (t.hasEOL ? '\n' : ' '))
          .join('')
          .trim(),
      )
      page.cleanup()
    }
    return result
  } finally {
    await loading.destroy()
  }
}
async function provider({ stage, content }) {
  const r = await fetch('/api/complete', {
    method: 'POST',
    mode: 'same-origin',
    redirect: 'error',
    headers: { 'X-Solver-Client': 'local', 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage, content, model: config.model, confirm: true }),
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
