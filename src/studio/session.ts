// Opening, saving and importing projects.
import { toast } from 'glass-ux/toast'
import { readJson } from '~/model/bundle'
import { create } from 'zustand'
import {
  addAsset, assetOf, bankFiles, decodePeaks, encodePeaks, filesOf, forgetAsset, loadBank, loadDemos, measurePeaks, restoreKitFiles, newId, peaksOf, setPeaks, site,
  type Asset, type DemoInfo,
} from '~/model/files'
import { blankSong, slug, withLooks, type Look } from '~/model/song'
import { deleteAsset, deleteProject, listProjects, readAssets, readProject, writeAsset, writeProject, type ProjectSummary } from '~/model/storage'
import { openDoc, setStudio, studio, useStudio } from './store'
import { engine } from '~/audio/engine'

interface Session {
  ready: boolean
  failed: string | null
  demos: DemoInfo[]
  projects: ProjectSummary[]
  /** Browser storage refused to open, as in some private windows. */
  storage: boolean
}
export const useSession = create<Session>(() => ({ ready: false, failed: null, demos: [], projects: [], storage: true }))
const lastKey = 'soundplan-composer.last'
const FIRST_DEMO = 'orchard-last-orange'
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const remember = (id: string) => {
  try {
    localStorage.setItem(lastKey, id)
  } catch {
    // Private browsing.
  }
}

interface DemoFile {
  title: string
  looks?: (Look | null)[]
  peaks: Record<string, string>
}
export async function readDemo(id: string) {
  const response = await fetch(site(`demos/${id}.json`))
  if (!response.ok) throw Error('Could not load the demo')
  const demo = (await response.json()) as DemoFile
  for (const [file, text] of Object.entries(demo.peaks)) setPeaks(file, decodePeaks(text))
  const doc = readJson(demo, demo.title)
  doc.song = withLooks(doc.song, demo.looks)
  return doc
}
export async function openDemo(id: string) {
  try {
    openDoc(await readDemo(id), { origin: id, saved: true })
    remember('demo:' + id)
  } catch (error) {
    toast.danger(message(error))
  }
}
export async function openProject(id: string) {
  const record = await readProject(id)
  if (!record) return false
  for (const [file, text] of Object.entries(record.peaks)) if (!peaksOf(file)) setPeaks(file, decodePeaks(text))
  restoreKitFiles(record.doc.instruments)
  openDoc(record.doc, { id: record.id, created: record.created, origin: record.origin, source: record.source, saved: true })
  remember(id)
  return true
}
export function newProject() {
  openDoc({ title: 'Untitled', song: blankSong(), instruments: {}, conditions: [] })
  void save()
}
export async function removeProject(id: string) {
  await deleteProject(id)
  await refreshProjects()
}
async function refreshProjects() {
  try {
    useSession.setState({ projects: await listProjects(), storage: true })
  } catch {
    useSession.setState({ storage: false })
  }
}

// ---- Saving --------------------------------------------------------------------------------------

export async function save() {
  const { id, created, origin, doc, source, saved } = studio()
  if (saved === doc) return
  const peaks: Record<string, string> = {}
  for (const file of filesOf(doc.song, doc.instruments)) {
    const known = peaksOf(file)
    if (known && !bankFiles.has(file) && !assetOf(file)) peaks[file] = encodePeaks(known)
  }
  try {
    await writeProject({ id, created, updated: Date.now(), origin, doc, source, peaks })
    if (studio().id === id) setStudio({ saved: doc, saveError: null })
    remember(id)
    await refreshProjects()
  } catch (error) {
    if (studio().id === id) setStudio({ saveError: message(error) })
  }
}
let timer: ReturnType<typeof setTimeout> | undefined
useStudio.subscribe((state, before) => {
  if (state.doc === before.doc || state.id !== before.id || state.doc === state.saved) return
  clearTimeout(timer)
  timer = setTimeout(() => void save(), 700)
})
/** A copy under a new name. The open project becomes the copy. */
export async function saveCopy() {
  await save()
  const { doc, origin, source } = studio()
  openDoc({ ...doc, title: doc.title + ' copy' }, { origin, source })
  await save()
}

// ---- Importing -----------------------------------------------------------------------------------

export async function importAudio(file: File | Blob, name = (file as File).name): Promise<Asset> {
  const context = await engine.prepare()
  const bytes = await file.arrayBuffer()
  const buffer = await context.decodeAudioData(bytes.slice(0))
  const extension = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toLowerCase() ?? 'wav'
  const asset: Asset = {
    // The id keeps two files with one name apart, and stays readable in an exported score.
    file: `${slug(name.replace(/\.[^.]+$/, ''))}-${newId().slice(0, 6)}.${extension}`,
    ...{ blob: new Blob([bytes], { type: file.type }), name, seconds: buffer.duration, peaks: measurePeaks(buffer), added: Date.now() },
  }
  addAsset(asset)
  try {
    await writeAsset(asset)
  } catch {
    toast.warning('Browser storage is full or unavailable. Export the project to keep this audio.')
  }
  return asset
}

let booting: Promise<void> | undefined
export const boot = () =>
  (booting ??= (async () => {
    try {
      const [, demos] = await Promise.all([loadBank(), loadDemos()])
      useSession.setState({ demos })
      try {
        for (const asset of await readAssets()) addAsset(asset)
      } catch {
        useSession.setState({ storage: false })
      }
      await refreshProjects()
      const last = (() => {
        try {
          return localStorage.getItem(lastKey)
        } catch {
          return null
        }
      })()
      const direct = new URLSearchParams(location.search).get('demo')
      const demo = direct === 'finale-29' ? 'soundplan-finale-foundry-29' : last?.startsWith('demo:') ? last.slice(5) : null
      if (demo ? !demos.some((d) => d.id === demo) : !last || !(await openProject(last).catch(() => false))) await openDemo(FIRST_DEMO)
      else if (demo) await openDemo(demo)
      useSession.setState({ ready: true })
    } catch (error) {
      booting = undefined
      useSession.setState({ failed: message(error) })
    }
  })())

export async function removeAsset(file: string) {
  engine.stopFile()
  forgetAsset(file)
  await deleteAsset(file).catch(() => {})
}
