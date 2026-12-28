// Projects and imported audio, kept in this browser.
import type { Asset } from './files'
import type { Doc } from './song'

export interface ProjectRecord {
  id: string
  created: number
  updated: number
  /** Bundled demo this project started from. */
  origin?: string | undefined
  doc: Doc
  source: 'notes' | 'recording' | 'both'
  /** Waveforms of the demo recordings, so a saved copy can draw them. */
  peaks: Record<string, string>
}
export type ProjectSummary = Pick<ProjectRecord, 'id' | 'created' | 'updated' | 'origin'> & { title: string }

let database: Promise<IDBDatabase> | undefined
const open = () =>
  (database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('soundplan-composer', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('projects', { keyPath: 'id' })
      request.result.createObjectStore('assets', { keyPath: 'file' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? Error('Browser storage is unavailable'))
  }))

async function run<T>(store: 'projects' | 'assets', mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode)
    const request = work(transaction.objectStore(store))
    transaction.oncomplete = () => resolve(request.result)
    transaction.onerror = transaction.onabort = () => reject(transaction.error ?? Error('Could not use browser storage'))
  })
}

export const readProject = (id: string) => run<ProjectRecord | undefined>('projects', 'readonly', (s) => s.get(id))
export const writeProject = (project: ProjectRecord) => run('projects', 'readwrite', (s) => s.put(project))
export const deleteProject = (id: string) => run('projects', 'readwrite', (s) => s.delete(id))
export const listProjects = async (): Promise<ProjectSummary[]> => {
  const all = await run<ProjectRecord[]>('projects', 'readonly', (s) => s.getAll())
  return all
    .map(({ id, created, updated, origin, doc }) => ({ id, created, updated, origin, title: doc.title }))
    .sort((a, b) => b.updated - a.updated)
}
export const readAssets = () => run<Asset[]>('assets', 'readonly', (s) => s.getAll())
export const writeAsset = (asset: Asset) => run('assets', 'readwrite', (s) => s.put(asset))
export const deleteAsset = (file: string) => run('assets', 'readwrite', (s) => s.delete(file))
