// Standard MIDI files, in and out.
import type { CompiledNote, SongChannel, SongSource } from 'soundplan'
import { DRUM_KIT, kitOf } from './kit'
import { signatureOf, type StaffChoice } from './notation'
import { clamp, compile, keyIn, lookOf, midiName, packNote, round, slug, timingOf, type Doc } from './song'

class Reader {
  at = 0
  constructor(private readonly view: DataView) {}
  get left() {
    return this.view.byteLength - this.at
  }
  byte() {
    return this.view.getUint8(this.at++)
  }
  word() {
    this.at += 2
    return this.view.getUint16(this.at - 2)
  }
  long() {
    this.at += 4
    return this.view.getUint32(this.at - 4)
  }
  text(length: number) {
    let out = ''
    for (let i = 0; i < length; i++) out += String.fromCharCode(this.byte())
    return out
  }
  variable() {
    let value = 0
    for (let i = 0; i < 4; i++) {
      const b = this.byte()
      value = (value << 7) | (b & 0x7f)
      if (!(b & 0x80)) break
    }
    return value
  }
}

interface MidiNote {
  tick: number
  end: number
  midi: number
  velocity: number
  /** Wheel samples local to this note, before choosing the import grid. */
  bends?: [fraction: number, cents: number][]
}
interface MidiPart {
  pan?: number
  name: string
  channel: number
  program: number | undefined
  notes: MidiNote[]
}

type PitchEvent = { tick: number } & ({ wheel: number } | { cc: number; value: number })

/** Decode the channel wheel in cents. RPN 0,0 sets sensitivity in semitones
 * and cents. Data entry for another parameter must not change the range. */
function wheelPoints(events: PitchEvent[]) {
  const points: { tick: number; cents: number }[] = []
  let wheel = 0
  let semitones = 2
  let fine = 0
  let msb = 127
  let lsb = 127
  for (const event of events.sort((a, b) => a.tick - b.tick)) {
    if ('wheel' in event) wheel = event.wheel
    else {
      const { cc, value } = event
      if (cc === 121) {
        // Reset All Controllers centres the wheel and clears the selection.
        wheel = 0
        msb = lsb = 127
      } else if (cc === 101 || cc === 100 || cc === 99 || cc === 98) {
        if (cc === 101) msb = value
        else if (cc === 100) lsb = value
        else msb = lsb = 127 // NRPN
        continue
      } else {
        if (msb !== 0 || lsb !== 0) continue
        if (cc === 6) semitones = value
        else if (cc === 38) fine = value
        if (!wheel) continue
      }
    }
    // Soundplan pitch curves span one octave in either direction.
    const cents = clamp((wheel * (semitones * 100 + fine)) / 8192, -1200, 1200)
    if (points.at(-1)?.tick === event.tick) points.pop()
    points.push({ tick: event.tick, cents })
  }
  return points
}

/** Assign wheel changes only to isolated gates. The wheel at note-on can
 * precede the key, and a reset at note-off belongs to the next gate. */
function readBends(notes: MidiNote[], events: PitchEvent[]) {
  const points = wheelPoints(events)
  if (!points.some((p) => p.cents)) return
  let cursor = 0
  let busyUntil = -1
  for (const [i, note] of notes.entries()) {
    const previousEnd = busyUntil
    busyUntil = Math.max(busyUntil, note.end)
    if (note.end <= note.tick || note.tick < previousEnd || note.end > (notes[i + 1]?.tick ?? Infinity)) continue
    while (cursor < points.length && points[cursor]!.tick <= note.tick) cursor++
    const start = points[cursor - 1]
    const bends: [number, number][] = [[0, start?.cents ?? 0]]
    let previous = note.tick
    const span = note.end - note.tick
    while (cursor < points.length && points[cursor]!.tick < note.end) {
      const { tick, cents } = points[cursor++]!
      // MIDI holds a wheel value until the next message. Limit the ramp
      // between two values to the last tick so a late bend starts on time.
      const held = bends.at(-1)![1]
      if (tick > previous + 1 && cents !== held) bends.push([(tick - 1 - note.tick) / span, held])
      bends.push([(tick - note.tick) / span, cents])
      previous = tick
    }
    if (bends.length > 1 || start?.cents || (start?.tick === note.tick && previousEnd !== note.tick)) note.bends = bends
  }
}

/** The bundled instrument closest to a General MIDI program. */
function soundFor(part: MidiPart): Pick<SongChannel, 'sample' | 'patch'> {
  const p = part.program ?? 0
  if (part.channel === 9) return { sample: DRUM_KIT, patch: 'pluck' } // The kit has the same keys.
  // Composer writes the sample name as the track label without a program.
  // Keep a bent riff or direct guitar take on guitar unless MIDI says otherwise.
  if (part.program === undefined && /^(?:riff|.*\b(?:riff|guitar) di)$/i.test(part.name) && part.notes.some((n) => n.bends))
    return { sample: 'riff', patch: 'pluck' }
  if (p < 8) return { sample: 'grand', patch: 'pluck' }
  if (p < 24) return { patch: 'fm' }
  if (p === 24 || p === 25) return { sample: 'fingerNylon', patch: 'pluck' }
  if (p === 28) return { sample: 'palmMute', patch: 'pluck' }
  if (p < 32) return { sample: 'riff', patch: 'pluck' }
  if (p === 34) return { sample: 'picked', patch: 'pluck' }
  if (p < 40) return { patch: 'subtractive' }
  if (p === 41) return { sample: 'violas', patch: 'strings' }
  if (p === 42) return { sample: 'cellos', patch: 'strings' }
  if (p === 43) return { sample: 'basses', patch: 'strings' }
  if (p === 45) return { sample: 'spiccato', patch: 'strings' }
  if (p === 46) return { sample: 'harp', patch: 'pluck' }
  if (p === 47) return { sample: 'timpani', patch: 'pluck' }
  if (p < 52) return { sample: 'violins', patch: 'strings' }
  if (p < 56) return { patch: 'wavetable' }
  if (p < 72) return { sample: 'horn', patch: 'strings' }
  if (p < 80) return { sample: 'flute', patch: 'flute' }
  return { patch: p < 88 ? 'subtractive' : 'wavetable' }
}
export interface MidiOptions {
  stepsPerBeat?: number
}
export function readMidi(bytes: ArrayBuffer, name: string, options: MidiOptions = {}): SongSource {
  const file = new Reader(new DataView(bytes))
  if (file.left < 14 || file.text(4) !== 'MThd') throw Error('This is not a MIDI file')
  const header = file.long()
  file.word()
  const tracks = file.word()
  const division = file.word()
  if (division & 0x8000) throw Error('MIDI files timed in SMPTE frames are not supported')
  file.at = 8 + header
  const tempos: { tick: number; bpm: number }[] = []
  const meters: { tick: number; beats: number; unit: number }[] = []
  const signatures: { tick: number; tonic: number; minor: boolean }[] = []
  const parts: MidiPart[] = []
  let endTick = 0
  const pitch: PitchEvent[][] = Array.from({ length: 16 }, () => [])
  for (let t = 0; t < tracks && file.left >= 8; t++) {
    const kind = file.text(4)
    const end = file.long() + file.at
    if (kind !== 'MTrk') {
      file.at = end
      continue
    }
    let tick = 0
    let status = 0
    let label = ''
    const pans: number[] = []
    const mine = new Map<number, MidiPart>()
    const open = new Map<number, MidiNote[]>()
    const programs: number[] = []
    while (file.at < end) {
      tick += file.variable()
      let b = file.byte()
      if (b < 0x80) {
        file.at--
        b = status
      } else if (b < 0xf0) status = b
      if (b === 0xff) {
        const type = file.byte()
        const length = file.variable()
        const next = file.at + length
        if (type === 0x2f && length === 0) endTick = Math.max(endTick, tick)
        else if (type === 0x03) label = file.text(length).trim()
        else if (type === 0x51 && length === 3) tempos.push({ tick, bpm: 60_000_000 / ((file.byte() << 16) | (file.byte() << 8) | file.byte()) })
        else if (type === 0x58) meters.push({ tick, beats: file.byte(), unit: 2 ** file.byte() })
        else if (type === 0x59 && length === 2) {
          const sharps = (file.byte() << 24) >> 24
          const minor = file.byte() === 1
          if (Math.abs(sharps) <= 7) signatures.push({ tick, tonic: (((sharps * 7 + (minor ? 9 : 0)) % 12) + 12) % 12, minor })
        }
        file.at = next
        continue
      }
      if (b === 0xf0 || b === 0xf7) {
        file.at += file.variable()
        continue
      }
      const [command, channel] = [b >> 4, b & 15]
      const one = file.byte()
      const two = command === 0xc || command === 0xd ? 0 : file.byte()
      if (command === 0xb && one === 10) pans[channel] = (two - 64) / (two < 64 ? 64 : 63)
      if (command === 0xc) programs[channel] = one
      if (command === 0xe) pitch[channel]!.push({ tick, wheel: (two << 7) + one - 8192 })
      if (command === 0xb && [6, 38, 98, 99, 100, 101, 121].includes(one))
        pitch[channel]!.push({ tick, cc: one, value: two })
      const id = channel * 128 + one
      if (command === 9 && two > 0) {
        let part = mine.get(channel)
        if (!part) {
          part = { name: label, channel, program: programs[channel], notes: [] }
          mine.set(channel, part)
          part.pan = pans[channel] ?? 0
          parts.push(part)
        }
        const note = { tick, end: tick, midi: one, velocity: two / 127 }
        part.notes.push(note)
        open.set(id, [...(open.get(id) ?? []), note])
      } else if (command === 8 || command === 9) {
        const waiting = open.get(id)
        const note = waiting?.shift()
        if (note) note.end = tick
      }
    }
    file.at = end
  }
  if (!parts.length) throw Error('The MIDI file has no notes')
  for (const part of parts) {
    // Drums, shared channels and patches without samples cannot take a per-note curve.
    if (part.channel === 9 || !soundFor(part).sample || parts.some((p) => p !== part && p.channel === part.channel)) continue
    readBends(part.notes, pitch[part.channel]!)
  }
  // Keep the established grid for ordinary songs. Bent performances use
  // the tracker's fine grid unless the caller has chosen a resolution.
  const stepsPerBeat = options.stepsPerBeat ?? (parts.some((p) => p.notes.some((n) => n.bends)) ? 96 : 24)
  const toStep = (tick: number) => Math.round((tick / division) * stepsPerBeat)

  // Meter changes only count on a bar line, so walk the bars.
  meters.sort((a, b) => a.tick - b.tick)
  // A loop may end several silent bars after its final note-off.
  let lastStep = toStep(endTick)
  for (const part of parts) for (const note of part.notes) lastStep = Math.max(lastStep, toStep(note.end))
  const valid = (m: { beats: number; unit: number }) => [2, 4, 8, 16].includes(m.unit) && m.beats > 0
  const meter: [number, number, number][] = []
  let [beats, unit] = [4, 4]
  const barLines = [0]
  for (let bar = 0; barLines.at(-1)! < lastStep || bar === 0; bar++) {
    const m = meters.findLast((x) => toStep(x.tick) <= barLines[bar]!)
    if (m && valid(m) && (m.beats !== beats || m.unit !== unit || bar === 0)) {
      ;[beats, unit] = [m.beats, m.unit]
      if (bar > 0 || beats !== 4 || unit !== 4) meter.push([bar, beats, unit])
    }
    barLines.push(barLines[bar]! + (beats * 4 * stepsPerBeat) / unit)
    if (barLines.length > 4000) throw Error('The MIDI file is too long')
  }
  const loopBars = barLines.length - 1
  signatures.sort((a, b) => a.tick - b.tick)
  const keys: [number, number, boolean][] = []
  for (let bar = 0; bar < loopBars; bar++) {
    // A change inside a bar counts from the next one.
    const now = signatures.findLast((s) => toStep(s.tick) <= barLines[bar]!)
    if (now && (keys.at(-1)?.[1] !== now.tonic || keys.at(-1)?.[2] !== now.minor)) keys.push([bar, now.tonic, now.minor])
  }
  // Programs write C major when nobody has set a key. Alone, it says nothing.
  if (keys.length === 1 && !keys[0]![1] && !keys[0]![2]) keys.pop()
  tempos.sort((a, b) => a.tick - b.tick)
  const tempo: [number, number][] = []
  for (const t of tempos) {
    const point: [number, number] = [toStep(t.tick), clamp(round(t.bpm, 3), 20, 400)]
    if (tempo.at(-1)?.[0] === point[0]) tempo[tempo.length - 1] = point
    else if (tempo.at(-1)?.[1] !== point[1] && point[0] < barLines.at(-1)!) tempo.push(point)
  }
  const bpm = tempo[0]?.[0] === 0 ? tempo[0][1] : 120

  const channels: SongChannel[] = []
  const patterns: Record<string, { steps: number; notes: ReturnType<typeof packNote>[] }> = {}
  const add = (label: string, sound: Pick<SongChannel, 'sample' | 'patch'>, notes: MidiNote[], channel: number, pan = 0) => {
    const placed = notes
      .map((n) => {
        const step = toStep(n.tick)
        const length = Math.max(1, toStep(n.end) - step)
        // Fractional offsets keep fast bends distinct even on a coarse attack grid.
        const pitchCurve = n.bends?.map(([fraction, cents]) => [fraction * length, cents] as const)
        return { step, length, midi: n.midi, velocity: n.velocity, fx: pitchCurve ? { pitchCurve } : undefined }
      })
      .filter((n) => n.step < barLines.at(-1)!)
      .sort((a, b) => a.step - b.step || b.midi - a.midi)
    // Cut a pattern every four bars, or at the next line that no note sounds across.
    const refs: string[] = []
    let from = 0
    for (let bar = 1; bar <= loopBars; bar++) {
      const line = barLines[bar]!
      const crossing = placed.some((n) => n.step < line && n.step + n.length > line)
      if (bar < loopBars && (bar - barLines.indexOf(from) < 4 || crossing)) continue
      const inside = placed.filter((n) => n.step >= from && n.step < line)
      const steps = line - from
      const id = inside.length ? `${slug(label)}-${refs.length + 1}` : `rest-${steps}`
      patterns[id] ??= {
        steps,
        notes: inside.map((n) => packNote(n.step - from, midiName(n.midi), Math.min(n.length, line - n.step), round(n.velocity, 2), n.fx)),
      }
      refs.push(id)
      from = line
    }
    while (refs.at(-1)?.startsWith('rest-')) refs.pop()
    channels.push({ ...sound, vol: 0.7, pan, patterns: refs, ...(channel === 9 ? { articulation: 'oneShot' as const } : {}) })
  }
  const labels = new Set<string>()
  const unique = (label: string) => {
    let name = slug(label)
    for (let i = 2; labels.has(name); i++) name = `${slug(label)}-${i}`
    labels.add(name)
    return name
  }
  for (const part of parts) add(unique(part.channel === 9 ? 'drums' : part.name || 'part'), soundFor(part), part.notes, part.channel, part.pan)
  return {
    ...{ name: slug(name), bpm, swing: 0, stepsPerBeat, beatsPerBar: 4, loopBars, masterGainDb: -6, loop: false, humanize: 0 },
    ...(tempo.length > 1 ? { tempo } : {}),
    ...(meter.length ? { meter } : {}),
    ...(keys.length ? { keys } : {}),
    ...{ channels, patterns },
  }
}

type Event = { tick: number; order: number; data: number[] }
type Gate = { note: CompiledNote; start: number; end: number }

/** Pitch wheels are channel-wide. Only a note alone for its entire gate can use one. */
function pitchBends(events: Event[], gates: Gate[], out: number, tickAt: (seconds: number) => number) {
  let busyUntil = 0
  const solos = gates.flatMap((gate, i) => {
    const { note, start, end } = gate
    const alone = start >= busyUntil && end <= (gates[i + 1]?.start ?? Infinity)
    busyUntil = Math.max(busyUntil, end)
    const pitch = note.curves?.pitch
    return alone && pitch ? [{ ...gate, pitch }] : []
  })
  if (!solos.some(({ pitch }) => pitch.some(([, cents]) => cents !== 0))) return

  // RPN 0,0 sets pitch bend sensitivity. Select one range for this track
  // and deselect the parameter so later data entry cannot change it.
  let range = 2
  for (const { pitch } of solos) for (const [, cents] of pitch)
    range = Math.max(range, Math.ceil(Math.abs(cents) / 100))
  for (const [cc, value] of [[101, 0], [100, 0], [6, range], [38, 0], [101, 127], [100, 127]] as const)
    events.push({ tick: 0, order: 0, data: [0xb0 | out, cc, value] })

  // At a shared boundary send key up, then centre, then the new bend, then key down.
  const wheel = (tick: number, cents: number, order: number) => {
    const value = clamp(8192 + Math.round((8192 * cents) / (100 * range)), 0, 16383)
    events.push({ tick, order, data: [0xe0 | out, value & 127, value >> 7] })
  }
  for (const { note, start, end, pitch } of solos) {
    // Soundplan already resolves shapes, holds and tempo changes to ramps in seconds.
    // A MIDI wheel holds each value, so sample the ramps and retain their endpoints.
    const points = new Map<number, number>()
    let from = 0
    let before = 0
    for (const [offset, cents] of pitch) {
      const until = Math.min(offset, note.durationSeconds)
      const after = offset > until ? before + ((cents - before) * (until - from)) / (offset - from) : cents
      const toTick = Math.min(end - 1, tickAt(note.startSeconds + until))
      const fromTick = tickAt(note.startSeconds + from)
      // Aim for 4 ms or 4 cents per increment on a slide. Stop at the MIDI
      // tick resolution and avoid sub-cent chatter on shallow bends.
      const change = Math.abs(after - before)
      const steps = Math.min(toTick - fromTick, Math.ceil(change), Math.ceil(Math.max((until - from) / 0.004, change / 4)))
      for (let i = 1; i < steps; i++) {
        const tick = tickAt(note.startSeconds + from + ((until - from) * i) / steps)
        if (tick > fromTick && tick < toTick) points.set(tick, before + ((after - before) * i) / steps)
      }
      points.set(Math.max(start, toTick), after)
      if (until >= note.durationSeconds) break
      from = until
      before = after
    }
    for (const [tick, cents] of points) wheel(tick, cents, 3)
    wheel(end, 0, 2)
  }
}

// General MIDI sends zero-based program numbers. Only exact bank IDs
// are known here. Custom samples take their role from the chosen stave.
const BANK_PROGRAMS = new Map<string, number>([
  ['grand', 0], ['upright', 0], ['picked', 34], ['fingerNylon', 24], ['pickedGuitar', 27],
  ['clean', 27], ['mute', 28], ['palmMute', 28], ['lead', 29], ['drivenLead', 29],
  ['riff', 30], ['distant', 30], ['harmonic', 31], ['violas', 41], ['cellos', 42],
  ['cello', 42], ['basses', 43], ['spiccato', 45], ['harp', 46], ['timpani', 47],
  ['violins', 48], ['bowSection', 48], ['flute', 73], ['horn', 60],
])

function programFor(channel: SongChannel, choice: StaffChoice | null | undefined) {
  const program = choice?.midiProgram
  if (program !== undefined && Number.isInteger(program) && program >= 0 && program <= 127) return program
  const bank = BANK_PROGRAMS.get(channel.sample ?? '')
  if (choice?.staff === 'bassGuitar') return 34 // Electric bass, picked
  if (choice?.staff === 'guitar') {
    if (channel.inserts?.some((fx) => fx.type === 'highGain')) return 30
    if (channel.inserts?.some((fx) => fx.type === 'amp')) return 29
    return bank !== undefined && bank >= 24 && bank <= 31 ? bank : 27
  }
  return choice?.staff === 'grand' ? 0 : bank
}

/** A project includes its instrument and stave choices. The song-only
 * overload retains the original event-only export and kit predicate. */
export function writeMidi(source: SongSource | Doc, conditions: readonly string[] = [], drums: (channel: SongChannel) => boolean = (c) => c.sample === DRUM_KIT): Uint8Array<ArrayBuffer> {
  const project = 'song' in source
  const song = project ? source.song : source
  const { song: compiled, error } = compile(song, project ? source.conditions : conditions)
  if (!compiled) throw Error(error)
  const timing = timingOf(song)
  const DIVISION = 960
  const tick = (step: number) => Math.round((step / song.stepsPerBeat) * DIVISION)
  const variable = (value: number) => {
    const out = [value & 0x7f]
    while ((value >>= 7)) out.unshift((value & 0x7f) | 0x80)
    return out
  }
  const text = (type: number, value: string) => {
    const data = [...new TextEncoder().encode(value)]
    return [0xff, type, ...variable(data.length), ...data]
  }
  const track = (events: Event[], end = 0) => {
    events.sort((a, b) => a.tick - b.tick || a.order - b.order)
    let at = 0
    const body = events.flatMap((e) => {
      const delta = e.tick - at
      at = e.tick
      return [...variable(delta), ...e.data]
    })
    body.push(...variable(Math.max(0, end - at)), 0xff, 0x2f, 0)
    const size = body.length
    return [0x4d, 0x54, 0x72, 0x6b, size >>> 24, (size >> 16) & 255, (size >> 8) & 255, size & 255, ...body]
  }
  const tempo = (step: number, bpm: number): Event => {
    const us = Math.round(60_000_000 / bpm)
    return { tick: tick(step), order: 0, data: [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255] }
  }
  const conductor: Event[] = [{ tick: 0, order: 0, data: text(3, song.name) }]
  const points = song.tempo?.length ? song.tempo : [[0, song.bpm] as const]
  if (points[0]![0] > 0) conductor.push(tempo(0, song.bpm))
  points.forEach(([step, bpm, curve], i) => {
    const before = points[i - 1]
    // MIDI has no tempo ramps. Follow one with a change on every beat.
    if (curve === 'linear' && before)
      for (let s = before[0] + song.stepsPerBeat; s < step; s += song.stepsPerBeat)
        conductor.push(tempo(s, before[1] + ((bpm - before[1]) * (s - before[0])) / (step - before[0])))
    conductor.push(tempo(step, bpm))
  })
  for (const [bar, beats, unit] of song.meter?.length && song.meter[0]![0] === 0 ? song.meter : [[0, song.beatsPerBar, 4] as const, ...(song.meter ?? [])])
    conductor.push({ tick: tick(timing.barSteps[bar] ?? 0), order: 0, data: [0xff, 0x58, 4, beats, Math.log2(unit), 24, 8] })
  for (const bar of new Set([0, ...(song.keys ?? []).map(([at]) => at)])) {
    const key = keyIn(song, bar)
    if (key) conductor.push({ tick: tick(timing.barSteps[bar] ?? 0), order: 0, data: [0xff, 0x59, 2, signatureOf(key.tonic, key.minor) & 255, Number(key.minor)] })
  }
  for (const section of song.sections ?? []) conductor.push({ tick: tick(timing.barSteps[section.entry] ?? 0), order: 1, data: text(6, section.name) })
  const tracks = [track(conductor, tick(compiled.lengthSteps))]
  const tickAt = (seconds: number) => tick(compiled.stepAt(seconds))
  const choices = project ? source.notation?.staves : undefined
  const outputs = song.channels.map((channel, i) => {
    const kit = project ? kitOf(source, channel.sample) || choices?.[i]?.staff === 'drums' : drums(channel)
    return kit ? 9 : i % 15 >= 9 ? (i % 15) + 1 : i % 15
  })
  const parts: Gate[][] = song.channels.map(() => [])
  for (const note of compiled.notes) {
    const start = tickAt(note.startSeconds)
    const end = Math.max(start + 1, tickAt(note.startSeconds + note.durationSeconds))
    parts[note.channel]!.push({ note, start, end })
  }
  song.channels.forEach((channel, i) => {
    const out = outputs[i]!
    const label = project && lookOf(channel).label
    const events: Event[] = [{ tick: 0, order: 0, data: text(3, label || channel.sample || channel.patch) }]
    const gates = parts[i]!
    // Program, pan and pitch affect every voice on the MIDI channel.
    if (gates.length && out !== 9 && !outputs.some((other, j) => j !== i && other === out && parts[j]!.length)) {
      if (project) {
        const program = programFor(channel, choices?.[i])
        if (program !== undefined) events.push({ tick: 0, order: 0, data: [0xc0 | out, program] })
        const pan = clamp(channel.pan ?? 0, -1, 1)
        events.push({ tick: 0, order: 0, data: [0xb0 | out, 10, 64 + Math.round(pan * (pan < 0 ? 64 : 63))] })
      }
      pitchBends(events, gates, out, tickAt)
    }
    for (const { note, start, end } of gates) {
      events.push({ tick: start, order: 4, data: [0x90 | out, note.midi, clamp(Math.round(note.velocity * 127), 1, 127)] })
      events.push({ tick: end, order: 1, data: [0x80 | out, note.midi, 0] })
    }
    tracks.push(track(events))
  })
  return Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, DIVISION >> 8, DIVISION & 255, ...tracks.flat()])
}
