// A score as people read it: bars, voices, note values and spelling, worked out from what the song plays.
// Nothing here draws. The score panel, printing, MusicXML and text tabs all read this.
import type { RowEffects, SongSource } from 'soundplan'
import { fingering, tuningOf, type Fret, type Tuning } from './frets'
import { kitOf } from './kit'
import { barStart, keyIn, placedNotes, timingOf, type Doc, type Placed } from './song'

/** Ticks to a quarter note. Divides into 64ths and into triplet 32nds. */
export const Q = 48

export type StaffKind = 'treble' | 'bass' | 'alto' | 'tenor' | 'grand' | 'guitar' | 'bassGuitar' | 'drums'
export type TabMode = 'off' | 'with' | 'only'
/** How one channel is written. What is left out is chosen from its sound and range. */
export interface StaffChoice {
  /** Optional zero-based General MIDI program for this melodic part. */
  midiProgram?: number
  staff?: StaffKind
  tab?: TabMode
  tuning?: string
  capo?: number
}
export type Clef = 'treble' | 'bass' | 'alto' | 'tenor' | 'percussion'

export interface Metre {
  beats: number
  unit: number
}
export interface Head {
  /** The note this head shows a part of. */
  key: string
  /** Original attack step, before the notation grid can group nearby strokes. */
  start: number
  midi: number
  letter: string
  alter: number
  octave: number
  /** The accidental to print, or null where the key or the bar already says so. */
  sign: string | null
  /** Held from the event before, or on into the next. */
  from: boolean
  to: boolean
  velocity: number
  fx: RowEffects | undefined
  fret: Fret | undefined
  /** General MIDI key, including for a single drum triggered at another pitch. */
  pad?: number
  /** Notehead of a drum. */
  shape?: 'x' | 'circle' | 'diamond' | 'triangle' | undefined
}
export type Value = 'w' | 'h' | 'q' | '8' | '16' | '32' | '64'
export interface NoteEvent {
  /** Ticks from the start of the bar. */
  at: number
  ticks: number
  value: Value
  dots: 0 | 1
  /** Empty for a rest. */
  heads: Head[]
  /** Little notes just before this one. */
  grace: Head[]
  /** Index into the voice's tuplets. */
  tuplet?: number
  /** A rest that fills the bar. */
  whole?: boolean
}
export interface VoiceBar {
  events: NoteEvent[]
  /** Each tuplet is three written in the time of two. */
  tuplets: { at: number; ticks: number }[]
}
export interface StaveBar {
  voices: VoiceBar[]
}
export interface Stave {
  clef: Clef
  /** Sounds an octave below where it is written. */
  octave: 0 | 1
}
export interface PartScore {
  channel: number
  kind: StaffKind
  staves: Stave[]
  /** Bars, then staves. */
  bars: StaveBar[][]
  tab: TabMode
  tuning: Tuning | undefined
  capo: number
  /** Notes that no string can play. */
  outside: number
}
export interface BarInfo {
  start: number
  end: number
  metre: Metre
  /** Set where the metre differs from the bar before. */
  newMetre: boolean
  section?: string
  /** Quarter notes a minute, where the tempo changes. */
  bpm?: number
}

// ---- Bars ----------------------------------------------------------------------------------------

export const barTicks = ({ beats, unit }: Metre) => (beats * 4 * Q) / unit
/** 6/8, 9/8 and 12/8 are felt in threes. */
export const isCompound = ({ beats, unit }: Metre) => unit >= 8 && beats % 3 === 0
const pulseOf = (metre: Metre) => (isCompound(metre) ? (12 * Q) / metre.unit : metre.unit > 4 && barTicks(metre) % Q ? (4 * Q) / metre.unit : Q)

const barCache = new WeakMap<SongSource, BarInfo[]>()
export function barsOf(song: SongSource): BarInfo[] {
  const known = barCache.get(song)
  if (known) return known
  const timing = timingOf(song)
  const bars: BarInfo[] = []
  let metre: Metre = { beats: song.beatsPerBar, unit: 4 }
  const tempo = song.tempo ?? [[0, song.bpm] as const]
  let lastBpm = 0
  for (let bar = 0; bar < song.loopBars; bar++) {
    const change = song.meter?.findLast(([at]) => at === bar)
    const next = change ? { beats: change[1], unit: change[2] } : metre
    const [start, end] = [barStart(timing, bar), barStart(timing, bar + 1)]
    const info: BarInfo = { start, end, metre: next, newMetre: bar === 0 || next.beats !== metre.beats || next.unit !== metre.unit }
    // A tempo that bends for a moment is expression. One that holds for a bar is a new tempo.
    const settled = [...tempo].findLast(([step]) => step <= start)?.[1] ?? song.bpm
    const steady = !tempo.some(([step]) => step > start && step < end)
    if (bar === 0 || (steady && Math.abs(settled - lastBpm) >= Math.max(4, lastBpm * 0.06))) {
      info.bpm = Math.round(settled)
      lastBpm = settled
    }
    const section = song.sections?.find((s) => s.entry === bar)
    if (section) info.section = section.name
    bars.push(info)
    metre = next
  }
  barCache.set(song, bars)
  return bars
}

// ---- Key and spelling ----------------------------------------------------------------------------

const PROFILES = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
}
/** Sharps in the signature of a major key on this pitch class, negative for flats. */
const SHARPS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5]
export const signatureOf = (tonic: number, minor: boolean) => {
  const sharps = SHARPS[(((minor ? tonic + 3 : tonic) % 12) + 12) % 12]!
  // D sharp minor has six sharps and E flat minor six flats. Flats read more easily.
  return minor && sharps === 6 ? -6 : sharps
}
const keyCache = new WeakMap<SongSource, number>()
/** The key a song opens in, as a signature. */
export function guessSignature(song: SongSource): number {
  const known = keyCache.get(song)
  if (known !== undefined) return known
  let best = 0
  const named = keyIn(song, 0)
  if (named) best = signatureOf(named.tonic, named.minor)
  else {
    // What comes after a change of key says nothing about the start.
    const until = song.keys?.length ? barStart(timingOf(song), song.keys[0]![0]) : Infinity
    const weight = Array<number>(12).fill(0)
    song.channels.forEach((channel, c) => {
      if (/kit|kick|snare|hat|crash|drum|tom|floor/i.test(channel.sample ?? '')) return
      for (const note of placedNotes(song, c)) if (note.midi >= 0 && note.start < until) weight[note.midi % 12]! += Math.min(note.length / song.stepsPerBeat, 4)
    })
    const mean = weight.reduce((a, b) => a + b, 0) / 12
    let top = -Infinity
    for (const [mode, profile] of Object.entries(PROFILES))
      for (let tonic = 0; tonic < 12; tonic++) {
        const middle = profile.reduce((a, b) => a + b, 0) / 12
        let [both, a, b] = [0, 0, 0]
        for (let i = 0; i < 12; i++) {
          const [x, y] = [weight[(i + tonic) % 12]! - mean, profile[i]! - middle]
          both += x * y
          a += x * x
          b += y * y
        }
        const fit = a ? both / Math.sqrt(a * b) : -1
        if (fit > top) [top, best] = [fit, signatureOf(tonic, mode === 'minor')]
      }
  }
  keyCache.set(song, best)
  return best
}

/** A signature for the whole piece, or one for every bar where the key changes. */
export type Signatures = number | readonly number[]
export const signatureAt = (signatures: Signatures, bar: number) => (typeof signatures === 'number' ? signatures : (signatures[bar] ?? signatures.at(-1) ?? 0))
const lineCache = new WeakMap<SongSource, Map<number, Signatures>>()
/** The signature of every bar, from the one the piece opens with. The same answer for the same song, so it can be compared. */
export function signaturesOf(song: SongSource, opening = guessSignature(song)): Signatures {
  if (!song.keys?.some(([bar]) => bar > 0)) return opening
  const known = lineCache.get(song) ?? new Map<number, Signatures>()
  lineCache.set(song, known)
  const list = known.get(opening) ?? Array.from({ length: song.loopBars }, (_, bar) => {
    const change = song.keys!.findLast(([at]) => at > 0 && at <= bar)
    return change ? signatureOf(change[1], change[2]) : opening
  })
  known.set(opening, list)
  return list
}

const LETTERS = ['F', 'C', 'G', 'D', 'A', 'E', 'B']
const NATURAL: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
/** Name a pitch so that it sits as close to the key as it can: G sharp in A minor, but A flat in E flat. */
export function spell(midi: number, signature: number): { letter: string; alter: number; octave: number } {
  // Places on the line of fifths, with C at 0. A key covers seven of them, and borrows two below and three above.
  const low = signature - 3
  const place = low + (((midi * 7 - low) % 12) + 12) % 12
  const letter = LETTERS[(((place + 1) % 7) + 7) % 7]!
  const alter = Math.floor((place + 1) / 7)
  return { letter, alter, octave: Math.floor((midi - alter - NATURAL[letter]!) / 12) - 1 }
}
/** What a signature does to a letter. */
export const alterIn = (signature: number, letter: string) => {
  const place = LETTERS.indexOf(letter)
  return signature > 0 ? Number(place < signature) : -Number(6 - place < -signature)
}
const SIGNS: Record<number, string> = { [-2]: 'bb', [-1]: 'b', 0: 'n', 1: '#', 2: '##' }

// ---- Quantising ----------------------------------------------------------------------------------

interface Segment {
  at: number
  length: number
  grid: number
  tuplet: boolean
}
const near = (value: number, grid: number) => Math.abs(value - Math.round(value / grid) * grid)
/** The simplest division of a beat that the attacks fit. Exact scores fit one exactly. A performance fits the nearest. */
function gridFor(attacks: readonly number[], options: readonly (readonly [grid: number, cost: number])[]): { grid: number; miss: number } {
  if (!attacks.length) return { grid: options[0]![0], miss: 0 }
  for (const [grid] of options) if (attacks.every((t) => near(t, grid) < 0.51)) return { grid, miss: 0 }
  let best = { grid: options[0]![0], miss: Infinity }
  for (const [grid, cost] of options) {
    if (grid < 6) continue
    const miss = attacks.reduce((sum, t) => sum + near(t, grid), 0) / attacks.length + cost
    if (miss < best.miss) best = { grid, miss }
  }
  return best
}
const SIMPLE = [[48, 0], [24, 0.6], [12, 1.4], [16, 2.4], [8, 4], [6, 5], [3, 99]] as const
const COMPOUND = [[72, 0], [24, 0.4], [12, 1.4], [6, 5], [3, 99]] as const
const EIGHTHS = [[24, 0], [12, 1], [8, 3], [6, 4], [3, 99]] as const

/** The shortest note to write, as in 16 for a sixteenth. A performance reads best without the fine detail of its timing. */
export type Finest = 8 | 16 | 32
const coarse = (options: readonly (readonly [grid: number, cost: number])[], finest: Finest | undefined) =>
  finest ? options.filter(([grid]) => grid >= (finest === 32 ? 6 : finest === 16 ? 12 : 16)) : options
/** Whether the timing was played by hand, not set on a grid. */
const isPlayed = (attacks: readonly number[]) => attacks.length >= 8 && attacks.filter((t) => Math.min(near(t, 6), near(t, 8)) > 0.51).length > attacks.length * 0.3

function segmentsOf(metre: Metre, attacks: readonly number[], finest?: Finest): Segment[] {
  const total = barTicks(metre)
  const pulse = pulseOf(metre)
  const compound = isCompound(metre)
  const options = coarse(compound ? COMPOUND : pulse === Q ? SIMPLE : EIGHTHS, finest)
  const inside = (from: number, to: number) => attacks.filter((t) => t >= from - 0.5 && t < to - 0.5).map((t) => t - from)
  const list: Segment[] = []
  for (let at = 0; at < total; at += pulse) {
    // Three quarters in the time of two.
    if (!compound && pulse === Q && at % (2 * Q) === 0 && at + 2 * Q <= total) {
      const pair = inside(at, at + 2 * Q)
      const broad = pair.some((t) => near(t, 96) > 20) && pair.every((t) => near(t, 32) < 3)
      const apart = [0, Q].reduce((sum, from) => sum + gridFor(inside(at + from, at + from + Q), options).miss, 0)
      if (broad && (pair.every((t) => near(t, 32) < 0.51) || apart > 4)) {
        list.push({ at, length: 2 * Q, grid: 32, tuplet: true })
        at += pulse
        continue
      }
    }
    const { grid } = gridFor(inside(at, at + pulse), options)
    list.push({ at, length: Math.min(pulse, total - at), grid, tuplet: grid === 16 || grid === 8 })
  }
  return list
}
const segmentAt = (list: readonly Segment[], tick: number) => list.findLast((s) => s.at <= tick + 1e-6) ?? list[0]!
const snap = (list: readonly Segment[], tick: number) => {
  const { at, grid, length } = segmentAt(list, tick)
  return at + Math.min(length, Math.round((tick - at) / grid) * grid)
}

// ---- Note values ---------------------------------------------------------------------------------

const VALUES: [ticks: number, value: Value, dots: 0 | 1][] = [
  ...([[288, 'w', 1], [192, 'w', 0], [144, 'h', 1], [96, 'h', 0], [72, 'q', 1], [48, 'q', 0], [36, '8', 1], [24, '8', 0]] as const),
  ...([[18, '16', 1], [12, '16', 0], [9, '32', 1], [6, '32', 0], [3, '64', 0]] as const),
].map((v) => [...v])
/** Whether a value may start here without hiding the beat. */
function legal(at: number, ticks: number, dots: 0 | 1, metre: Metre, rest: boolean): boolean {
  const total = barTicks(metre)
  if (at === 0 && ticks === total) return true
  if (at + ticks > total) return false
  const base = dots ? ticks / 1.5 : ticks
  if (isCompound(metre)) {
    const pulse = pulseOf(metre)
    const inside = at % pulse
    if (ticks % pulse === 0) return inside === 0
    if (inside + ticks > pulse) return false
    return rest ? !dots && at % ticks === 0 : dots ? inside % base === 0 : inside % (ticks / 2) === 0
  }
  if (rest) return !dots && at % ticks === 0
  const inside = at % Q
  if (inside === 0) return ticks !== 72 || total % (2 * Q) !== 0 || at % (2 * Q) === 0
  if (inside + ticks <= Q) return dots ? inside % (base / 2) === 0 : inside % (ticks / 2) === 0
  // Eighth, quarter, eighth is read at a glance, if it leaves the middle of the bar in sight.
  const middle = total === 4 * Q ? 2 * Q : 0
  // So is an eighth and a dotted quarter that ends with the half.
  const ends = ticks === Q || (ticks === 1.5 * Q && (at + ticks) % (2 * Q) === 0)
  return ends && inside === Q / 2 && !(middle && at < middle && at + ticks > middle)
}
function valuesFor(from: number, to: number, metre: Metre, rest: boolean) {
  const out: { at: number; ticks: number; value: Value; dots: 0 | 1 }[] = []
  let at = from
  while (at < to - 0.5) {
    const found = VALUES.find(([ticks, , dots]) => ticks <= to - at && legal(at, ticks, dots, metre, rest)) ?? VALUES.findLast(([ticks]) => ticks <= to - at)
    if (!found) break
    out.push({ at, ticks: found[0], value: found[1], dots: found[2] })
    at += found[0]
  }
  return out
}
/** Inside a tuplet every value is written half as long again as it sounds. */
function valuesInTuplet(from: number, to: number) {
  const out: { at: number; ticks: number; value: Value; dots: 0 | 1 }[] = []
  let at = from
  while (at < to - 0.5) {
    const found = VALUES.find(([ticks]) => (ticks * 2) / 3 <= to - at + 0.01)
    if (!found) break
    out.push({ at, ticks: (found[0] * 2) / 3, value: found[1], dots: found[2] })
    at += (found[0] * 2) / 3
  }
  return out
}

// ---- Drums ---------------------------------------------------------------------------------------

type DrumPlace = { letter: string; octave: number; shape?: Head['shape']; feet?: true }
/** Where the pieces of a kit sit on a stave, by General MIDI key. Feet have their stems down. */
const DRUM_PLACES: Record<number, DrumPlace> = {
  ...{ 35: { letter: 'E', octave: 4, feet: true }, 36: { letter: 'F', octave: 4, feet: true }, 44: { letter: 'D', octave: 4, shape: 'x', feet: true } },
  ...{ 38: { letter: 'C', octave: 5 }, 40: { letter: 'C', octave: 5, shape: 'diamond' }, 37: { letter: 'C', octave: 5, shape: 'x' }, 39: { letter: 'D', octave: 5, shape: 'x' } },
  ...{ 41: { letter: 'A', octave: 4 }, 43: { letter: 'A', octave: 4 }, 45: { letter: 'B', octave: 4 }, 47: { letter: 'D', octave: 5 }, 48: { letter: 'D', octave: 5 }, 50: { letter: 'E', octave: 5 } },
  ...{ 42: { letter: 'G', octave: 5, shape: 'x' }, 46: { letter: 'G', octave: 5, shape: 'circle' }, 49: { letter: 'A', octave: 5, shape: 'x' }, 57: { letter: 'B', octave: 5, shape: 'x' } },
  ...{ 51: { letter: 'F', octave: 5, shape: 'x' }, 59: { letter: 'F', octave: 5, shape: 'x' }, 53: { letter: 'F', octave: 5, shape: 'diamond' }, 52: { letter: 'B', octave: 5, shape: 'circle' } },
  ...{ 55: { letter: 'B', octave: 5, shape: 'diamond' }, 54: { letter: 'B', octave: 4, shape: 'triangle' }, 56: { letter: 'E', octave: 5, shape: 'triangle' } },
}
const HIT: DrumPlace = { letter: 'E', octave: 5, shape: 'x' }
/** The bundled single drums, which play at a pitch of their own. */
const SINGLES: [RegExp, number][] = [[/kick/i, 36], [/snare/i, 38], [/hat/i, 42], [/crash/i, 49], [/low ?tom/i, 45], [/high ?tom/i, 50], [/floor/i, 41], [/^drum$/i, 41]]
export const singleDrum = (sample: string | undefined) => (sample ? SINGLES.find(([name]) => name.test(sample))?.[1] : undefined)

// ---- Voices --------------------------------------------------------------------------------------

interface Sound {
  from: number
  to: number
  head: Omit<Head, 'sign' | 'from' | 'to'>
  /** Last written head if this sound reached a bar line and could continue. */
  carry?: { at: number; staff: number; head: Head }
  feet: boolean
  grace: boolean
}
interface Group {
  from: number
  to: number
  sounds: Sound[]
}
const SIXTEENTH = Q / 4

/** Notes that start together, in order. */
function groupsOf(sounds: readonly Sound[]): Group[] {
  const map = new Map<number, Sound[]>()
  for (const s of sounds) map.set(s.from, [...(map.get(s.from) ?? []), s])
  return [...map].sort((a, b) => a[0] - b[0]).map(([from, list]) => ({ from, to: Math.max(...list.map((s) => s.to)), sounds: list }))
}
/**
 * Which notes of a bar need a second voice: the ones that hold while others move above or below them.
 * A chord that is only let ring stays in one voice, each note as long as the wait for the next.
 */
function split(sounds: readonly Sound[], from: number, to: number): [Sound[], Sound[]] {
  const starts = [...new Set(sounds.map((s) => s.from))].sort((a, b) => a - b)
  const held = sounds.filter((s) => {
    const next = starts.find((t) => t > Math.max(s.from, from - 1) && t < to)
    return next !== undefined && s.to - next >= Math.max(SIXTEENTH * 2, (s.to - s.from) * 0.3)
  })
  if (!held.length) return [[...sounds], []]
  const during = (s: Sound) => sounds.filter((o) => o.from > s.from && o.from < s.to && o.from < to && !held.includes(o))
  const below = held.filter((s) => during(s).every((o) => o.head.midi > s.head.midi))
  const above = held.filter((s) => during(s).every((o) => o.head.midi < s.head.midi))
  const weigh = (list: Sound[]) => list.reduce((sum, s) => sum + (during(s).length ? Math.min(s.to, to) - Math.max(s.from, from) : 0), 0)
  const [low, high] = [weigh(below), weigh(above)]
  if (!low && !high) return [[...sounds], []]
  const voice = low >= high ? below : above
  // Held notes that begin at different times would need a third voice. They ring instead.
  const free: Sound[] = []
  let end = -Infinity
  for (const s of [...voice].sort((a, b) => a.from - b.from)) {
    if (s.from < end - SIXTEENTH && free.at(-1)?.from !== s.from) continue
    free.push(s)
    end = Math.max(end, s.to)
  }
  const rest = sounds.filter((s) => !free.includes(s))
  if (!rest.length) return [[...sounds], []]
  return low >= high ? [rest, free] : [free, rest]
}

/** One voice of one bar, with rests between its notes. */
function voiceBar(groups: readonly Group[], bar: { from: number; to: number }, segments: readonly Segment[], metre: Metre, staff: number): VoiceBar {
  const total = barTicks(metre)
  if (!groups.length) return { events: [{ at: 0, ticks: total, value: 'w', dots: 0, heads: [], grace: [], whole: true }], tuplets: [] }
  // Notes and the gaps between them, in ticks from the start of the bar.
  const spans: { at: number; end: number; group: Group | null }[] = []
  let at = 0
  groups.forEach((group, i) => {
    const start = Math.max(0, group.from - bar.from)
    const next = groups[i + 1] ? groups[i + 1]!.from - bar.from : total
    let end = Math.min(group.to - bar.from, next, total)
    // The breath between two notes is phrasing, not a rest.
    const gap = next - end
    if (gap > 0 && gap <= SIXTEENTH && gap <= (end - start) / 2 + 0.01) end = next
    if (end <= start) return
    if (start > at) spans.push({ at, end: start, group: null })
    spans.push({ at: start, end, group })
    at = end
  })
  if (at < total) spans.push({ at, end: total, group: null })
  const tuplets: VoiceBar['tuplets'] = []
  const inUse = segments.filter((s) => s.tuplet && spans.some((x) => [x.at, x.end].some((t) => t > s.at + 0.5 && t < s.at + s.length - 0.5)))
  const events: NoteEvent[] = []
  for (const span of spans) {
    // Cut at the edges of tuplets, which a note cannot run through.
    const cuts = [...new Set([span.at, span.end, ...inUse.flatMap((s) => [s.at, s.at + s.length]).filter((t) => t > span.at && t < span.end)])].sort((a, b) => a - b)
    const pieces = cuts.slice(0, -1).flatMap((from, i) => {
      const to = cuts[i + 1]!
      const segment = inUse.find((s) => from >= s.at - 0.01 && to <= s.at + s.length + 0.01)
      if (!segment) return valuesFor(from, to, metre, !span.group).map((v) => ({ ...v, tuplet: undefined as number | undefined }))
      let index = tuplets.findIndex((t) => t.at === segment.at)
      if (index < 0) index = tuplets.push({ at: segment.at, ticks: segment.length }) - 1
      return valuesInTuplet(from, to).map((v) => ({ ...v, tuplet: index }))
    })
    pieces.forEach((piece, i) => {
      const { tuplet, ...value } = piece
      const last = i === pieces.length - 1
      events.push({
        ...{ ...value, grace: [], ...(tuplet === undefined ? {} : { tuplet }) },
        heads: (span.group?.sounds ?? []).map((s) => {
          // A new attack can cut short a held note in either bar. Join the
          // heads only once the continuation actually has room in a voice.
          const head = { ...s.head, sign: null, from: i > 0 || s.from < bar.from, to: !last }
          if (i === 0 && s.carry) s.carry.head.to = true
          if (last && s.to > bar.to + 0.5 && span.end === total) s.carry = { at: bar.to, staff, head }
          return head
        }),
      })
    })
  }
  return { events, tuplets }
}

// ---- Parts ---------------------------------------------------------------------------------------

const GUITARS = /guitar|riff|picked|lead|clean|mute|distant|harmonic|nylon/i
const midrange = (notes: readonly Placed[], edge = 0.04) => {
  const list = notes.map((n) => n.midi).filter((m) => !Number.isNaN(m)).sort((a, b) => a - b)
  const at = (part: number) => list[Math.min(list.length - 1, Math.floor(list.length * part))] ?? 60
  return { low: at(edge), middle: at(0.5), high: at(1 - edge) }
}
/** The stave people expect for a sound, given what it plays. */
export function staffFor(doc: Pick<Doc, 'instruments' | 'kits'>, sample: string | undefined, notes: readonly Placed[]): { staff: StaffKind; tab: TabMode; tuning: string } {
  const { low, middle } = midrange(notes)
  const plain = (staff: StaffKind) => ({ staff, tab: 'off' as const, tuning: 'standard' })
  if (kitOf(doc, sample) || singleDrum(sample)) return plain('drums')
  if (sample && GUITARS.test(sample)) {
    // The first tuning that reaches the lowest note, but for a stray one. A part that stays under a guitar is a bass part.
    const lowest = midrange(notes, 0.01).low
    if (lowest < 35 && middle < 45) return { staff: 'bassGuitar', tab: 'with', tuning: lowest >= 28 ? 'bass4' : lowest >= 26 ? 'bassDropD' : 'bass5' }
    const tuning = ([[40, 'standard'], [38, 'dropD'], [36, 'dropC'], [35, 'dropB']] as const).find(([from]) => lowest >= from)?.[1] ?? 'eight'
    return { staff: 'guitar', tab: 'with', tuning }
  }
  if (/viola/i.test(sample ?? '')) return plain('alto')
  if (/bass|cell|timpani/i.test(sample ?? '')) return plain(middle > 64 ? 'treble' : 'bass')
  if (/viol|flute|horn/i.test(sample ?? '')) return plain(middle < 55 ? 'bass' : 'treble')
  const { high } = midrange(notes)
  if (low >= 55) return plain('treble')
  if (high <= 64 && middle < 57) return plain('bass')
  return plain('grand')
}
const CLEFS: Record<StaffKind, Stave[]> = {
  ...{ treble: [{ clef: 'treble', octave: 0 }], bass: [{ clef: 'bass', octave: 0 }], alto: [{ clef: 'alto', octave: 0 }], tenor: [{ clef: 'tenor', octave: 0 }] },
  ...{ grand: [{ clef: 'treble', octave: 0 }, { clef: 'bass', octave: 0 }], guitar: [{ clef: 'treble', octave: 1 }], bassGuitar: [{ clef: 'bass', octave: 1 }] },
  drums: [{ clef: 'percussion', octave: 0 }],
}

/** Where the hands divide in a bar: the widest gap between notes near middle C. */
function handSplit(midis: readonly number[]): number {
  const sorted = [...new Set(midis)].sort((a, b) => a - b)
  let [best, at] = [-Infinity, 60]
  for (let key = 53; key <= 67; key++) {
    const [below, above] = [sorted.findLast((m) => m < key) ?? 40, sorted.find((m) => m >= key) ?? 80]
    const score = Math.min(12, above - below) - Math.abs(key - 60) * 0.9
    if (score > best) [best, at] = [score, key]
  }
  return at
}

export interface NotationOptions {
  signature: Signatures
  choice: StaffChoice
  /** Chosen from the timing when it is missing. */
  finest?: Finest | undefined
}
const partCache = new WeakMap<readonly Placed[], Map<string, PartScore>>()
/** One channel, ready to be written out. */
export function partScore(doc: Pick<Doc, 'song' | 'instruments' | 'kits'>, channel: number, { signature, choice, finest }: NotationOptions): PartScore {
  const { song } = doc
  const notes = placedNotes(song, channel)
  const bars = barsOf(song)
  const sample = song.channels[channel]?.sample
  const natural = staffFor(doc, sample, notes)
  const kind = choice.staff ?? natural.staff
  const strings = kind !== 'drums' && kind !== 'grand'
  const tab = kind === 'drums' ? 'off' : (choice.tab ?? (choice.staff && choice.staff !== natural.staff ? (kind === 'guitar' || kind === 'bassGuitar' ? 'with' : 'off') : natural.tab))
  const tuningName = choice.tuning ?? (kind === natural.staff ? natural.tuning : kind === 'bassGuitar' ? 'bass4' : 'standard')
  const capo = choice.capo ?? 0
  const single = kitOf(doc, sample) ? undefined : singleDrum(sample)
  const key = JSON.stringify([signature, finest, single, kind, tab, tuningName, capo, bars.map((b) => [b.start, b.metre.beats, b.metre.unit]), song.stepsPerBeat, sample])
  const known = notes.length ? partCache.get(notes)?.get(key) : undefined
  if (known) return known
  const staves = CLEFS[kind]
  const tuning = tab === 'off' ? undefined : tuningOf(tuningName)
  const frets = tuning ? fingering(notes, tuning, capo, song.stepsPerBeat) : undefined

  // Steps to ticks, bar by bar, so a change of metre keeps the count.
  const starts: number[] = []
  let ticks = 0
  for (const bar of bars) {
    starts.push(ticks)
    ticks += barTicks(bar.metre)
  }
  const ends = ticks
  const perStep = Q / song.stepsPerBeat
  const tickOf = (step: number, bar: number) => starts[bar]! + (step - bars[bar]!.start) * perStep
  let cursor = 0
  const barOf = (step: number) => {
    while (cursor > 0 && bars[cursor]!.start > step) cursor--
    while (cursor < bars.length - 1 && bars[cursor + 1]!.start <= step) cursor++
    return cursor
  }
  const raw = notes.flatMap((note) => {
    if (Number.isNaN(note.midi) || !bars.length || note.start >= bars.at(-1)!.end) return []
    const bar = barOf(note.start)
    const end = Math.min(note.start + note.length, bars.at(-1)!.end)
    return [{ note, bar, from: tickOf(note.start, bar), to: tickOf(end, barOf(end - 1e-6)) }]
  })
  const attacks: number[][] = bars.map(() => [])
  for (const r of raw) if (!r.note.fx?.grace) attacks[r.bar]!.push(r.from - starts[r.bar]!)
  const played = isPlayed(attacks.flat())
  const shortest = finest ?? (played ? 16 : undefined)
  const segments = bars.map((bar, i) => segmentsOf(bar.metre, attacks[i]!, shortest))
  // The simplest grid can land two strokes of one pitch on the same tick,
  // including on opposite sides of a bar line. Refine only those beats in
  // automatic mode. Leave a deliberately chosen shortest value in force.
  if (!finest) {
    for (;;) {
      const previous = new Map<number, { from: number; tick: number; segment: Segment }>()
      const crowded = new Set<Segment>()
      for (const { note, bar, from } of raw) {
        if (note.fx?.grace) continue
        const at = from - starts[bar]!
        const tick = Math.min(ends - 3, starts[bar]! + snap(segments[bar]!, at))
        const segment = segmentAt(segments[bar]!, at)
        const before = previous.get(note.midi)
        if (before && before.tick === tick && before.from !== from) {
          crowded.add(before.segment)
          crowded.add(segment)
        }
        previous.set(note.midi, { from, tick, segment })
      }
      let changed = false
      for (const segment of crowded) {
        if (segment.grid < 6) continue
        segment.grid = segment.grid === 72 ? 24 : segment.grid / 2
        changed = true
      }
      if (!changed) break
    }
  }
  const snapTo = (tick: number) => {
    let bar = starts.findLastIndex((s) => s <= tick + 1e-6)
    if (bar < 0) bar = 0
    return starts[bar]! + snap(segments[bar]!, tick - starts[bar]!)
  }

  const seen = new Set<string>()
  const sounds: Sound[] = []
  let outside = 0
  for (const { note, from: rawFrom, to: rawTo } of raw) {
    const from = Math.min(snapTo(rawFrom), ends - 3)
    const bar = starts.findLastIndex((s) => s <= from)
    const grid = segmentAt(segments[bar]!, from - starts[bar]!).grid
    const to = Math.min(ends, Math.max(from + Math.min(grid, Q), snapTo(rawTo)))
    const same = `${from} ${note.midi} ${note.fx?.grace ?? ''}`
    if (seen.has(same)) continue
    seen.add(same)
    const drum = kind === 'drums' ? (DRUM_PLACES[single ?? note.midi] ?? HIT) : undefined
    const fret = frets?.get(note)
    if (frets && !fret) outside++
    const name = drum ? { letter: drum.letter, octave: drum.octave, alter: 0 } : spell(note.midi, signatureAt(signature, bar))
    sounds.push({
      ...{ from, to, feet: !!drum?.feet, grace: !!note.fx?.grace },
      head: { key: note.key, start: note.start, midi: note.midi, ...name, velocity: note.velocity, fx: note.fx, fret, ...(drum ? { pad: single ?? note.midi } : {}), ...(drum?.shape ? { shape: drum.shape } : {}) },
    })
  }

  if (shortest) {
    // Without the detail, a small gap or overlap is a matter of touch and not of rhythm.
    const starts = [...new Set(sounds.map((s) => s.from))].sort((a, b) => a - b)
    const slack = shortest === 8 ? 24 : shortest === 16 ? 12 : 6
    for (const s of sounds) {
      const near = starts.filter((t) => t > s.from && Math.abs(t - s.to) <= slack).sort((a, b) => Math.abs(a - s.to) - Math.abs(b - s.to))[0]
      if (near !== undefined) s.to = near
    }
  }

  const written = bars.map((bar, b): StaveBar[] => {
    const span = { from: starts[b]!, to: starts[b]! + barTicks(bar.metre) }
    const inBar = sounds.filter((s) => s.from < span.to && (s.from >= span.from || s.carry?.at === span.from))
    const divide = staves.length > 1 ? handSplit(inBar.map((s) => s.head.midi)) : 0
    return staves.map((stave, index) => {
      const mine = staves.length > 1 ? inBar.filter((s) => (s.carry?.staff ?? (s.head.midi >= divide ? 0 : 1)) === index) : inBar
      const main = mine.filter((s) => !s.grace)
      let voices: Sound[][]
      if (kind === 'drums') {
        // A stroke lasts until the next one, up to a beat. How long it rings is not written.
        const beat = isCompound(bar.metre) ? pulseOf(bar.metre) : Q
        const shaped = (feet: boolean) => {
          const list = main.filter((s) => s.feet === feet && s.from >= span.from)
          const hits = [...new Set(list.map((s) => s.from))].sort((x, y) => x - y)
          return list.map((s) => {
            const edge = span.from + (Math.floor((s.from - span.from) / beat) + 1) * beat
            return { ...s, to: Math.min(hits.find((t) => t > s.from) ?? span.to, edge) }
          })
        }
        voices = [shaped(false), shaped(true)]
        if (!voices[0]!.length) voices = [voices[1]!]
        else if (!voices[1]!.length) voices = [voices[0]!]
      } else {
        voices = split(main, span.from, span.to)
        if (!voices[1]!.length) voices = [voices[0]!]
      }
      const result = voices.map((voice) => voiceBar(groupsOf(voice), span, segments[b]!, bar.metre, index))
      for (const s of mine) {
        if (!s.grace || s.from < span.from) continue
        const target = result[0]!.events.find((e) => e.heads.length && span.from + e.at >= s.from - 0.5) ?? result[0]!.events.findLast((e) => e.heads.length)
        target?.grace.push({ ...s.head, sign: null, from: false, to: false })
      }
      sign(result, signatureAt(signature, b), stave)
      return { voices: result }
    })
  })
  const part: PartScore = { channel, kind, staves, bars: written, tab: strings || kind === 'grand' ? tab : 'off', tuning, capo, outside }
  if (notes.length) partCache.set(notes, (partCache.get(notes) ?? new Map<string, PartScore>()).set(key, part))
  return part
}

/** Work out which accidentals a bar must print. One holds for its line until the bar ends. */
function sign(voices: VoiceBar[], signature: number, stave: Stave) {
  if (stave.clef === 'percussion') return
  const now = new Map<string, number>()
  const events = voices.flatMap((v) => v.events).sort((a, b) => a.at - b.at)
  for (const event of events)
    for (const head of [...event.grace, ...event.heads]) {
      const line = head.letter + head.octave
      const current = now.get(line) ?? alterIn(signature, head.letter)
      if (head.from) continue
      if (current !== head.alter) head.sign = SIGNS[head.alter] ?? null
      now.set(line, head.alter)
    }
}

// ---- Dynamics ------------------------------------------------------------------------------------

const LEVELS: [number, string][] = [[0.2, 'pp'], [0.38, 'p'], [0.52, 'mp'], [0.68, 'mf'], [0.86, 'f'], [Infinity, 'ff']]
/** Where a part gets louder or softer for good, as marks at the start of a bar. */
export function dynamicsOf(song: SongSource, channel: number): Map<number, string> {
  const bars = barsOf(song)
  const notes = placedNotes(song, channel)
  const marks = new Map<number, string>()
  let index = 0
  const levels = bars.map((bar) => {
    let [sum, count] = [0, 0]
    for (; index < notes.length && notes[index]!.start < bar.end; index++) {
      sum += notes[index]!.velocity
      count++
    }
    return count ? sum / count : null
  })
  let last: number | null = null
  levels.forEach((level, bar) => {
    if (level === null) return
    const following = levels.slice(bar, bar + 2).filter((l): l is number => l !== null)
    const mean = following.reduce((a, b) => a + b, 0) / following.length
    // Hold the old mark near a border, or it would flicker.
    if (last !== null && Math.abs(mean - last) < 0.1) return
    const mark = LEVELS.find(([top]) => mean < top)![1]
    if (last === null || mark !== LEVELS.find(([top]) => last! < top)![1]) marks.set(bar, mark)
    last = mean
  })
  return marks
}
