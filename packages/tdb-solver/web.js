import { createSolver, stages } from './index.js'
import { figureLength } from './figures.js'

const css = `
:host{display:block;min-width:0;color:#193344;font:14px/1.55 Inter,system-ui,sans-serif}
*{box-sizing:border-box}h2,h3,p{margin:0}h2{font-size:19px;letter-spacing:-.35px}h3{font-size:15px}
p,small{color:#51697c}small{font-size:12px}b{font-weight:620}
.omitted{padding:10px 12px;border-radius:8px;background:#fff5de;color:#77500a;overflow-wrap:anywhere}
.grid{display:grid;grid-template-columns:minmax(175px,25%) minmax(0,1fr);border:1px solid #d4dfe6;border-radius:14px;overflow:hidden;background:white}
nav{background:#f5f8f9;border-right:1px solid #dce6ea;padding:22px 14px}main{min-width:0;padding:24px}
main,section{display:grid;align-content:start;gap:14px}
ol{list-style:none;padding:0;margin:14px 0 0;display:grid;gap:6px}
li{display:flex;align-items:center;gap:10px;border-radius:8px;padding:10px 7px;color:#556d7e;font-size:13px}
li span{display:grid;place-items:center;border-radius:50%;width:23px;height:23px;flex:none;background:#e5edf1;font-size:12px}
li[aria-current]{background:#096856;color:white;font-weight:600}li[aria-current] span{background:#fff;color:#096856}
.done{color:#076b59}.done span{background:#d6f2e8}.top{font-weight:650;font-size:12px;color:#187763;letter-spacing:.6px;text-transform:uppercase}
summary{color:#126c5e;cursor:pointer;font-weight:550}details{border:1px solid #dde6eb;border-radius:9px;padding:11px 14px;min-width:0}
pre{font:12px/1.55 ui-monospace,monospace;white-space:pre-wrap;max-height:260px;overflow:auto;overflow-wrap:anywhere;background:#f5f8fa;padding:12px;margin:10px 0 0}
button,.file{font-family:inherit;font-size:13px;line-height:20px;font-weight:600;cursor:pointer;background:white;color:#214257;border-radius:8px;padding:9px 14px;border:1px solid #ccdae2}
button:disabled{opacity:.5;cursor:wait}.primary{background:#096856;color:white;border-color:#096856}.actions{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
meta{display:none}footer{border-top:1px solid #e0e8ed;padding-top:14px;display:grid;gap:10px} .file:focus-within{outline:2px solid #135ca8} .file input{width:1px;height:1px;opacity:0;position:absolute}
[role=alert]{color:#a13023;overflow-wrap:anywhere} [role=alert]:empty{display:none}
@media(max-width:740px){.grid{grid-template-columns:minmax(0,1fr)}nav,main{padding:14px}ol{grid-template-columns:repeat(3,minmax(0,1fr));gap:4px}li{font-size:11px;line-height:1.3;gap:4px;padding:6px 3px;flex-direction:column;text-align:center}}
`
function el(tag, text, cls) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (cls) node.className = cls
  return node
}
function button(text, fn, name, primary = false) {
  const b = el('button', text, primary ? 'primary' : '')
  b.type = 'button'
  b.dataset.testid = 'api-' + name
  b.onclick = fn
  return b
}
function detail(name, value) {
  const d = el('details')
  d.append(
    el('summary', name),
    el('pre', typeof value === 'string' ? value : JSON.stringify(value, null, 2)),
  )
  return d
}
function download(file, content, type = 'application/json') {
  const a = el('a')
  a.download = file
  a.href = URL.createObjectURL(
    new Blob([typeof content === 'string' ? content : JSON.stringify(content, null, 2)], { type }),
  )
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}

// All rendered document and model text uses textContent. No credentials enter a checkpoint.
export async function mountSolver(
  host,
  { input, model, endpoint, provider, checkpoint, save, onResult, onBusy },
) {
  const root = host.shadowRoot || host.attachShadow({ mode: 'open' })
  let session = await createSolver(input, { model, checkpoint })
  let disposed = false
  const alert = el('div')
  alert.setAttribute('role', 'alert')
  function fail(error) {
    alert.textContent = error instanceof Error ? error.message : 'Request failed.'
  }
  function draw() {
    if (disposed) return
    const request = session.preview(),
      trace = session.trace(),
      count = trace.calls.length
    const card = el('div', undefined, 'grid')
    card.dataset.testid = 'api-panel'
    card.dataset.step = request?.stage || 'completed'
    const nav = el('nav'),
      main = el('main'),
      list = el('ol')
    nav.append(el('div', count + ' of 6 calls complete', 'top'), list)
    for (const [i, s] of stages.entries()) {
      const li = el('li', undefined, i < count ? 'done' : '')
      if (i === count) li.setAttribute('aria-current', 'step')
      li.append(el('span', i < count ? '✓' : String(i + 1)), document.createTextNode(s.label))
      list.append(li)
    }
    const current = el('section')
    const meta = el(
      'small',
      model + ' · ' + endpoint + ' · ' + input.pages.length + ' pages · v' + trace.version,
    )
    meta.style.overflowWrap = 'anywhere'
    main.append(meta)
    for (const call of trace.calls) {
      if (call.fallback) {
        const note = el(
          'p',
          'Blank ' +
            call.stage +
            ' fields filled locally (' +
            call.fallback.join(', ') +
            '). ' +
            (call.stage === 'plan'
              ? 'Only the public question was used.'
              : 'A formula is unnecessary for extraction.'),
        )
        note.dataset.testid = 'api-local-' + call.stage
        main.append(note)
      }
    }
    main.append(current, alert)
    if (request) {
      const body = JSON.parse(request.content)
      const source = body.source
      current.append(el('h2', stages[count].label))
      current.append(
        el(
          'p',
          count === 0
            ? 'Read the public question and identify search terms. The browser ranks protocol pages locally.'
            : source
              ? 'Send selected text from physical pages ' +
                source.map((s) => s.page).join(', ') +
                '. Check the excerpts below.'
              : 'Use the question and saved outputs from the preceding steps.',
        ),
      )
      if (source) {
        const figures = source.filter((p) => figureLength(p.text, p.page)).map((p) => p.page)
        if (figures.length) {
          const note = el('small', 'Reviewed figure text in this request · ' + figures.join(', '))
          note.dataset.testid = 'api-included-figures'
          current.append(note)
        }
        // Audit receives the draft and excerpts, not the evidence object. Refer
        // to the saved citations here without adding any data to the request.
        const cited = session.checkpoint().values.evidence?.pages || ''
        const sent = new Set(source.map((p) => p.page))
        const omitted = [...new Set((cited.match(/\d+/g) || []).map(Number))].filter(
          (p) => !sent.has(p),
        )
        if (omitted.length) {
          const note = el(
            'p',
            'Evidence cited pages missing from these excerpts · ' +
              omitted.join(', ') +
              '. Check the original before judging a claim of missing evidence.',
            'omitted',
          )
          note.dataset.testid = 'api-omitted-citations'
          current.append(note)
        }
      }
      const inspect = detail(
        'Inspect API request · ' + request.content.length.toLocaleString() + ' characters',
        request.system +
          '\n\n' +
          JSON.stringify(body, null, 2) +
          '\n\n' +
          JSON.stringify(request.schema, null, 2),
      )
      current.append(
        inspect,
        el(
          'small',
          'One request to the model above. No tools or automatic retries. Save a checkpoint before leaving this tab.',
        ),
      )
      const submit = button(
        'Confirm call ' + (count + 1) + ' of 6 →',
        async () => {
          alert.textContent = ''
          root.querySelectorAll('button,input').forEach((node) => {
            node.disabled = true
          })
          submit.textContent = 'Waiting for ' + model + '…'
          onBusy?.(true)
          try {
            await session.advance(
              provider,
              (req) => !disposed && JSON.stringify(req) === JSON.stringify(request),
            )
            await save?.(session.checkpoint())
          } catch (e) {
            fail(e)
          } finally {
            onBusy?.(false)
            draw()
          }
        },
        'confirm',
        true,
      )
      current.append(el('div', undefined, 'actions'))
      current.lastChild.append(submit)
    } else {
      const result = session.result()
      current.append(
        el('h2', 'Answer ready'),
        el('p', 'All six API calls completed. The R script has not run in this client.'),
        detail('Read answer', result.answer.output),
        detail('Inspect R code', result.answer.code),
      )
      const controls = el('div', undefined, 'actions')
      controls.append(
        button('output.json', () => download('output.json', result.answer.output), 'output'),
        button('output.R', () => download('output.R', result.answer.code, 'text/plain'), 'code'),
        button('Call receipts', () => download('receipts.json', result.trace), 'trace'),
      )
      current.append(controls)
    }
    const foot = el('footer'),
      controls = el('div', undefined, 'actions')
    if (count) {
      const snapshot = session.checkpoint()
      for (const [i, call] of [...trace.calls.entries()].reverse()) {
        const d = detail(i + 1 + ' · ' + stages[i].label + ' · saved', snapshot.values[call.stage])
        foot.append(d)
      }
      controls.append(
        button(
          'Save checkpoint',
          () => download('private-solver-' + count + '.json', session.checkpoint()),
          'save',
        ),
      )
    }
    if (!count) {
      const label = el('label', 'Resume from file', 'file'),
        file = el('input')
      file.type = 'file'
      file.accept = '.json'
      file.dataset.testid = 'api-restore'
      file.onchange = async () => {
        const chosen = file.files[0]
        if (!chosen) return
        const previous = session
        root.querySelectorAll('input,button').forEach((n) => {
          n.disabled = true
        })
        try {
          if (chosen.size > 1024 * 1024) throw Error('Choose a checkpoint smaller than 1 MiB.')
          const restored = await createSolver(input, {
            model,
            checkpoint: JSON.parse(await chosen.text()),
          })
          if (!disposed && session === previous) {
            session = restored
            alert.textContent = ''
            await save?.(session.checkpoint())
          }
        } catch (e) {
          fail(e)
        } finally {
          draw()
        }
      }
      label.append(file)
      controls.append(label)
    }
    foot.append(
      controls,
      el(
        'small',
        'Checkpoints contain private outputs. Keep them local. Use the same question, document, model and package version to resume.',
      ),
    )
    main.append(foot)
    card.append(nav, main)
    root.replaceChildren(el('style', css), card)
    onResult?.(session.result())
  }
  draw()
  return () => {
    disposed = true
  }
}
