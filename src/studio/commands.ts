// What menus, shortcuts and panels do to the score.
import { repeatClip, splitClip, type Clip as AudioClip } from '~/model/clips'
import { toast } from 'glass-ux/toast'
import type { RowEffects, SongChannel, SongSource } from 'soundplan'
import { deleteBars, insertBars, resizeSong } from '~/model/bars'
import { kitOf } from '~/model/kit'
import {
  barAt, barStart, blockAt, blocksOf, channelLabel, clamp, ensureBlock, firstFrom, freshPattern, joinBlocks, makeUnique,
  mapNotes, midiName, replaceSound, packNote, placeBlock, placedNotes, pruneUnused, putNote, SCALES, splitBlock, timingOf, usesOf, type Placed,
} from '~/model/song'
import { castDraft, editRows, editSong, setStudio, studio, type Range } from './store'

// ---- Selection -----------------------------------------------------------------------------------

export function inRange(song: SongSource, range: Range): Placed[] {
  const found: Placed[] = []
  for (let c = range.firstChannel; c <= range.lastChannel; c++) {
    const notes = placedNotes(song, c)
    for (let i = firstFrom(notes, range.from); i < notes.length && notes[i]!.start < range.to; i++) found.push(notes[i]!)
  }
  return found
}
/** The notes a command acts on: the ones picked, or the ones in the marked range. */
export function selected(): Placed[] {
  const { doc, notes, range, channel } = studio()
  if (notes.length) {
    const keys = new Set(notes)
    const seen = new Set<string>()
    return placedNotes(doc.song, channel).filter((p) => keys.has(p.key) && !seen.has(p.key) && seen.add(p.key))
  }
  return range ? inRange(doc.song, range) : []
}
export const hasSelection = () => studio().notes.length > 0 || studio().range !== null
export function selectAll() {
  const { doc, channel } = studio()
  setStudio({ notes: [...new Set(placedNotes(doc.song, channel).map((p) => p.key))], range: null })
}
export const clearSelection = () => setStudio({ notes: [], range: null })

type Change = Parameters<typeof mapNotes>[2]
/** Change every selected note in one step, and keep what was picked picked. */
export function changeNotes(label: string, change: Change, key?: string) {
  const chosen = selected()
  if (!chosen.length) return
  const picked = studio().notes.length > 0
  let next: string[] = []
  editSong(label, (song) => void (next = mapNotes(song, new Set(chosen.map((p) => p.key)), change)), key)
  if (picked) setStudio({ notes: next })
}

export function transpose(semitones: number) {
  const { scale } = studio()
  const steps = SCALES[scale.name]?.steps
  const inKey = scale.lock && steps && Math.abs(semitones) === 1
  changeNotes(
    semitones > 0 ? 'Transpose up' : 'Transpose down',
    (n) => {
      let midi = n.midi + semitones
      if (inKey) while (!steps.includes((((midi - scale.root) % 12) + 12) % 12)) midi += Math.sign(semitones)
      return midi < 0 || midi > 127 ? n : { ...n, midi }
    },
    'transpose',
  )
}
/** Move notes in absolute time. They change pattern when they cross a block line. */
export function moveNotes(song: Parameters<typeof mapNotes>[0], notes: readonly Placed[], steps: number, semitones: number): string[] {
  const inside = notes.every((p) => p.note[0] + steps >= 0 && p.note[0] + steps + p.note[2] <= p.block.steps)
  const keys = new Set(notes.map((p) => p.key))
  if (inside) return mapNotes(song, keys, (n) => ({ ...n, step: n.step + steps, midi: clamp(n.midi + semitones, 0, 127) }))
  mapNotes(song, keys, () => null)
  return notes.flatMap(
    (p) =>
      putNote(song, p.block.channel, {
        ...{ step: Math.max(0, p.start + steps), midi: clamp(p.midi + semitones, 0, 127), length: p.length },
        ...{ velocity: p.velocity, fx: p.fx },
      }) ?? [],
  )
}
export function nudge(steps: number) {
  const chosen = selected()
  if (!chosen.length || chosen.some((p) => p.start + steps < 0)) return
  const picked = studio().notes.length > 0
  let next: string[] = []
  editSong('Move notes', (song) => void (next = moveNotes(song, chosen, steps, 0)), 'nudge')
  setStudio((s) => ({
    ...(picked ? { notes: next } : {}),
    ...(s.range ? { range: { ...s.range, from: s.range.from + steps, to: s.range.to + steps } } : {}),
  }))
}
export function deleteNotes() {
  changeNotes('Delete notes', () => null)
  setStudio({ notes: [] })
}
export const quantise = (grid: number, strength = 1) =>
  changeNotes('Quantise', (n) => ({ ...n, step: n.step + Math.round((Math.round(n.step / grid) * grid - n.step) * strength) }))
export const scaleVelocity = (factor: number) =>
  changeNotes('Scale velocity', (n) => ({ ...n, velocity: clamp(n.velocity * factor, 0.01, 1) }), 'velocity')
export const varyVelocity = (amount: number) =>
  changeNotes('Vary velocity', (n) => ({ ...n, velocity: clamp(n.velocity + (Math.random() * 2 - 1) * amount, 0.02, 1) }))
/** A straight line from the first velocity to the last. */
export function rampVelocity() {
  const chosen = selected()
  if (chosen.length < 2) return
  const byKey = new Map<string, number>()
  const [first, last] = [chosen[0]!, chosen.at(-1)!]
  const span = Math.max(1, last.start - first.start)
  for (const p of chosen) byKey.set(p.key, first.velocity + ((last.velocity - first.velocity) * (p.start - first.start)) / span)
  editSong('Ramp velocity', (song) => {
    for (const p of chosen) mapNotes(song, new Set([p.key]), (n) => ({ ...n, velocity: byKey.get(p.key)! }))
  })
}
/** Hold each note until the next one starts. */
export function joinNotes() {
  const chosen = selected()
  const starts = [...new Set(chosen.map((p) => p.start))].sort((a, b) => a - b)
  const next = new Map(starts.map((s, i) => [s, starts[i + 1]]))
  const lengths = new Map(chosen.map((p) => [p.key, (next.get(p.start) ?? p.start + p.length) - p.start]))
  editSong('Join notes', (song) => {
    for (const [key, length] of lengths) mapNotes(song, new Set([key]), (n) => ({ ...n, length }))
  })
}
/** Play the selection backwards inside its own span. */
export function reverseNotes() {
  const chosen = selected()
  if (chosen.length < 2) return
  const from = Math.min(...chosen.map((p) => p.start))
  const to = Math.max(...chosen.map((p) => p.start + p.length))
  replaceNotes('Reverse', chosen, (p) => ({ ...p, start: from + to - p.start - p.length }))
}
/** Stretch the selection in time from its first note. */
export function stretchNotes(factor: number) {
  const chosen = selected()
  if (!chosen.length) return
  const from = Math.min(...chosen.map((p) => p.start))
  replaceNotes(factor > 1 ? 'Double time' : 'Half time', chosen, (p) => ({
    ...p,
    start: from + Math.round((p.start - from) * factor),
    length: Math.max(1, Math.round(p.length * factor)),
  }))
}
/** Turn the chord upside down around the middle of the selection. */
export function invertNotes() {
  const chosen = selected()
  if (!chosen.length) return
  const pitches = chosen.map((p) => p.midi)
  const sum = Math.min(...pitches) + Math.max(...pitches)
  replaceNotes('Invert', chosen, (p) => ({ ...p, midi: sum - p.midi }))
}
function replaceNotes(label: string, notes: readonly Placed[], change: (p: Placed) => Placed) {
  let keys: string[] = []
  editSong(label, (song) => {
    mapNotes(song, new Set(notes.map((p) => p.key)), () => null)
    keys = notes.map(change).flatMap((p) => putNote(song, p.block.channel, { step: p.start, midi: p.midi, length: p.length, velocity: p.velocity, fx: p.fx }) ?? [])
  })
  if (studio().notes.length) setStudio({ notes: keys })
}
export const setFx = (key: keyof RowEffects, value: unknown) =>
  changeNotes(
    'Change effect',
    (n) => {
      const { [key]: _, ...rest } = n.fx ?? {}
      return { ...n, fx: (value === undefined ? rest : { ...rest, [key]: value }) as RowEffects }
    },
    'fx-' + key,
  )

// ---- Clipboard -----------------------------------------------------------------------------------

interface Clip {
  steps: number
  channels: { step: number; midi: number; length: number; velocity: number; fx: RowEffects | undefined }[][]
}
let clipboard: Clip | null = null
export const canPaste = () => clipboard !== null
export function copy() {
  const chosen = selected()
  const { range, channel, rowSteps } = studio()
  if (!chosen.length && !range) return
  const first = range?.firstChannel ?? channel
  const last = range?.lastChannel ?? channel
  const from = range?.from ?? Math.min(...chosen.map((p) => p.start))
  const end = range?.to ?? Math.ceil((Math.max(...chosen.map((p) => p.start + p.length)) - from) / rowSteps) * rowSteps + from
  clipboard = {
    steps: end - from,
    channels: Array.from({ length: last - first + 1 }, (_, i) =>
      chosen
        .filter((p) => p.block.channel === first + i)
        .map((p) => ({ step: p.start - from, midi: p.midi, length: p.length, velocity: p.velocity, fx: p.fx })),
    ),
  }
}
export function cut() {
  copy()
  deleteNotes()
}
export function paste(at = studio().cursor.step) {
  if (!clipboard) return
  const { channel } = studio()
  const { steps, channels } = clipboard
  let keys: string[] = []
  editSong('Paste', (song) => {
    channels.forEach((notes, i) => {
      for (const n of notes) {
        const key = putNote(song, channel + i, { ...n, step: at + n.step })
        if (key && i === 0) keys.push(key)
      }
    })
  })
  setStudio((s) => ({ notes: s.range ? [] : keys, range: s.range && { ...s.range, from: at, to: at + steps }, cursor: { ...s.cursor, step: at + steps } }))
}
export function duplicate() {
  const chosen = selected()
  if (!chosen.length) return
  copy()
  paste((studio().range?.from ?? Math.min(...chosen.map((p) => p.start))) + clipboard!.steps)
}

// ---- Channels ------------------------------------------------------------------------------------

const PATCH_FOR: Record<string, SongChannel['patch']> = { drumKit: 'pluck', grand: 'pluck', upright: 'pluck', harp: 'pluck', fingerNylon: 'pluck', flute: 'flute' }
export function addChannel(sound: { sample?: string; patch?: SongChannel['patch'] }, at = studio().doc.song.channels.length) {
  const patch = sound.patch ?? PATCH_FOR[sound.sample ?? ''] ?? 'strings'
  editRows(
    'channel',
    'Add channel',
    (song) =>
      void song.channels.splice(at, 0, {
        ...(sound.sample ? { sample: sound.sample } : {}),
        ...{ patch, vol: 0.7, pan: 0, patterns: [] },
        ...(sound.sample && kitOf(studio().doc, sound.sample) ? { articulation: 'oneShot' as const } : {}),
      }),
    (i) => (i >= at ? i + 1 : i),
    at,
  )
}
export function duplicateChannel(index = studio().channel) {
  editRows(
    'channel',
    'Duplicate channel',
    (song) => {
      const from = song.channels[index]
      if (from) song.channels.splice(index + 1, 0, structuredClone(JSON.parse(JSON.stringify(from)) as typeof from))
      fixDucks(song, (i) => (i > index ? i + 1 : i))
    },
    (i) => (i > index ? i + 1 : i),
    index + 1,
  )
}
export function removeChannel(index = studio().channel) {
  const change = (i: number) => (i === index ? null : i > index ? i - 1 : i)
  editRows(
    'channel',
    'Delete channel',
    (song) => {
      song.channels.splice(index, 1)
      fixDucks(song, change)
      pruneUnused(song)
    },
    change,
    Math.max(0, index - 1),
  )
}
export function moveChannel(from: number, to: number) {
  to = clamp(to, 0, studio().doc.song.channels.length - 1)
  if (from === to) return
  const change = (i: number) => (i === from ? to : from < i && i <= to ? i - 1 : to <= i && i < from ? i + 1 : i)
  editRows(
    'channel',
    'Move channel',
    (song) => {
      const [channel] = song.channels.splice(from, 1)
      song.channels.splice(to, 0, channel!)
      fixDucks(song, change)
    },
    change,
    to,
  )
}
/** A bus names the channel that ducks it by its place in the list. */
function fixDucks(song: Parameters<Parameters<typeof editSong>[1]>[0], change: (index: number) => number | null) {
  for (const bus of Object.values(song.buses ?? {})) {
    if (bus.duckBy === undefined) continue
    const next = change(bus.duckBy)
    if (next === null) delete bus.duckBy
    else bus.duckBy = next
  }
}
export const changeSample = (name: string, index = studio().channel) =>
  editSong('Change instrument', (song) => replaceSound(song, index, { sample: name }))
export const changeSynth = (patch: SongChannel['patch'], index = studio().channel) =>
  editSong('Change synth', (song) => replaceSound(song, index, { patch }))

export const editChannel = (label: string, change: (channel: import('~/model/song').ChannelDraft) => void, key?: string, index = studio().channel) =>
  editSong(
    label,
    (song) => {
      const channel = song.channels[index]
      if (channel) change(channel)
    },
    key && `${key}-${index}`,
  )

// ---- Blocks --------------------------------------------------------------------------------------

const target = () => {
  const { doc, channel, block, cursor } = studio()
  return block !== null ? blocksOf(doc.song, channel)[block] : blockAt(doc.song, channel, cursor.step)
}
export const currentBlock = target
export function addBlock(channel = studio().channel) {
  const { doc } = studio()
  const timing = timingOf(doc.song)
  const last = blocksOf(doc.song, channel).at(-1)
  const at = last ? last.start + last.steps : 0
  if (at >= timing.lengthSteps) return void toast.info('The channel already reaches the end of the song.')
  let order = 0
  editSong('Add pattern', (song) => void (order = ensureBlock(song, channel, at)?.order ?? 0))
  setStudio({ channel, block: order, focus: 'channel' })
}
export function duplicateBlock(linked = true) {
  const block = target()
  if (!block) return
  editSong(linked ? 'Repeat pattern' : 'Duplicate pattern', (song) => {
    const refs = song.channels[block.channel]!.patterns
    refs.splice(block.order + 1, 0, structuredClone(JSON.parse(JSON.stringify(refs[block.order])) as (typeof refs)[number]))
    if (!linked) makeUnique(song, block.channel, block.order + 1)
  })
  setStudio({ block: block.order + 1 })
}
export function fillChannel() {
  const block = target()
  if (!block || !block.steps) return
  const { lengthSteps } = timingOf(studio().doc.song)
  editSong('Repeat to the end', (song) => {
    const refs = song.channels[block.channel]!.patterns
    const ref = JSON.stringify(refs[block.order])
    refs.length = block.order + 1
    for (let at = block.start + block.steps; at < lengthSteps; at += block.steps) refs.push(JSON.parse(ref) as (typeof refs)[number])
  })
}
export function removeBlock(leaveGap = false) {
  const block = target()
  if (!block) return
  editSong('Delete pattern', (song) => {
    const refs = song.channels[block.channel]!.patterns
    if (leaveGap) {
      song.patterns[`rest-${block.steps}`] ??= { steps: block.steps, notes: [] }
      refs[block.order] = `rest-${block.steps}`
    } else refs.splice(block.order, 1)
    pruneUnused(song)
  })
  setStudio({ block: null, notes: [] })
}
/** Drop a block at a step, in its own channel or another. */
export function dropBlock(from: { channel: number; order: number }, channel: number, step: number, copy: boolean) {
  let order: number | undefined
  editSong(copy ? 'Copy pattern' : 'Move pattern', (song) => void (order = placeBlock(song, from, channel, step, copy)))
  if (order !== undefined) setStudio({ channel, block: order, focus: 'channel', notes: [] })
}
export function uniqueBlock() {
  const block = target()
  if (block) editSong('Make pattern unique', (song) => void makeUnique(song, block.channel, block.order))
}
export function splitAt(step = studio().cursor.step) {
  const { channel } = studio()
  editSong('Split pattern', (song) => void splitBlock(song, channel, step))
}
export function joinBlock() {
  const block = target()
  if (!block) return
  let done = false
  editSong('Join patterns', (song) => void (done = joinBlocks(song, block.channel, block.order)))
  if (!done) toast.info('Only two patterns in a row with the same condition can join.')
}
export function renamePattern(from: string, to: string) {
  to = to.trim()
  if (!to || to === from) return true
  if (studio().doc.song.patterns[to]) {
    toast.warning(`There is already a pattern named ${to}.`)
    return false
  }
  editSong('Rename pattern', (song) => {
    song.patterns = Object.fromEntries(Object.entries(song.patterns).map(([k, v]) => [k === from ? to : k, v]))
    for (const channel of song.channels)
      channel.patterns = channel.patterns.map((p) => (typeof p === 'string' ? (p === from ? to : p) : p.name === from ? { ...p, name: to } : p))
  })
  setStudio({ notes: [] })
  return true
}
/** Pattern length. Notes that no longer fit are cut or dropped. */
export function resizePattern(name: string, steps: number) {
  editSong(
    'Change pattern length',
    (song) => {
      const pattern = song.patterns[name]
      if (!pattern || steps < 1) return
      pattern.steps = steps
      pattern.notes = pattern.notes
        .filter((n) => n[0] < steps)
        .map((n) => (n[0] + n[2] <= steps ? n : packNote(n[0], n[1], steps - n[0], n[3], n[4] as RowEffects | undefined)))
    },
    'resize-' + name,
  )
}
export function editBlock(label: string, change: { transpose?: number; velocity?: number; when?: string | undefined }) {
  const block = target()
  if (!block) return
  editSong(
    label,
    (song) => {
      const refs = song.channels[block.channel]!.patterns
      const ref = refs[block.order]!
      const next = { ...(typeof ref === 'string' ? { name: ref } : ref), ...change }
      if (!next.transpose) delete next.transpose
      if (next.velocity === undefined || next.velocity === 1) delete next.velocity
      if (!next.when) delete next.when
      refs[block.order] = Object.keys(next).length === 1 ? next.name : (next as (typeof refs)[number])
    },
    `block-${block.channel}-${block.order}-${label}`,
  )
}
export const patternUses = (name: string) => usesOf(studio().doc.song, name)
export function pasteAsPattern(name: string) {
  const { channel } = studio()
  editSong('Use pattern', (song) => void song.channels[channel]?.patterns.push(name))
}

// ---- Bars ----------------------------------------------------------------------------------------

const barRange = () => {
  const { doc, loop, cursor } = studio()
  const timing = timingOf(doc.song)
  if (loop) return [barAt(timing, loop.from), barAt(timing, loop.to - 1) + 1] as const
  const bar = barAt(timing, cursor.step)
  return [bar, bar + 1] as const
}
export function insertBarsHere() {
  const [from, to] = barRange()
  editSong(to - from === 1 ? 'Insert bar' : 'Insert bars', (song) => insertBars(song, from, to - from))
}
export function deleteBarsHere() {
  const [from, to] = barRange()
  let done = false
  editSong(to - from === 1 ? 'Delete bar' : 'Delete bars', (song) => void (done = deleteBars(song, from, to)))
  if (done) setStudio({ loop: null, loopOn: false, notes: [], range: null, block: null })
  else toast.info('A song needs at least one bar.')
}
export const setBars = (bars: number) =>
  editSong(
    'Change song length',
    (song) => resizeSong(song, Math.max(1, Math.round(bars))),
    'bars',
  )
export const loopBlock = () => {
  const block = target()
  if (block) setStudio({ loop: { from: block.start, to: block.start + block.steps }, loopOn: true })
}
export function loopSelection() {
  const chosen = selected()
  const { range, doc } = studio()
  if (range) return setStudio({ loop: { from: range.from, to: range.to }, loopOn: true })
  if (!chosen.length) return loopBlock()
  const timing = timingOf(doc.song)
  const from = barStart(timing, barAt(timing, Math.min(...chosen.map((p) => p.start))))
  const to = barStart(timing, barAt(timing, Math.max(...chosen.map((p) => p.start + p.length)) - 1) + 1)
  setStudio({ loop: { from, to }, loopOn: true })
}

// ---- Tidying up ------------------------------------------------------------------------------------

export const cleanUp = () => {
  let removed = 0
  editSong('Remove unused patterns', (song) => void (removed = pruneUnused(song)))
  toast.success(removed ? `${removed} unused ${removed === 1 ? 'pattern' : 'patterns'} removed.` : 'Every pattern is in use.')
}
export { castDraft, channelLabel, freshPattern, midiName }

// ---- Sections ------------------------------------------------------------------------------------

export function addSection(entry: number, exit: number) {
  const names = new Set(studio().doc.song.sections?.map((s) => s.name))
  let n = 1
  while (names.has(`section-${n}`)) n++
  editSong('Add section', (song) => {
    song.sections = [...(song.sections ?? []), { name: `section-${n}`, entry, exit, repeat: true }].sort((a, b) => a.entry - b.entry)
  })
  return `section-${n}`
}
export const editSection = (label: string, name: string, change: (section: NonNullable<import('~/model/song').SongDraft['sections']>[number]) => void) =>
  editSong(
    label,
    (song) => {
      const section = song.sections?.find((s) => s.name === name)
      if (section) change(section)
    },
    `section-${name}-${label}`,
  )
export function renameSection(from: string, to: string) {
  to = to.trim()
  if (!to || from === to) return
  if (studio().doc.song.sections?.some((s) => s.name === to)) return void toast.warning(`There is already a section named ${to}.`)
  editSection('Rename section', from, (s) => void (s.name = to))
}
export const removeSection = (name: string) =>
  editSong('Delete section', (song) => {
    song.sections = song.sections?.filter((s) => s.name !== name) ?? []
    if (!song.sections.length) delete song.sections
  })

// ---- Recorded layers -----------------------------------------------------------------------------

/** Put an audio file on the score, in a layer of its own or at the end of one. */
export function addClip(file: string, seconds: number, options: { layer?: number; step?: number } = {}) {
  const { doc, cursor } = studio()
  const timing = timingOf(doc.song)
  const step = options.step ?? barStart(timing, barAt(timing, cursor.step))
  const frames = Math.round(Math.max(0.01, Math.min(seconds, timing.lengthSeconds - timing.secondsAt(step))) * 48000)
  const at = options.layer ?? doc.song.recording?.length ?? 0
  editSong('Add recording', (song) => {
    const layers = (song.recording ??= [])
    if (!layers[at]) {
      const names = new Set(layers.map((l) => l.name))
      const base = file.replace(/(-[0-9a-f]{6})?\.[^.]+$/, '')
      let name = base
      for (let n = 2; names.has(name); n++) name = `${base}-${n}`
      layers.push({ name, floor: 1, quantize: 'bar', fadeBeats: 2, clips: [] })
    }
    layers[at]!.clips = [...layers[at]!.clips, { step, file, frames }].sort((a, b) => a.step - b.step)
  })
  setStudio({ focus: 'layer', layer: Math.min(at, studio().doc.song.recording!.length - 1), source: studio().source === 'notes' && doc.song.channels.some((c) => c.patterns.length) ? 'both' : 'recording' })
}
export function removeLayer(index: number) {
  editRows(
    'layer',
    'Delete layer',
    (song) => {
      const [gone] = song.recording?.splice(index, 1) ?? []
      if (!song.recording?.length) delete song.recording
      for (const section of song.sections ?? []) if (gone && section.transition?.release) delete section.transition.release[gone.name]
    },
    (i) => (i === index ? null : i > index ? i - 1 : i),
    Math.max(0, index - 1),
  )
  if (!studio().doc.song.recording?.length) setStudio({ focus: 'channel', source: 'notes' })
}
/** Clips keep the order of the score. The selection follows the clip. */
export function editClip(label: string, recipe: (clip: import('immer').Draft<AudioClip>) => void, key?: string) {
  const { layer, clip } = studio()
  editSong(
    label,
    (song) => {
      const target = song.recording?.[layer]?.clips[clip]
      if (target) recipe(target)
    },
    key && `clip-${layer}-${clip}-${key}`,
  )
}
export function cutClip(layer: number, clip: number, step: number) {
  let done = false
  editSong('Split clip', (song) => void (done = splitClip(song.recording![layer]!, clip, timingOf(studio().doc.song), step)))
  if (done) setStudio({ focus: 'layer', layer, clip: clip + 1 })
  else toast.info('The cut has to fall inside the clip.')
}
export function copyClip(layer: number, clip: number) {
  let at: number | undefined
  editSong('Repeat clip', (song) => void (at = repeatClip(song.recording![layer]!, clip, timingOf(studio().doc.song))))
  if (at === undefined) toast.info('There is no room after this clip.')
  else setStudio({ focus: 'layer', layer, clip: at })
}
export function removeClip(layer: number, clip: number) {
  editSong('Delete clip', (song) => void song.recording?.[layer]?.clips.splice(clip, 1))
  setStudio({ clip: Math.max(0, clip - 1) })
}
