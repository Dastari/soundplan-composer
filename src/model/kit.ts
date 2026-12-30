// Drum kits: a sampled instrument with one sound to a key, on the General MIDI drum notes.
import type { InstrumentMap, Zone } from 'soundplan'
import { bankInstruments } from './files'
import {
  barStart, ensureBlock, joinBlocks, makeUnique, midiName, putNote, round, safeMidi, timingOf, usesOf, type Doc, type SongDraft,
} from './song'

export const DRUM_KIT = 'drumKit'
/** Names of the pads, by key. */
export type PadNames = Record<number, string>

const GENERAL_MIDI: PadNames = {
  ...{ 35: 'Big drum', 36: 'Kick', 37: 'Side stick', 38: 'Snare', 39: 'Clap', 40: 'Rimshot', 41: 'Floor tom', 42: 'Closed hat', 43: 'High floor tom' },
  ...{ 44: 'Pedal hat', 45: 'Low tom', 46: 'Open hat', 47: 'Mid tom', 48: 'High mid tom', 49: 'Crash', 50: 'High tom', 51: 'Ride', 52: 'Dark crash' },
  ...{ 53: 'Ride bell', 54: 'Tambourine', 55: 'Splash', 56: 'Cowbell', 57: 'Crash 2', 58: 'Vibraslap', 59: 'Ride 2', 60: 'High bongo', 61: 'Low bongo' },
  ...{ 62: 'Muted conga', 63: 'High conga', 64: 'Low conga', 67: 'High agogo', 68: 'Low agogo', 69: 'Cabasa', 70: 'Shaker', 75: 'Claves' },
  ...{ 76: 'High block', 77: 'Low block', 80: 'Muted triangle', 81: 'Triangle', 82: 'Light shaker', 83: 'Sleigh bells' },
}
/** Two banks of sixteen, from the bottom row up, as on a pad controller. */
export const BANKS: readonly (readonly number[])[] = [
  [36, 37, 38, 40, 42, 44, 46, 39, 41, 45, 47, 50, 49, 51, 53, 56],
  [35, 54, 70, 69, 64, 63, 61, 60, 77, 76, 75, 81, 57, 52, 55, 83],
]
/** The keys under the left hand, laid out as the pads are. */
export const PAD_CODES = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'Digit1', 'Digit2', 'Digit3', 'Digit4'] as const

const HATS = [42, 44, 46]
const OPEN_HAT = 46
/** Hats share one pair of cymbals, so each stroke silences the last. */
export const chokes = (midi: number) => HATS.includes(midi)

/** Pad names of the kit a sound is, or null for a pitched instrument. */
export function kitOf(doc: Pick<Doc, 'instruments' | 'kits'>, sample: string | undefined): PadNames | null {
  if (!sample) return null
  const own = doc.kits?.[sample]
  if (own && (doc.instruments[sample] || bankInstruments[sample])) return own
  if (sample === 'Foundry Kit' && !doc.instruments[sample]) return GENERAL_MIDI
  return sample === DRUM_KIT && !doc.instruments[sample] ? GENERAL_MIDI : null
}
export const padName = (kit: PadNames, midi: number) => kit[midi] ?? midiName(midi)

const instrumentOf = (instruments: InstrumentMap, name: string) => {
  const entry = instruments[name] ?? bankInstruments[name]
  const source = entry?.alias ? (instruments[entry.alias] ?? bankInstruments[entry.alias]) : entry
  return entry && source?.zones?.length ? { ...source, zones: source.zones } : undefined
}
export const padZones = (instruments: InstrumentMap, name: string, midi: number): Zone[] =>
  instrumentOf(instruments, name)?.zones.filter((z) => z.root === midi) ?? []

/** Where a pad can take its sound from: a piece of the bundled kit, or the middle of any other instrument. */
export type PadSound = { midi: number } | { sample: string }
export function zonesFor(sound: PadSound, onto: number, instruments: InstrumentMap): Zone[] {
  if ('midi' in sound) return padZones(bankInstruments, DRUM_KIT, sound.midi).map((z) => ({ ...z, root: onto }))
  const found = instrumentOf(instruments, sound.sample)
  if (!found) return []
  const roots = [...new Set(found.zones.map((z) => z.root))].sort((a, b) => a - b)
  const middle = roots[roots.length >> 1]!
  return found.zones.filter((z) => z.root === middle).map((z) => ({ ...z, root: onto, release: z.release ?? found.release }))
}

/** A copy of a kit inside the project, so a pad can change. Returns the name the channel should play. */
export function ownKit(doc: Doc, name: string): { name: string; add: Pick<Doc, 'instruments'> & { kits: Record<string, PadNames> } } | { name: string; add: null } {
  if (doc.kits?.[name] && doc.instruments[name]) return { name, add: null }
  const source = instrumentOf(doc.instruments, name)!
  let next = 'kit'
  for (let n = 2; doc.instruments[next] ?? bankInstruments[next]; n++) next = `kit-${n}`
  return { name: next, add: { instruments: { [next]: JSON.parse(JSON.stringify(source)) }, kits: { [next]: { ...(kitOf(doc, name) ?? {}) } } } }
}

// ---- Writing what was played ---------------------------------------------------------------------

export interface Played {
  midi: number
  velocity: number
  /** The step it was heard at, fractions included. */
  from: number
  seconds: number
  /** What the pitch wheel did, in seconds after the attack and cents. */
  bend?: readonly (readonly [seconds: number, cents: number])[]
}
export interface Span {
  from: number
  to: number
  loops: boolean
}
/** Where a played note belongs on a grid. With no grid it keeps its own time, as a delay inside its step. */
export function settleNote(from: number, grid: number, span: Span): { step: number; delay: number } | null {
  let at = grid ? Math.round(from / grid) * grid : from
  // Early for the downbeat at the end of a loop means the first note of the next pass.
  if (at >= span.to - 1e-6) {
    if (!span.loops) return null
    at = span.from + (at - span.to)
  }
  const step = grid ? Math.round(at) : Math.floor(at + 1e-6)
  const delay = grid ? 0 : round(at - step, 2)
  return delay > 0.95 ? settleNote(step + 1, 1, span) : { step, delay: Math.max(0, delay) }
}
/** Room for a drum's note: short, except an open hat, which rings until the next hat or for a beat. */
export function hitLength(song: SongDraft, channel: number, step: number, midi: number, short: number): number {
  if (midi !== OPEN_HAT) return short
  const beat = timingOf(song as Doc['song']).beatAt(step)
  const block = ensureBlock(song, channel, step)
  if (!block) return short
  const next = song.patterns[block.name]!.notes.flatMap((n) => (chokes(safeMidi(n[1]) + block.transpose) && n[0] + block.start > step ? [n[0] + block.start - step] : []))
  return Math.max(1, Math.min(beat, ...next))
}
/** Stop an open hat where another hat is struck. */
export function closeHats(song: SongDraft, channel: number, step: number, midi: number) {
  if (!chokes(midi)) return
  const block = ensureBlock(song, channel, step)
  if (!block) return
  const at = step - block.start
  for (const note of song.patterns[block.name]!.notes)
    if (safeMidi(note[1]) + block.transpose === OPEN_HAT && note[0] < at && note[0] + note[2] > at) note[2] = at - note[0]
}

/** Write one played note. A drum gets a short note. A held note that crosses a bar joins the patterns it crosses. */
export function writePlayed(song: SongDraft, channel: number, played: Played, options: { grid: number; span: Span; drum: boolean }): { step: number; midi: number } | null {
  const { midi, velocity, from, seconds } = played
  const at = settleNote(from, options.grid, options.span)
  if (!at) return null
  const { step, delay } = at
  const timing = timingOf(song as Doc['song'])
  const short = Math.max(1, Math.round(song.stepsPerBeat / 4))
  let length = short
  if (options.drum) {
    closeHats(song, channel, step, midi)
    length = hitLength(song, channel, step, midi, short)
  } else {
    const until = timing.stepAt(Math.min(timing.lengthSeconds, timing.secondsAt(from) + seconds))
    length = Math.max(1, Math.min(options.span.to - step, Math.round(until - from)))
    for (let guard = 0; guard < 999; guard++) {
      const block = ensureBlock(song, channel, step)
      if (!block || step + length <= block.start + block.steps) break
      if (!ensureBlock(song, channel, block.start + block.steps)) break
      const names = [block.name, song.channels[channel]!.patterns[block.order + 1]!].map((p) => (typeof p === 'string' ? p : p.name))
      if (!joinBlocks(song, channel, block.order)) break
      for (const name of names) if (song.patterns[name] && !usesOf(song as Doc['song'], name)) delete song.patterns[name]
    }
  }
  const start = timing.secondsAt(from)
  const curve = new Map((song.channels[channel]?.sample ? (played.bend ?? []) : []).map(([after, cents]) => [round(timing.stepAt(start + after) - from, 2), Math.round(cents)] as const))
  const fx = { ...(delay ? { delay } : {}), ...(curve.size ? { pitchCurve: [...curve] } : {}) }
  const key = putNote(song, channel, { step, midi, length, velocity: round(velocity, 2), ...(delay || curve.size ? { fx } : {}) })
  return key === undefined ? null : { step, midi }
}
/** Let the song run on for a recording that reaches its end. */
export function growTo(song: SongDraft, step: number) {
  const timing = timingOf(song as Doc['song'])
  if (step < timing.lengthSteps) return
  const bar = timing.lengthSteps - barStart(timing, song.loopBars - 1)
  song.loopBars = Math.min(999, song.loopBars + Math.ceil((step - timing.lengthSteps + 1) / bar))
}

/** Empty a channel between two steps, except for the notes in `keep`, given as "step key". Returns how many went. */
export function eraseSpan(song: SongDraft, channel: number, from: number, to: number, keep: ReadonlySet<string>): number {
  let gone = 0
  let start = 0
  for (const [order, ref] of [...song.channels[channel]!.patterns].entries()) {
    const { name, transpose = 0 } = typeof ref === 'string' ? { name: ref } : ref
    const { steps } = song.patterns[name]!
    const hit = (n: readonly [number, string, ...unknown[]]) => start + n[0] >= from && start + n[0] < to && !keep.has(`${start + n[0]} ${safeMidi(n[1]) + transpose}`)
    if (start < to && start + steps > from && song.patterns[name]!.notes.some(hit)) {
      // Another place that uses this pattern keeps its notes.
      const shared = song.channels.reduce((sum, c) => sum + c.patterns.filter((p) => (typeof p === 'string' ? p : p.name) === name).length, 0) > 1
      const target = song.patterns[shared ? makeUnique(song, channel, order)! : name]!
      const before = target.notes.length
      target.notes = target.notes.filter((n) => !hit(n as unknown as [number, string]))
      gone += before - target.notes.length
    }
    start += steps
  }
  return gone
}

// ---- The step grid -------------------------------------------------------------------------------

/** Put one hit in, at a step of the score. */
export const putHit = (song: SongDraft, channel: number, midi: number, step: number, velocity: number) =>
  writePlayed(song, channel, { midi, velocity, from: step, seconds: 0 }, { grid: 0, span: { from: 0, to: timingOf(song as Doc['song']).lengthSteps, loops: false }, drum: true })
/** Take a row out between two steps. */
export function clearRow(song: SongDraft, channel: number, midi: number, from: number, to: number) {
  let start = 0
  for (const ref of song.channels[channel]?.patterns ?? []) {
    const { name, transpose = 0 } = typeof ref === 'string' ? { name: ref } : ref
    const pattern = song.patterns[name]!
    const [low, high] = [from - start, to - start]
    if (high > 0 && low < pattern.steps) pattern.notes = pattern.notes.filter((n) => !(n[0] >= low && n[0] < high && safeMidi(n[1]) + transpose === midi))
    start += pattern.steps
  }
}
