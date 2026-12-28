// The open project, its history, and what the panels are looking at.
import { castDraft, produce, type Draft } from 'immer'
import type { SongSource } from 'soundplan'
import { create } from 'zustand'
import { blankSong, clamp, compile, noteKey, timingOf, type Doc, type SongDraft } from '~/model/song'
import { newId } from '~/model/files'

export type Rendering = 'notes' | 'recording' | 'both'
export interface HistoryEntry {
  label: string
  doc: Doc
}
export interface Cursor {
  step: number
  /** Polyphonic note column inside the channel. */
  column: number
  field: 'note' | 'length' | 'velocity' | 'fx'
}
/** A block of tracker cells or piano-roll time, end exclusive. */
export interface Range {
  from: number
  to: number
  firstChannel: number
  lastChannel: number
}
export interface Loop {
  from: number
  to: number
}
export interface Monitor {
  muted: number[]
  soloed: number[]
}
export interface StudioState {
  id: string
  created: number
  origin: string | undefined
  doc: Doc
  /** Document as last written to browser storage. Undefined until the first change. */
  saved: Doc | undefined
  saveError: string | null
  past: HistoryEntry[]
  future: HistoryEntry[]
  coalesce: { key: string; at: number } | null

  source: Rendering
  /** Which list the channel-shaped panels follow. */
  focus: 'channel' | 'layer'
  channel: number
  layer: number
  /** Clip in the selected recorded layer. */
  clip: number
  block: number | null
  notes: string[]
  cursor: Cursor
  range: Range | null
  loop: Loop | null
  loopOn: boolean
  channels: Monitor
  layers: Monitor

  rowSteps: number
  snap: number
  octave: number
  advance: number
  velocity: number
  follow: boolean
  /** Taking down what is played, while the song runs. */
  armed: boolean
  /** Recorded notes land on this many places a beat. Zero keeps their own time. */
  recordGrid: number
  recordMode: 'overdub' | 'replace'
  metronome: boolean
  countIn: boolean
  scale: { root: number; name: string; lock: boolean }
  /** Pixels per beat in the arrangement and automation. */
  zoom: number
}

const settingsKey = 'soundplan-composer.settings.v1'
const remembered = ['octave', 'advance', 'velocity', 'follow', 'metronome', 'countIn', 'zoom', 'recordGrid', 'recordMode'] as const
const settings = (): Partial<StudioState> => {
  try {
    const saved = JSON.parse(localStorage.getItem(settingsKey) ?? '{}') as Partial<StudioState>
    return Object.fromEntries(remembered.flatMap((k) => (k in saved ? [[k, saved[k]]] : [])))
  } catch {
    return {}
  }
}

const rowsFor = (song: SongSource) =>
  [4, 6, 3, 8, 2, 1].map((perBeat) => song.stepsPerBeat / perBeat).find(Number.isInteger) ?? 1

const fresh = (doc: Doc) => ({
  ...{ past: [], future: [], coalesce: null, saveError: null },
  ...{ focus: 'channel' as const, channel: 0, layer: 0, clip: 0, block: null, notes: [], range: null, loop: null, loopOn: false },
  cursor: { step: 0, column: 0, field: 'note' as const },
  ...{ channels: { muted: [], soloed: [] }, layers: { muted: [], soloed: [] }, armed: false },
  rowSteps: rowsFor(doc.song),
  snap: rowsFor(doc.song),
  scale: doc.song.markers
    ? { root: doc.song.markers.tonic, name: doc.song.markers.minor ? 'minor' : 'major', lock: false }
    : { root: 0, name: 'chromatic', lock: false },
})

const blank: Doc = { title: 'Untitled', song: blankSong(), instruments: {}, conditions: [] }
export const useStudio = create<StudioState>(() => ({
  ...{ id: newId(), created: Date.now(), origin: undefined, doc: blank, saved: undefined, source: 'notes' },
  ...fresh(blank),
  ...{ octave: 4, advance: 1, velocity: 0.8, follow: true, metronome: false, countIn: true, zoom: 24, recordGrid: 4, recordMode: 'overdub' },
  ...settings(),
}))
useStudio.subscribe((state, before) => {
  if (remembered.every((k) => state[k] === before[k])) return
  try {
    localStorage.setItem(settingsKey, JSON.stringify(Object.fromEntries(remembered.map((k) => [k, state[k]]))))
  } catch {
    // Private browsing. The settings last for this visit.
  }
})

export const studio = useStudio.getState
export const setStudio = useStudio.setState

export function openDoc(
  doc: Doc,
  options: { id?: string; created?: number; origin?: string | undefined; source?: Rendering; saved?: boolean } = {},
) {
  setStudio({
    ...fresh(doc),
    ...{ id: options.id ?? newId(), created: options.created ?? Date.now(), origin: options.origin, doc },
    saved: options.saved ? doc : undefined,
    source: options.source ?? (doc.song.recording?.length ? 'recording' : 'notes'),
  })
}

const HISTORY = 300
/**
 * Change the document as one undo step. Edits that share a key within a second join up, for drags and typing.
 * A key that starts with `take-` joins for as long as nothing else changes, so a whole recording undoes at once.
 */
export function edit(label: string, recipe: (doc: Draft<Doc>) => void, key?: string) {
  const { doc, past, coalesce } = studio()
  const next = produce(doc, recipe)
  if (next === doc) return
  const now = Date.now()
  const joined = key !== undefined && coalesce?.key === key && (now - coalesce.at < 1000 || key.startsWith('take-')) && past.length > 0
  setStudio({
    doc: next,
    past: joined ? past : [...past.slice(-HISTORY + 1), { label, doc }],
    future: [],
    coalesce: key === undefined ? null : { key, at: now },
  })
}
export const editSong = (label: string, recipe: (song: SongDraft) => void, key?: string) =>
  edit(label, (doc) => recipe(doc.song), key)

/** Keep the selection inside the document that history brought back. */
function settle(doc: Doc): Partial<StudioState> {
  const { channel, layer, block, notes } = studio()
  const known = new Set(notes.length ? Object.entries(doc.song.patterns).flatMap(([name, p]) => p.notes.map((n) => noteKey(name, n))) : [])
  const at = clamp(channel, 0, Math.max(0, doc.song.channels.length - 1))
  return {
    ...{ doc, coalesce: null, channel: at, layer: clamp(layer, 0, Math.max(0, (doc.song.recording?.length ?? 0) - 1)) },
    block: block !== null && block < (doc.song.channels[at]?.patterns.length ?? 0) ? block : null,
    notes: notes.filter((k) => known.has(k)),
  }
}
export function undo() {
  const { past, future, doc } = studio()
  const entry = past.at(-1)
  if (!entry) return
  setStudio({ ...settle(entry.doc), past: past.slice(0, -1), future: [{ label: entry.label, doc }, ...future] })
}
export function redo() {
  const { past, future, doc } = studio()
  const entry = future[0]
  if (!entry) return
  setStudio({ ...settle(entry.doc), past: [...past, { label: entry.label, doc }], future: future.slice(1) })
}
/** Go back to a point in the history list. */
export function rewindTo(index: number) {
  while (studio().past.length > index) undo()
}

const move = (list: number[], change: (index: number) => number | null) =>
  list.flatMap((i) => {
    const next = change(i)
    return next === null ? [] : [next]
  })
const remap = (monitor: Monitor, change: (index: number) => number | null): Monitor => ({
  muted: move(monitor.muted, change),
  soloed: move(monitor.soloed, change),
})
/** Reorder, insert or remove rows and keep mutes and solos on the part they belong to. */
export function editRows(
  kind: 'channel' | 'layer',
  label: string,
  recipe: (song: SongDraft) => void,
  change: (index: number) => number | null,
  selected: number,
) {
  const state = studio()
  edit(label, (doc) => {
    const before = doc.notation?.staves
    recipe(doc.song)
    if (kind !== 'channel' || !before) return
    const staves: NonNullable<typeof before> = doc.song.channels.map(() => null)
    before.forEach((choice, i) => {
      const next = change(i)
      if (next !== null && next < staves.length) staves[next] = choice
    })
    doc.notation!.staves = staves
  })
  if (studio().doc === state.doc) return
  setStudio(
    kind === 'channel'
      ? { channels: remap(state.channels, change), channel: Math.max(0, selected), block: null, notes: [], focus: 'channel' }
      : { layers: remap(state.layers, change), layer: Math.max(0, selected), clip: 0, focus: 'layer' },
  )
}

const flip = (list: number[], index: number) => (list.includes(index) ? list.filter((i) => i !== index) : [...list, index])
export const toggleMute = (kind: 'channels' | 'layers', index: number) =>
  setStudio((s) => ({ [kind]: { ...s[kind], muted: flip(s[kind].muted, index) } }) as Partial<StudioState>)
export const toggleSolo = (kind: 'channels' | 'layers', index: number, only = false) =>
  setStudio((s) => {
    if (!only) return { [kind]: { ...s[kind], soloed: flip(s[kind].soloed, index) } } as Partial<StudioState>
    const alone = isAudible(s, kind, index) && s.channels.soloed.length + s.layers.soloed.length === 1
    const none = { channels: { ...s.channels, soloed: [] }, layers: { ...s.layers, soloed: [] } }
    return alone ? none : { ...none, [kind]: { ...s[kind], soloed: [index] } }
  })

type Heard = Pick<StudioState, 'channels' | 'layers'>
const soloing = (s: Heard) => s.channels.soloed.length + s.layers.soloed.length > 0
/** What the mutes and solos let through. A solo silences every other part, recorded or not. */
export const isAudible = (s: Heard, kind: 'channels' | 'layers', index: number) =>
  soloing(s) ? s[kind].soloed.includes(index) : !s[kind].muted.includes(index)
/** Whether a part sounds: one that is let through, and that belongs to what plays or is soloed. */
export const isHeard = (s: Heard & Pick<StudioState, 'source' | 'doc'>, kind: 'channels' | 'layers', index: number) => {
  if (!isAudible(s, kind, index)) return false
  const { recording, channels } = s.doc.song
  if (soloing(s) || !recording?.length) return true
  return kind === 'layers' ? s.source !== 'notes' : s.source !== 'recording' || !!channels[index]?.alongside
}
/** What has to run for that. A part is soloed to be heard, so it runs whatever else plays. */
export function renderingOf(s: Heard & Pick<StudioState, 'source' | 'doc'>): Rendering {
  const { recording, channels } = s.doc.song
  if (!recording?.length) return 'notes'
  // The recorded layers bring the channels that play beside them, but cannot silence those.
  const beside = channels.some((c, i) => c.alongside && !isAudible(s, 'channels', i))
  const notes = s.source !== 'recording' || s.channels.soloed.length > 0 || beside
  const recorded = s.source !== 'notes' || s.layers.soloed.length > 0
  return notes ? (recorded ? 'both' : 'notes') : 'recording'
}

export const selectChannel = (channel: number) =>
  setStudio((s) => (s.channel === channel && s.focus === 'channel' ? {} : { channel, focus: 'channel', block: null, notes: [] }))
export const selectLayer = (layer: number, clip?: number) =>
  setStudio((s) => ({ layer, focus: 'layer', clip: clip ?? (s.layer === layer ? s.clip : 0) }))

// Selectors shared by the panels.
export const useSong = () => useStudio((s) => s.doc.song)
export const useTiming = () => useStudio((s) => timingOf(s.doc.song))
export const useCompiled = () => useStudio((s) => compile(s.doc.song, s.doc.conditions))
export { castDraft }

/** One undo step for a whole drag. Each update starts from the document as the drag found it. */
export function gesture(label: string) {
  const { doc: base } = studio()
  return {
    base,
    update(recipe: (doc: Draft<Doc>) => void) {
      setStudio({ doc: produce(base, recipe) })
    },
    end() {
      if (studio().doc !== base)
        setStudio((s) => ({ past: [...s.past.slice(-HISTORY + 1), { label, doc: base }], future: [], coalesce: null }))
    },
    cancel: () => setStudio({ doc: base }),
  }
}
