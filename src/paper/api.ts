import { nav } from '../core'
import { paperUrl } from './navigation'

export const base = '/api/papers'
export const openPaper = (trial: string, id = '') => nav(paperUrl(trial, id))
export const errText = (e: unknown) => (e instanceof Error ? e.message : 'Could not complete the action.')
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(
    path,
    body === undefined
      ? {}
      : body instanceof File
        ? { method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
  )
  if (r.status === 404 && path.startsWith(base + '?'))
    throw Error('This Studio server needs a restart to open question sets. Save your work before restarting.')
  const data = await r.json()
  if (!r.ok) throw Error(typeof data.detail === 'string' ? data.detail : 'Could not complete this request.')
  return data
}
