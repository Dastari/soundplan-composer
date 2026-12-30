// Pure helpers over a Soundplan score. Nothing here touches the DOM, audio or the store.
import type { Finest, StaffChoice } from './notation'
import { isDraft, type Draft } from 'immer'
import { compileSong, noteMidi } from 'soundplan'
import type { CompiledSong, InstrumentMap, RowEffects, SongChannel, SongNote, SongSource } from 'soundplan'

export type SongDraft = Draft<SongSource>
export type ChannelDraft = Draft<SongChannel>
export type NoteDraft = Draft<SongNote>

/** Everything undo covers. */
export interface Doc {
  title: string
  song: SongSource
  /** Instruments this project adds to, or replaces in, the bundled bank. */
  instruments: InstrumentMap
  /** Pattern conditions that are on while composing. */
  conditions: string[]
  /** Pad names of the project's own drum kits, by instrument and key. */
  kits?: Record<string, Record<number, string>>
  /** How the score is written out. */
  notation?: Notation
}
export interface Notation {
  /** Sharps in the key signature, negative for flats. Worked out from the notes when it is missing. */
  signature?: number
  /** The shortest note to write. */
  finest?: Finest
  /** By channel. What is missing is chosen from the sound and its range. */
  staves?: (StaffChoice | null)[]
}

export const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
export const round = (value: number, digits = 3) => Number(value.toFixed(digits))

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export const midiName = (midi: number) => NAMES[((midi % 12) + 12) % 12]! + (Math.floor(midi / 12) - 1)
export const pitchClass = (midi: number) => NAMES[((midi % 12) + 12) % 12]!
export const isBlackKey = (midi: number) => [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12)
/** Tracker spelling: three characters, "C-4" and "F#3". */
export const trackerName = (midi: number) => {
  const name = midiName(midi)
  return name[1] === '#' ? name : name[0] + '-' + name.slice(1)
}

export const SCALES: Record<string, { label: string; steps: number[] }> = {
  major: { label: 'Major', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { label: 'Minor', steps: [0, 2, 3, 5, 7, 8, 10] },
  harmonic: { label: 'Harmonic minor', steps: [0, 2, 3, 5, 7, 8, 11] },
  dorian: { label: 'Dorian', steps: [0, 2, 3, 5, 7, 9, 10] },
  phrygian: { label: 'Phrygian', steps: [0, 1, 3, 5, 7, 8, 10] },
  lydian: { label: 'Lydian', steps: [0, 2, 4, 6, 7, 9, 11] },
  mixolydian: { label: 'Mixolydian', steps: [0, 2, 4, 5, 7, 9, 10] },
  pentatonic: { label: 'Minor pentatonic', steps: [0, 3, 5, 7, 10] },
  chromatic: { label: 'Chromatic', steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
}

// ---- Time ----------------------------------------------------------------------------------------

export type Timing = Pick<CompiledSong, 'barSteps' | 'beatAt' | 'secondsAt' | 'stepAt' | 'lengthSteps' | 'lengthSeconds'>

const timings = new Map<string, Timing>()
/** Bars, beats and seconds of a score. Independent of its notes, so it survives an invalid note. */
export function timingOf(song: SongSource): Timing {
  const { bpm, swing, stepsPerBeat, beatsPerBar, loopBars, tempo, meter } = song
  const key = JSON.stringify([bpm, stepsPerBeat, beatsPerBar, loopBars, tempo, meter])
  let timing = timings.get(key)
  if (!timing) {
    const shell = { name: '', bpm, swing, stepsPerBeat, beatsPerBar, loopBars, masterGainDb: 0, channels: [], patterns: {} }
    try {
      timing = compileSong({ ...shell, ...(tempo ? { tempo } : {}), ...(meter ? { meter } : {}) })
    } catch {
      // An impossible tempo or meter map must not take the editors down with it. Problems reports it.
      timing = compileSong({ ...shell, bpm: 120, stepsPerBeat: 4, beatsPerBar: 4, loopBars: clamp(Math.floor(loopBars) || 1, 1, 999) })
    }
    if (timings.size > 24) timings.delete(timings.keys().next().value!)
    timings.set(key, timing)
  }
  return timing
}

/** Zero-based bar that holds a step. */
export function barAt({ barSteps }: Timing, step: number) {
  let low = 0
  let high = barSteps.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (barSteps[middle]! <= step) low = middle
    else high = middle - 1
  }
  return low
}
/** Bar start, with the end of the score after the last bar. */
export const barStart = (timing: Timing, bar: number) => timing.barSteps[bar] ?? timing.lengthSteps

/** "12.3.05": bar, beat and step, all counted from one. */
export function positionLabel(timing: Timing, step: number) {
  const at = clamp(step, 0, Math.max(0, timing.lengthSteps - 1e-6))
  const bar = barAt(timing, at)
  const beat = timing.beatAt(at)
  const inside = at - barStart(timing, bar)
  return `${bar + 1}.${Math.floor(inside / beat) + 1}.${String(Math.floor(inside % beat) + 1).padStart(2, '0')}`
}
export const clockLabel = (seconds: number) => {
  const t = Math.max(0, seconds)
  return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}.${Math.floor((t * 10) % 10)}`
}

// ---- Compilation ---------------------------------------------------------------------------------

export type Compiled = { song: CompiledSong; error: null } | { song: null; error: string }
const compiled = new WeakMap<SongSource, { conditions: string; result: Compiled }>()
export function compile(song: SongSource, conditions: readonly string[] = []): Compiled {
  const key = conditions.join('\n')
  const known = compiled.get(song)
  if (known?.conditions === key) return known.result
  let result: Compiled
  try {
    result = { song: compileSong(song, { conditions }), error: null }
  } catch (error) {
    result = { song: null, error: error instanceof Error ? error.message : String(error) }
  }
  compiled.set(song, { conditions: key, result })
  return result
}

// ---- Blocks: one use of a pattern in a channel ---------------------------------------------------

export interface Block {
  channel: number
  order: number
  start: number
  steps: number
  name: string
  transpose: number
  velocity: number
  when: string | undefined
}
const EMPTY: readonly never[] = []
const blockCache = new WeakMap<object, WeakMap<object, readonly Block[]>>()
export function blocksOf(song: SongSource, channel: number): readonly Block[] {
  const refs = song.channels[channel]?.patterns
  if (!refs) return EMPTY
  // A draft keeps its identity while an edit changes it, so nothing about it can be remembered.
  if (isDraft(refs) || isDraft(song.patterns)) return layOut(song, channel)
  let byRefs = blockCache.get(song.patterns)
  if (!byRefs) blockCache.set(song.patterns, (byRefs = new WeakMap()))
  const known = byRefs.get(refs)
  if (known && (known[0]?.channel ?? channel) === channel) return known
  const blocks = layOut(song, channel)
  byRefs.set(refs, blocks)
  return blocks
}
function layOut(song: SongSource, channel: number): readonly Block[] {
  let start = 0
  return song.channels[channel]!.patterns.map((ref, order) => {
    const entry = typeof ref === 'string' ? { name: ref } : ref
    const steps = song.patterns[entry.name]?.steps ?? 0
    const block: Block = {
      ...{ channel, order, start, steps, name: entry.name },
      ...{ transpose: entry.transpose ?? 0, velocity: entry.velocity ?? 1, when: entry.when },
    }
    start += steps
    return block
  })
}
export function blockAt(song: SongSource, channel: number, step: number): Block | undefined {
  const blocks = blocksOf(song, channel)
  let low = 0
  let high = blocks.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    const block = blocks[middle]!
    if (step < block.start) high = middle - 1
    else if (step >= block.start + block.steps) low = middle + 1
    else return block
  }
  return undefined
}
export const usesOf = (song: SongSource, name: string) =>
  song.channels.reduce(
    (sum, c) => sum + c.patterns.filter((p) => (typeof p === 'string' ? p : p.name) === name).length,
    0,
  )

/** A note as it sounds in the score: absolute step and transposed pitch. */
export interface Placed {
  block: Block
  note: SongNote
  start: number
  length: number
  midi: number
  velocity: number
  fx: RowEffects | undefined
  key: string
}
export const noteKey = (pattern: string, note: SongNote) => `${pattern}\n${note[0]}\n${note[1]}`
const midis = new Map<string, number>()
export const safeMidi = (note: string) => {
  let midi = midis.get(note)
  if (midi === undefined) {
    try {
      midi = noteMidi(note)
    } catch {
      midi = NaN
    }
    midis.set(note, midi)
  }
  return midi
}
const placedCache = new WeakMap<readonly Block[], Placed[]>()
/** Every note of a channel in score order, also those past the end of the song. */
export function placedNotes(song: SongSource, channel: number): readonly Placed[] {
  const blocks = blocksOf(song, channel)
  if (blocks === EMPTY) return EMPTY
  let placed = placedCache.get(blocks)
  if (!placed) {
    placed = blocks.flatMap((block) =>
      (song.patterns[block.name]?.notes ?? []).map((note) => ({
        ...{ block, note, start: block.start + note[0], length: note[2], midi: safeMidi(note[1]) + block.transpose },
        ...{ velocity: note[3] ?? 0.8, fx: note[4], key: noteKey(block.name, note) },
      })),
    )
    placed.sort((a, b) => a.start - b.start || b.midi - a.midi)
    placedCache.set(blocks, placed)
  }
  return placed
}
/** First index whose note starts at or after a step. */
export function firstFrom(notes: readonly Placed[], step: number) {
  let low = 0
  let high = notes.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (notes[middle]!.start < step) low = middle + 1
    else high = middle
  }
  return low
}

// ---- Edits. Each takes an Immer draft of the song. -----------------------------------------------

export const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'part'

export function freshPattern(song: Pick<SongSource, 'patterns'>, base: string) {
  const stem = base.replace(/-\d+$/, '')
  for (let i = 1; ; i++) if (!song.patterns[`${stem}-${i}`]) return `${stem}-${i}`
}
/** "shortBasses" as people write it. */
export const soundName = (name: string) => {
  if (name === 'fm') return 'FM'
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase()
  return words[0]!.toUpperCase() + words.slice(1)
}
/** What the studio adds to a channel: a name and a colour. They stay out of the scores it writes. */
export interface Look {
  /** Disabled drive stages and their lanes stay in the project, outside the playable song. */
  parkedDrive?: import('./strip').ParkedDrive[]
  label?: string
  /** Place in the part colours. */
  hue?: number
}
export const lookOf = (channel: SongChannel | undefined) => (channel ?? {}) as Look
export const channelLabel = (channel: SongChannel | undefined, index: number) =>
  channel ? lookOf(channel).label || soundName(channel.sample ?? channel.patch) + ' ' + (index + 1) : ''
/** The colour of a channel. Its own, or the next one in the set. */
export const hueOf = (song: SongSource, index: number) => lookOf(song.channels[index]).hue ?? index
/** The score as Soundplan defines it. */
export const plainSong = (song: SongSource): SongSource => {
  if (!looksOf(song)) return song
  const plain = ({ label: _, hue: __, parkedDrive: ___, ...channel }: SongChannel & Look): SongChannel => channel
  return { ...song, channels: song.channels.map(plain) }
}
export function looksOf(song: SongSource): (Look | null)[] | undefined {
  const looks = song.channels.map((c) => {
    const { label, hue, parkedDrive } = lookOf(c)
    return label || hue !== undefined || parkedDrive ? { ...(label ? { label } : {}), ...(hue === undefined ? {} : { hue }), ...(parkedDrive ? { parkedDrive } : {}) } : null
  })
  return looks.some(Boolean) ? looks : undefined
}
export const withLooks = (song: SongSource, looks: readonly (Look | null)[] | undefined): SongSource =>
  looks?.some(Boolean) ? { ...song, channels: song.channels.map((c, i) => (looks[i] ? { ...c, ...looks[i] } : c)) } : song

const byStep = (a: readonly [number, string, ...unknown[]], b: readonly [number, string, ...unknown[]]) =>
  a[0] - b[0] || safeMidi(b[1]) - safeMidi(a[1])

/** The block under a step. Extends the channel with empty patterns when it ends earlier. */
export function ensureBlock(song: SongDraft, channel: number, step: number): Block | undefined {
  const target = song.channels[channel]
  if (!target) return undefined
  const find = () => {
    const blocks = layOut(song as SongSource, channel)
    const last = blocks.at(-1)
    return blocks.find((b) => step >= b.start && step < b.start + b.steps) ?? (last ? last.start + last.steps : 0)
  }
  let found = find()
  if (typeof found !== 'number') return found
  const timing = timingOf(song as SongSource)
  if (step >= timing.lengthSteps) return undefined
  const stem = slug(target.sample ?? target.patch)
  const bar = barAt(timing, step)
  const from = barStart(timing, bar)
  if (from > found) {
    // A silent stretch keeps the channel aligned to the bar. The same silence is reused.
    const steps = from - found
    const rest = `rest-${steps}`
    song.patterns[rest] ??= { steps, notes: [] }
    target.patterns.push(rest)
    found = from
  }
  const name = freshPattern(song as SongSource, stem)
  song.patterns[name] = { steps: barStart(timing, bar + 1) - found, notes: [] }
  target.patterns.push(name)
  found = find()
  return typeof found === 'number' ? undefined : found
}

const isRest = (song: Pick<SongDraft, 'patterns'>, name: string) => name.startsWith('rest-') && !song.patterns[name]?.notes.length
const rest = (song: SongDraft, steps: number) => {
  song.patterns[`rest-${steps}`] ??= { steps, notes: [] }
  return `rest-${steps}`
}
/** Join neighbouring silences, drop the ones at the end, and forget the lengths nobody uses. */
function tidyRests(song: SongDraft, channel: number) {
  const refs = song.channels[channel]!.patterns
  const nameOf = (i: number) => (typeof refs[i] === 'string' ? (refs[i] as string) : undefined)
  for (let i = refs.length - 1; i > 0; i--) {
    const [a, b] = [nameOf(i - 1), nameOf(i)]
    if (a && b && isRest(song, a) && isRest(song, b)) refs.splice(i - 1, 2, rest(song, song.patterns[a]!.steps + song.patterns[b]!.steps))
  }
  const last = nameOf(refs.length - 1)
  if (last && isRest(song, last)) refs.pop()
  for (const name of Object.keys(song.patterns)) if (isRest(song, name) && !usesOf(song as SongSource, name)) delete song.patterns[name]
}
/**
 * Put a block somewhere else. Over silence, or past the end, it lands where it is dropped and leaves silence behind.
 * Over another block it takes a place in the order. Returns where it went.
 */
export function placeBlock(song: SongDraft, from: { channel: number; order: number }, channel: number, step: number, copy: boolean): number | undefined {
  const source = song.channels[from.channel]?.patterns
  const target = song.channels[channel]?.patterns
  const picked = source?.[from.order]
  if (!source || !target || picked === undefined || step < 0 || step >= timingOf(song as SongSource).lengthSteps) return undefined
  const ref = typeof picked === 'string' ? picked : { ...picked }
  const steps = song.patterns[typeof ref === 'string' ? ref : ref.name]?.steps ?? 0
  if (!steps) return undefined
  if (!copy) source[from.order] = rest(song, steps)
  const blocks = layOut(song as SongSource, channel)
  const last = blocks.at(-1)
  const end = last ? last.start + last.steps : 0
  const quiet = (i: number) => blocks[i] !== undefined && blocks[i]!.when === undefined && isRest(song, blocks[i]!.name)
  const over = blocks.findIndex((b) => step >= b.start && step < b.start + b.steps)
  const place = () => {
    if (over < 0) {
      if (step > end) target.push(rest(song, step - end))
      target.push(ref)
      return target.length - 1
    }
    if (quiet(over)) {
      let stop = over
      while (quiet(stop + 1)) stop++
      let first = over
      while (quiet(first - 1)) first--
      const open = blocks[stop]!.start + blocks[stop]!.steps
      if (step + steps <= open || stop === blocks.length - 1) {
        const before = step - blocks[first]!.start
        const after = open - step - steps
        target.splice(first, stop - first + 1, ...(before ? [rest(song, before)] : []), ref, ...(after > 0 ? [rest(song, after)] : []))
        return first + (before ? 1 : 0)
      }
    }
    const middle = blocks[over]!.start + blocks[over]!.steps / 2
    let at = step < middle ? over : over + 1
    if (!copy && from.channel === channel) {
      target.splice(from.order, 1)
      if (from.order < at) at--
    }
    target.splice(at, 0, ref)
    return at
  }
  const at = place()
  const mark = target[at]
  tidyRests(song, channel)
  if (from.channel !== channel) tidyRests(song, from.channel)
  // Tidying can move it down the list.
  const start = layOut(song as SongSource, channel)
  const near = start.filter((b) => b.name === (typeof mark === 'string' ? mark : mark!.name))
  return near.reduce<number | undefined>((best, b) => (best === undefined || Math.abs(b.order - at) < Math.abs(best - at) ? b.order : best), undefined) ?? 0
}

/** Give one block its own copy, so an edit leaves its other uses alone. */
export function makeUnique(song: SongDraft, channel: number, order: number): string | undefined {
  const refs = song.channels[channel]?.patterns
  const ref = refs?.[order]
  if (!refs || ref === undefined) return undefined
  const from = typeof ref === 'string' ? ref : ref.name
  const pattern = song.patterns[from]
  if (!pattern) return undefined
  const name = freshPattern(song as SongSource, from.startsWith('rest-') ? slug(song.channels[channel]!.sample ?? song.channels[channel]!.patch) : from)
  song.patterns[name] = { steps: pattern.steps, notes: pattern.notes.map((n) => [...n] as NoteDraft) }
  refs[order] = typeof ref === 'string' ? name : { ...ref, name }
  return name
}

export interface NoteInput {
  step: number
  midi: number
  length: number
  velocity?: number | undefined
  fx?: RowEffects | undefined
}
/** A curve cannot run past its attack, so a shorter note loses the points it no longer reaches. */
function fitCurves(fx: RowEffects, length: number): RowEffects {
  if (!fx.pitchCurve && !fx.gainCurve) return fx
  const span = (length - (fx.delay ?? 0)) / (fx.retrigger ?? 1)
  const next = { ...fx }
  for (const key of ['pitchCurve', 'gainCurve'] as const) {
    const points = fx[key]?.filter(([offset]) => offset <= span)
    if (points?.length) next[key] = points
    else delete next[key]
  }
  return next
}
export const packNote = (step: number, name: string, length: number, velocity?: number, fx?: RowEffects): NoteDraft => {
  const fitted = fx && fitCurves(fx, length)
  const extra = fitted && Object.keys(fitted).length ? fitted : undefined
  if (extra) return [step, name, length, velocity ?? 0.8, extra] as NoteDraft
  return (velocity === undefined || velocity === 0.8 ? [step, name, length] : [step, name, length, velocity]) as NoteDraft
}
/** Write a sounding note at an absolute step. Returns its key, or undefined outside the song. */
export function putNote(song: SongDraft, channel: number, input: NoteInput): string | undefined {
  let block = ensureBlock(song, channel, input.step)
  if (!block) return undefined
  if (block.name.startsWith('rest-')) {
    makeUnique(song, channel, block.order)
    block = ensureBlock(song, channel, input.step)!
  }
  const pattern = song.patterns[block.name]!
  const step = input.step - block.start
  const midi = input.midi - block.transpose
  if (midi < 0 || midi > 127) return undefined
  const name = midiName(midi)
  const length = clamp(Math.round(input.length), 1, pattern.steps - step)
  const note = packNote(step, name, length, input.velocity === undefined ? undefined : round(clamp(input.velocity, 0, 1)), input.fx)
  pattern.notes = pattern.notes.filter((n) => n[0] !== step || safeMidi(n[1]) !== midi)
  pattern.notes.push(note)
  pattern.notes.sort(byStep)
  return noteKey(block.name, note as SongNote)
}

/** Change the notes with these keys. Return null to delete one. Returns the new keys. */
export function mapNotes(
  song: SongDraft,
  keys: ReadonlySet<string>,
  change: (note: { step: number; midi: number; length: number; velocity: number; fx: RowEffects | undefined }, steps: number) =>
    | { step: number; midi: number; length: number; velocity: number; fx: RowEffects | undefined }
    | null,
): string[] {
  const result: string[] = []
  const names = new Set([...keys].map((k) => k.split('\n')[0]!))
  for (const name of names) {
    const pattern = song.patterns[name]
    if (!pattern) continue
    const kept: NoteDraft[] = []
    const changed: NoteDraft[] = []
    for (const note of pattern.notes) {
      if (!keys.has(noteKey(name, note as SongNote))) {
        kept.push(note)
        continue
      }
      const next = change(
        { step: note[0], midi: safeMidi(note[1]), length: note[2], velocity: note[3] ?? 0.8, fx: note[4] as RowEffects | undefined },
        pattern.steps,
      )
      if (!next) continue
      const step = clamp(Math.round(next.step), 0, pattern.steps - 1)
      const length = clamp(Math.round(next.length), 1, pattern.steps - step)
      changed.push(packNote(step, midiName(clamp(next.midi, 0, 127)), length, round(clamp(next.velocity, 0, 1)), next.fx))
    }
    const taken = new Set(changed.map((n) => noteKey(name, n as SongNote)))
    pattern.notes = [...kept.filter((n) => !taken.has(noteKey(name, n as SongNote))), ...changed].sort(byStep)
    result.push(...taken)
  }
  return result
}

/** Split a block in two at an absolute step. Notes that cross the cut end there. */
export function splitBlock(song: SongDraft, channel: number, step: number) {
  const block = blockAt(song as SongSource, channel, step)
  if (!block || step <= block.start) return false
  const pattern = song.patterns[block.name]!
  const cut = step - block.start
  const left = freshPattern(song as SongSource, block.name)
  song.patterns[left] = {
    steps: cut,
    notes: pattern.notes
      .filter((n) => n[0] < cut)
      .map((n) => packNote(n[0], n[1], Math.min(n[2], cut - n[0]), n[3], n[4] as RowEffects | undefined)),
  }
  const right = freshPattern(song as SongSource, block.name)
  song.patterns[right] = {
    steps: pattern.steps - cut,
    notes: pattern.notes.filter((n) => n[0] >= cut).map((n) => packNote(n[0] - cut, n[1], n[2], n[3], n[4] as RowEffects | undefined)),
  }
  const refs = song.channels[channel]!.patterns
  const ref = refs[block.order]!
  const with_ = (name: string) => (typeof ref === 'string' ? name : { ...ref, name })
  refs.splice(block.order, 1, with_(left), with_(right))
  return true
}

/** Join a block with the one after it. Both must share their transpose, velocity and condition. */
export function joinBlocks(song: SongDraft, channel: number, order: number) {
  const refs = song.channels[channel]?.patterns
  const [a, b] = [refs?.[order], refs?.[order + 1]]
  if (!refs || a === undefined || b === undefined) return false
  const first = typeof a === 'string' ? { name: a } : a
  const second = typeof b === 'string' ? { name: b } : b
  const [left, right] = [song.patterns[first.name], song.patterns[second.name]]
  if (!left || !right || first.when !== second.when) return false
  const shift = (second.transpose ?? 0) - (first.transpose ?? 0)
  const scale = (second.velocity ?? 1) / (first.velocity || 1)
  const name = freshPattern(song as SongSource, first.name)
  song.patterns[name] = {
    steps: left.steps + right.steps,
    notes: [
      ...left.notes.map((n) => [...n] as NoteDraft),
      ...right.notes.map((n) =>
        packNote(n[0] + left.steps, midiName(safeMidi(n[1]) + shift), n[2], clamp((n[3] ?? 0.8) * scale, 0, 1), n[4] as RowEffects | undefined),
      ),
    ],
  }
  refs.splice(order, 2, typeof a === 'string' ? name : { ...a, name })
  return true
}

export function pruneUnused(song: SongDraft) {
  const used = new Set(song.channels.flatMap((c) => c.patterns.map((p) => (typeof p === 'string' ? p : p.name))))
  let removed = 0
  for (const name of Object.keys(song.patterns))
    if (!used.has(name)) {
      delete song.patterns[name]
      removed++
    }
  return removed
}

/** Change the grid. Every step position in the score scales with it. */
export function rescaleSteps(song: SongDraft, stepsPerBeat: number): boolean {
  const ratio = stepsPerBeat / song.stepsPerBeat
  const at = (step: number) => step * ratio
  const whole = (step: number) => Number.isInteger(at(step))
  const everyStep = [
    ...Object.values(song.patterns).flatMap((p) => [p.steps, ...p.notes.flatMap((n) => [n[0], n[2]])]),
    ...(song.tempo ?? []).map((t) => t[0]),
    ...(song.intensity ?? []).map((t) => t[0]),
    ...(song.pedal ?? []).map((t) => t[0]),
  ]
  if (!everyStep.every(whole)) return false
  const points = (map: Record<string, [number, number][]> | undefined) => {
    for (const list of Object.values(map ?? {})) for (const point of list) point[0] = at(point[0])
  }
  for (const pattern of Object.values(song.patterns)) {
    pattern.steps = at(pattern.steps)
    for (const note of pattern.notes) {
      note[0] = at(note[0])
      note[2] = at(note[2])
      const fx = note[4]
      if (!fx) continue
      if (fx.delay !== undefined) fx.delay = Math.min(0.99, fx.delay * ratio)
      for (const curve of [fx.pitchCurve, fx.gainCurve]) if (curve) for (const p of curve) p[0] = at(p[0])
    }
  }
  for (const list of [song.tempo, song.intensity, song.pedal]) for (const p of list ?? []) p[0] = at(p[0])
  for (const channel of song.channels) points(channel.automation as Record<string, [number, number][]> | undefined)
  points(song.master?.automation as Record<string, [number, number][]> | undefined)
  for (const layer of song.recording ?? []) {
    points(layer.automation as Record<string, [number, number][]> | undefined)
    for (const clip of layer.clips) clip.step = at(clip.step)
  }
  if (song.markers?.closingStep !== undefined) song.markers.closingStep = at(song.markers.closingStep)
  song.stepsPerBeat = stepsPerBeat
  return true
}

export const blankSong = (name = 'untitled'): SongSource => ({
  ...{ name, bpm: 100, swing: 0, stepsPerBeat: 12, beatsPerBar: 4, loopBars: 16, masterGainDb: -3, loop: true },
  channels: [
    { sample: 'grand', patch: 'pluck', vol: 0.8, pan: 0, patterns: [], sends: { reverb: 0.25, chorus: 0, delay: 0 } },
    { sample: 'cellos', patch: 'strings', vol: 0.6, pan: 0.2, patterns: [], sends: { reverb: 0.4, chorus: 0, delay: 0 } },
    { patch: 'subtractive', vol: 0.6, pan: 0, patterns: [] },
  ],
  patterns: {},
})

// ---- Keys ----------------------------------------------------------------------------------------

export interface Key {
  tonic: number
  minor: boolean
}
/** The key the score names for a bar: the last change, or before them the key of the song. */
export function keyIn(song: Pick<SongSource, 'keys' | 'markers'>, bar: number): Key | undefined {
  const change = song.keys?.findLast(([at]) => at <= bar)
  if (change) return { tonic: change[1], minor: change[2] }
  return song.markers && { tonic: song.markers.tonic, minor: song.markers.minor }
}
export const keyName = ({ tonic, minor }: Key) => `${pitchClass(tonic)} ${minor ? 'minor' : 'major'}`

/** An explicit choice of another sampled instrument replaces the whole part. Notes can
 * name their own articulations, and patterns shared by other parts must stay intact. */
export function replaceSound(song: SongDraft, index: number, sound: { sample: string; copy?: boolean } | { patch: SongChannel['patch'] }) {
  const channel = song.channels[index]
  if (!channel) return
  const previous = channel.sample
  if ('sample' in sound) {
    if (previous === sound.sample) return
    channel.sample = sound.sample
  } else {
    delete channel.sample
    if (channel.patch !== sound.patch) delete channel.instrument
    channel.patch = sound.patch
  }
  // A cloned instrument still uses alternate articulations. A new instrument takes
  // every note. Synth voices cannot compile sample envelopes or take numbers.
  const remove = 'sample' in sound ? ['sample'] as const :
    ['sample', 'take', 'pitchCurve', 'gainCurve', 'damping', 'releaseMs', 'grace', 'legatoMs', 'vibratoCents', 'vibratoDelay'] as const
  const affected = (fx: RowEffects | undefined) => fx && ('copy' in sound && sound.copy
    ? fx.sample === previous && previous !== undefined
    : remove.some((key) => fx[key] !== undefined))
  const key = (ref: SongChannel['patterns'][number]) => typeof ref === 'string' ? ref : ref.name
  const other = new Set(song.channels.flatMap((c, i) => i === index ? [] : c.patterns.map(key)))
  const copies = new Map<string, string>()
  for (const [order, ref] of channel.patterns.entries()) {
    const original = key(ref)
    const copy = copies.get(original)
    if (copy) {
      channel.patterns[order] = typeof ref === 'string' ? copy : { ...ref, name: copy }
      continue
    }
    if (!song.patterns[original]?.notes.some((n) => affected(n[4]))) continue
    const target = other.has(original) ? makeUnique(song, index, order)! : original
    if (original !== target) copies.set(original, target)
    for (const n of song.patterns[target]!.notes) {
      if (!affected(n[4])) continue
      // A new pattern's effect objects can still be shared with the original.
      const fx = { ...n[4] }
      for (const k of remove) delete fx[k]
      if (Object.keys(fx).length) n[4] = fx
      else n.splice(4)
    }
  }
}
