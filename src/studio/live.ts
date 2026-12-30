// What is played by hand: the computer keyboard, the drawn piano, the drum pads and MIDI.
// Everything goes one way, to the engine to be heard and to the recorder to be written.
import { create } from 'zustand'
import { engine, useTransport } from '~/audio/engine'
import { chokes, eraseSpan, growTo, kitOf, writePlayed, type Played, type Span } from '~/model/kit'
import { barAt, barStart, midiName, timingOf } from '~/model/song'
import { editSong, setStudio, studio, useStudio } from './store'

interface LiveState {
  /** Keys that are down, or held by the pedal. */
  held: ReadonlySet<number>
  sustain: boolean
  /** Drum pads. */
  bank: 0 | 1
  pad: number
  /** Strokes a beat while a pad is held. Zero plays one. */
  repeat: number
  /** Notes that "Keep what was played" would write. */
  kept: number
  /** MIDI inputs by name. */
  devices: readonly string[]
}
export const useLive = create<LiveState>(() => ({ held: new Set(), sustain: false, bank: 0, pad: 36, repeat: 0, kept: 0, devices: [] }))
export const live = useLive.getState

interface Note {
  id: string
  midi: number
  velocity: number
  channel: number
  kit: boolean
  /** Milliseconds, on the page's clock. */
  at: number
  /** Where the song was, or null while it stood still. */
  step: number | null
}
interface Heard extends Note {
  seconds: number
}
const down = new Map<string, Note>()
const pedalled = new Map<string, Note>()
const repeats = new Map<string, ReturnType<typeof setTimeout>>()
/** The last stroke of every key, for the lights. */
export const struck = new Map<number, { at: number; velocity: number }>()
let hats: string[] = []
let count = 0

const running = () => useTransport.getState().playing
const show = () => useLive.setState({ held: new Set([...down.values(), ...pedalled.values()].map((n) => n.midi)) })
/** Seconds of count-in during which a note is only a warm-up. After it, an early note means the downbeat. */
const EARLY = 0.2

function strike(source: string, midi: number, velocity: number, late: number): Note | undefined {
  const { doc, channel } = studio()
  const sound = doc.song.channels[channel]
  if (!sound) return undefined
  const kit = !!kitOf(doc, sound.sample)
  const id = kit ? `hit-${++count}` : 'live-' + source
  if (kit && chokes(midi)) {
    for (const hat of hats) engine.cut(hat)
    hats = [id]
  }
  void engine.press(id, sound, midi, velocity, sound.sample ? { take: ++count } : undefined, kit, !kit && source.startsWith('board-'))
  let step: number | null = null
  if (running() && engine.lead < EARLY) {
    const timing = timingOf(doc.song)
    step = timing.stepAt(Math.max(0, timing.secondsAt(engine.position()) - late / 1000))
  }
  const now = performance.now() - late
  struck.set(midi, { at: now, velocity })
  return { id, midi, velocity, channel, kit, at: now, step }
}
/**
 * A key goes down. `source` names the finger, so two of them can hold one pitch.
 * `stamp` is the time of the event, which can be some milliseconds before the page hears of it.
 */
export function noteDown(source: string, midi: number, velocity: number, stamp?: number) {
  noteUp(source)
  const late = stamp ? Math.min(60, Math.max(0, performance.now() - stamp)) : 0
  const note = strike(source, midi, velocity, late)
  if (!note) return
  // The pedal already holds this pitch. It starts again.
  for (const [key, old] of pedalled) if (old.midi === midi && old.channel === note.channel) end(key, old, pedalled)
  down.set(source, note)
  if (note.kit) {
    keep({ ...note, seconds: 0 })
    useLive.setState({ pad: midi })
    if (live().repeat) roll(source, midi, velocity)
  }
  show()
}
export function noteUp(source: string) {
  const note = down.get(source)
  clearTimeout(repeats.get(source))
  repeats.delete(source)
  if (!note) return
  down.delete(source)
  if (live().sustain && !note.kit) pedalled.set(source, note)
  else end(source, note)
  show()
}
function end(source: string, note: Note, from?: Map<string, Note>) {
  from?.delete(source)
  if (note.kit) return
  engine.release(note.id)
  keep({ ...note, seconds: (performance.now() - note.at) / 1000 })
}
export function setSustain(on: boolean) {
  if (on === live().sustain) return
  useLive.setState({ sustain: on })
  if (on) return
  for (const [source, note] of [...pedalled]) end(source, note, pedalled)
  show()
}
/** Let everything go, as when the page loses the keyboard. */
export function allUp() {
  for (const source of [...down.keys()]) noteUp(source)
  setSustain(false)
}

// ---- The pitch wheel -----------------------------------------------------------------------------

let turns: { at: number; cents: number }[] = []
/** Bend the keys that are down, and those that follow. */
export function turnWheel(cents: number, stamp = performance.now()) {
  engine.setWheel(cents)
  turns.push({ at: stamp, cents: Math.round(cents) })
  if (turns.length > 20_000) turns = turns.slice(-10_000)
}
/** What the wheel did under a note, as few straight lines. Nothing if it stood still in the middle. */
function bendOf(note: Heard): readonly (readonly [number, number])[] {
  let cents = turns.findLast((t) => t.at <= note.at)?.cents ?? 0
  const during = turns.filter((t) => t.at > note.at && t.at <= note.at + note.seconds * 1000)
  if (!cents && !during.length) return []
  const points: [number, number][] = [[0, cents]]
  for (const [i, turn] of during.entries()) {
    const after = (turn.at - note.at) / 1000
    const since = after - points.at(-1)![0]
    // The wheel rested until now, so the line stays level until just before.
    if (since > 0.06) points.push([after - 0.02, cents])
    cents = turn.cents
    if (since >= 0.025 || i === during.length - 1) points.push([after, cents])
  }
  return points
}

/** Repeat a held pad in time with the song, or at its tempo while it stands still. */
function roll(source: string, midi: number, velocity: number) {
  const next = () => {
    const { song } = studio().doc
    const every = song.stepsPerBeat / live().repeat
    if (!running()) return (60 / song.bpm / live().repeat) * 1000
    const timing = timingOf(song)
    const at = engine.position()
    // A stroke that has just sounded does not sound again a moment later.
    const to = (Math.floor(at / every + 0.25) + 1) * every
    return Math.max(10, (timing.secondsAt(Math.min(to, timing.lengthSteps)) - timing.secondsAt(at)) * 1000)
  }
  const again = () => {
    if (!down.has(source) || !live().repeat) return
    const note = strike(source, midi, velocity, 0)
    if (note) keep({ ...note, seconds: 0 })
    repeats.set(source, setTimeout(again, next()))
  }
  repeats.set(source, setTimeout(again, next()))
}

// ---- Recording -----------------------------------------------------------------------------------

interface Take {
  key: string
  waiting: { note: Heard; due: number }[]
  /** What this take has written, which replacing must leave alone. */
  written: Set<string>
  /** Steps it has already cleared. A second pass through a loop adds to the first. */
  cleared: Set<number>
  last: number | null
  bars: number
  timer: ReturnType<typeof setInterval>
}
let take: Take | undefined
let takes = 0

/** The stretch the song runs through, and whether it comes round again. */
function spanNow(): Span {
  const { doc, loop, loopOn } = studio()
  const { lengthSteps } = timingOf(doc.song)
  return loopOn && loop ? { ...loop, to: Math.min(loop.to, lengthSteps), loops: true } : { from: 0, to: lengthSteps, loops: loopOn }
}
const gridSteps = () => {
  const { recordGrid, doc } = studio()
  return recordGrid ? doc.song.stepsPerBeat / recordGrid : 0
}
const played = (note: Heard, from: number): Played => ({ midi: note.midi, velocity: note.velocity, from, seconds: note.seconds, bend: bendOf(note) })

/** Start taking notes down, from the playhead, or stop and let the song run on. */
export function toggleRecord() {
  const { armed, doc } = studio()
  if (armed) return setStudio({ armed: false })
  if (!doc.song.channels.length) return
  setStudio({ armed: true })
  if (!running()) void engine.play(engine.position())
}
function begin() {
  phrase = []
  useLive.setState({ kept: 0 })
  take = {
    ...{ key: `take-${++takes}-${Date.now()}`, waiting: [], written: new Set(), cleared: new Set(), last: null },
    ...{ bars: studio().doc.song.loopBars, timer: setInterval(work, 40) },
  }
}
function write(notes: readonly Heard[], from: (note: Heard) => number, key?: string) {
  const [grid, span] = [gridSteps(), spanNow()]
  editSong(
    'Record notes',
    (song) => {
      for (const note of notes) {
        if (!song.channels[note.channel]) continue
        const at = writePlayed(song, note.channel, played(note, from(note)), { grid, span, drum: note.kit })
        if (at) take?.written.add(`${at.step} ${at.midi}`)
      }
    },
    key,
  )
}
function work() {
  if (!take) return
  const { doc, recordMode, channel, loopOn } = studio()
  const now = performance.now()
  if (engine.lead > 0 || !running()) return
  const position = Math.floor(engine.position())
  const timing = timingOf(doc.song)
  const bars = doc.song.loopBars
  if (!loopOn && barAt(timing, position) >= bars - 1)
    editSong('Record notes', (song) => growTo(song, timing.lengthSteps + (timing.lengthSteps - barStart(timing, bars - 1)) * 4 - 1), take.key)
  if (recordMode === 'replace') {
    const from = take.last !== null && take.last <= position ? take.last : position
    const fresh: number[] = []
    for (let step = from; step <= position; step++) if (!take.cleared.has(step)) fresh.push(step)
    for (const step of fresh) take.cleared.add(step)
    if (fresh.length) {
      const { written, key } = take
      editSong('Record notes', (song) => void eraseSpan(song, channel, fresh[0]!, fresh.at(-1)! + 1, written), key)
    }
  }
  take.last = position
  const ready = take.waiting.filter((w) => w.due <= now)
  if (!ready.length) return
  take.waiting = take.waiting.filter((w) => w.due > now)
  write(ready.map((w) => w.note), (n) => n.step!, take.key)
}
function finishTake() {
  if (!take) return
  for (const source of [...down.keys()]) noteUp(source)
  for (const [source, note] of [...pedalled]) end(source, note, pedalled)
  show()
  const { key, bars, waiting, timer } = take
  clearInterval(timer)
  if (waiting.length) write(waiting.map((w) => w.note), (n) => n.step!, key)
  // Give back the bars that were added and never reached.
  const { song } = studio().doc
  if (song.loopBars > bars) {
    const timing = timingOf(song)
    const last = song.channels.reduce((most, c) => Math.max(most, c.patterns.reduce((sum, p) => sum + song.patterns[typeof p === 'string' ? p : p.name]!.steps, 0)), 0)
    editSong('Record notes', (draft) => void (draft.loopBars = Math.max(bars, Math.min(song.loopBars, barAt(timing, Math.max(0, last - 1)) + 1))), key)
  }
  take = undefined
}
useStudio.subscribe((state, before) => {
  if (state.id !== before.id) {
    // Another project opened. Nothing of the take belongs in it.
    clearInterval(take?.timer)
    take = undefined
    phrase = []
    useLive.setState({ kept: 0 })
  } else if (state.armed && !before.armed) begin()
  else if (!state.armed && before.armed) finishTake()
})
useTransport.subscribe((state, before) => {
  if (before.playing && !state.playing && studio().armed) setStudio({ armed: false })
})

// ---- Keeping what was played ---------------------------------------------------------------------

let phrase: Heard[] = []
const PAUSE = 5000

function keep(note: Heard) {
  if (take) {
    if (note.step === null) return
    // A note pulled forward onto the grid waits until the playhead is there, or the song would play it again.
    const timing = timingOf(studio().doc.song)
    const grid = gridSteps()
    const ahead = grid ? Math.max(0, timing.secondsAt(Math.min(timing.lengthSteps, Math.round(note.step / grid) * grid)) - timing.secondsAt(note.step)) : 0
    take.waiting.push({ note, due: note.at + ahead * 1000 })
    return
  }
  const last = phrase.at(-1)
  if (last && (last.channel !== note.channel || note.at - (last.at + last.seconds * 1000) > PAUSE)) phrase = []
  phrase.push(note)
  if (phrase.length > 4000) phrase.shift()
  useLive.setState({ kept: phrase.length })
}
/** Write the last thing played, though nobody pressed record. */
export function keepPhrase() {
  if (!phrase.length) return
  const notes = [...phrase].sort((a, b) => a.at - b.at)
  phrase = []
  useLive.setState({ kept: 0 })
  const { doc, cursor } = studio()
  const timing = timingOf(doc.song)
  const first = notes[0]!
  // Played over the song, it goes where it was heard. Played by itself, it starts at the cursor's bar.
  const base = timing.secondsAt(barStart(timing, barAt(timing, cursor.step)))
  const at = (note: Heard) => (first.step !== null && note.step !== null ? note.step : base + (note.at - first.at) / 1000)
  if (first.step !== null) return write(notes.filter((n) => n.step !== null), (n) => n.step!)
  const seconds = Math.max(...notes.map((n) => at(n) + n.seconds))
  const key = `take-${++takes}-${Date.now()}`
  if (seconds > timing.lengthSeconds) {
    const perStep = timing.lengthSeconds > 0 ? timing.lengthSteps / timing.lengthSeconds : 1
    editSong('Record notes', (song) => growTo(song, Math.ceil(timing.lengthSteps + (seconds - timing.lengthSeconds) * perStep)), key)
  }
  const grown = timingOf(studio().doc.song)
  write(notes, (n) => grown.stepAt(Math.min(grown.lengthSeconds, at(n))), key)
}
export const heldNames = () => [...live().held].sort((a, b) => a - b).map(midiName)
