// The workspace stores extracted pages. Originals stay in this tab unless the
// contributor explicitly asks for a persistent copy on this browser origin.
type Attachment = { file: File; pagesHash: string; remember: boolean }
const opened = new Map<string, Attachment>()
const storageError = 'Original PDF is available in this tab only. Browser storage is unavailable.'

async function fingerprint(pages: string[]) {
  const data = new TextEncoder().encode(JSON.stringify(pages))
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function browserCopy(id: string, action: 'read' | 'delete' | Attachment) {
  return new Promise<Attachment | undefined>((resolve, reject) => {
    const db = indexedDB.open('trial-design-studio-originals', 1)
    db.onupgradeneeded = () => db.result.createObjectStore('pdf')
    const fail = () => reject(new Error(storageError))
    db.onerror = db.onblocked = fail
    db.onsuccess = () => {
      const tx = db.result.transaction('pdf', action === 'read' ? 'readonly' : 'readwrite')
      const store = tx.objectStore('pdf')
      const get = action === 'read' ? store.get(id) : undefined
      tx.oncomplete = () => resolve(get?.result)
      tx.onabort = tx.onerror = fail
      if (action === 'delete') store.delete(id)
      else if (action !== 'read') store.put(action, id)
      db.result.close()
    }
  })
}

/** Use only after the app has extracted these exact pages from this file. */
export async function attachPdf(id: string, file: File, pages: string[], remember = false) {
  const record = { file, pagesHash: await fingerprint(pages), remember: false }
  opened.set(id, record)
  if (remember) {
    await browserCopy(id, { ...record, remember: true })
    record.remember = true
  }
}

export async function readPdf(id: string, pages: string[]) {
  const record = opened.get(id) ?? (await browserCopy(id, 'read').catch(() => undefined))
  if (!record || record.pagesHash !== (await fingerprint(pages))) return undefined
  return record
}

export async function forgetPdf(id: string) {
  await browserCopy(id, 'delete')
  const record = opened.get(id)
  if (record) record.remember = false
}

export async function verifyPdf(file: File, pages: string[]) {
  if (file.size > 25 * 1024 * 1024) throw Error('Choose a PDF no larger than 25 MB.')
  const r = await fetch('/api/extract', {
    method: 'POST',
    headers: { 'Content-Type': 'application/pdf' },
    body: file,
  })
  const data = await r.json()
  if (!r.ok) throw Error(data.detail || 'Unable to read this PDF.')
  if (data.pages.length !== pages.length || pages.some((text, i) => data.pages[i] !== text))
    throw Error('The extracted pages differ from this trial. Choose the exact PDF you imported.')
}
