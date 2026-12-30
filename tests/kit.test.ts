import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { produce } from 'immer'
import { compileSong, gaplessRange, type SongSource, type Zone } from 'soundplan'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { readBundle, writeBundle } from '../src/model/bundle'
import { BANKS, clearRow, DRUM_KIT, eraseSpan, growTo, kitOf, ownKit, padZones, putHit, settleNote, writePlayed, zonesFor, type Played, type Span } from '../src/model/kit'
import { addAsset, bankInstruments, forgetAsset, loadBank, restoreKitFiles, secondsOf } from '../src/model/files'
import { readMidi, writeMidi } from '../src/model/midi'
import { blankSong, placedNotes, type Doc, type SongDraft } from '../src/model/song'

beforeAll(async () => {
  vi.stubGlobal('fetch', async (path: string) => new Response(readFileSync('public' + path)))
  await loadBank()
})

// Four beats of twelve steps to a bar at 100 BPM, so a step is 0.05 s.
const doc = (song: SongSource): Doc => ({ song, conditions: [], instruments: {} }) as unknown as Doc
const kitSong = () => produce(blankSong(), (d) => void (d.channels[0] = { patch: 'subtractive', sample: DRUM_KIT, vol: 0.8, articulation: 'oneShot', patterns: [] }))
const whole: Span = { from: 0, to: 48 * 4, loops: false }
const heard = (song: SongSource, channel = 0) => placedNotes(song, channel).map((n) => [n.start, n.midi, n.length, n.fx?.delay ?? 0]).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!)
const play = (song: SongSource, notes: (Partial<Played> & { from: number })[], options: { grid?: number; span?: Span; drum?: boolean } = {}) => {
  const next = produce(song, (d) => {
    for (const note of notes) writePlayed(d as SongDraft, 0, { midi: 60, velocity: 0.8, seconds: 0.2, ...note }, { grid: 3, span: whole, drum: false, ...options })
  })
  compileSong(next)
  return next
}

describe('settling a played note', () => {
  const loop: Span = { from: 48, to: 96, loops: true }
  it.each([
    ['late', 13.4, 3, whole, 12, 0],
    ['early', 11, 3, whole, 12, 0],
    ['as played', 13.4, 0, whole, 13, 0.4],
    ['just before a step', 12.97, 0, whole, 13, 0],
    ['early for the top of a loop', 95.2, 3, loop, 48, 0],
  ] as const)('%s', (_, from, grid, span, step, delay) => expect(settleNote(from, grid, span)).toEqual({ step, delay }))
  it('drops a note for the bar after the last', () => expect(settleNote(191.5, 3, whole)).toBeNull())
})

describe('writing what was played', () => {
  it('keeps pitch, length and place', () => {
    const song = play(blankSong(), [{ from: 0.4, seconds: 0.6 }, { from: 12.3, midi: 64, seconds: 0.3 }])
    expect(heard(song)).toEqual([[0, 60, 12, 0], [12, 64, 6, 0]])
  })
  it('keeps the feel when nothing is quantised', () => {
    const song = play(blankSong(), [{ from: 5.25, seconds: 0.2 }], { grid: 0 })
    expect(heard(song)).toEqual([[5, 60, 4, 0.25]])
  })
  it('holds a note across bars', () => {
    const song = play(blankSong(), [{ from: 36, seconds: 3.6 }])
    expect(heard(song)).toEqual([[36, 60, 72, 0]])
  })
  it('holds a note across a pattern that is used elsewhere without changing the other place', () => {
    const base = produce(blankSong(), (d) => {
      d.patterns.riff = { steps: 48, notes: [[0, 'C4', 6]] }
      d.channels[0]!.patterns = ['riff', 'riff', 'riff']
    })
    const song = play(base, [{ from: 42, midi: 67, seconds: 0.6 }])
    expect(heard(song)).toEqual([[0, 60, 6, 0], [42, 67, 12, 0], [48, 60, 6, 0], [96, 60, 6, 0]])
  })
  it('stops a note at the end of the loop', () => {
    const song = play(blankSong(), [{ from: 36, seconds: 9 }], { span: { from: 0, to: 48, loops: true } })
    expect(heard(song)).toEqual([[36, 60, 12, 0]])
  })
})

describe('drums', () => {
  it('writes short hits and lets an open hat ring until the next hat', () => {
    const song = play(kitSong(), [{ from: 0, midi: 36 }, { from: 0, midi: 46 }, { from: 6, midi: 42 }, { from: 24, midi: 46 }], { drum: true })
    expect(heard(song)).toEqual([[0, 36, 3, 0], [0, 46, 6, 0], [6, 42, 3, 0], [24, 46, 12, 0]])
  })
  it('puts single hits in and clears one row of a bar', () => {
    const song = produce(kitSong(), (d) => {
      for (const step of [0, 12, 24, 48]) for (const midi of [36, 42]) putHit(d as SongDraft, 0, midi, step, 0.7)
      clearRow(d as SongDraft, 0, 42, 0, 48)
    })
    expect(heard(song).map(([step, midi]) => [step, midi])).toEqual([[0, 36], [12, 36], [24, 36], [48, 36], [48, 42]])
  })
  it('keeps the source length and priming metadata on every drum take', () => {
    const zones = bankInstruments[DRUM_KIT]!.zones!
    expect(new Set(zones.map((zone) => zone.root)).size).toBe(41)
    const files = new Set(zones.map((zone) => zone.file))
    expect(files.size).toBe(145)
    for (const file of files) {
      const data = readFileSync('public/bank/' + file)
      const hash = createHash('sha256').update(data).digest('hex')
      expect(file).toContain(hash.slice(0, 6))
      const range = gaplessRange(new Uint8Array(data).buffer)
      expect(range, file).not.toBeNull()
      expect(range!.frames / range!.rate, file).toBeCloseTo(secondsOf(file)!, 3)
    }
  })
  it('maps all retired hits once, preserving custom gains, offsets and any audio carried by a project', () => {
    const aliases: Record<string, { file: string; gain: number }> = JSON.parse(readFileSync('public/bank/aliases.json', 'utf8'))
    expect(Object.keys(aliases)).toHaveLength(23)
    for (const [file, target] of Object.entries(aliases)) {
      const pad = { file, root: 36, min: 0, gain: 0.65, offset: 0.012 }
      const zones = [{ ...pad }]
      const instruments = { custom: { attack: 0, release: 1, zones } }
      addAsset({ file, name: file, blob: new Blob(), seconds: 1, peaks: new Uint8Array(), added: 1 })
      try {
        restoreKitFiles(instruments)
        expect(zones[0]).toEqual(pad)
      } finally {
        forgetAsset(file)
      }
      restoreKitFiles(instruments)
      restoreKitFiles(instruments)
      expect(zones[0]).toEqual({ ...pad, file: target.file, gain: pad.gain * target.gain })
      expect(secondsOf(target.file)).toBeGreaterThan(0)
    }
  })
  it('restores copied kit pads by take, leaving carried audio and other kits alone', () => {
    const file = 'kit-snare-86-af4b83.mp3'
    const pad = { file, root: 41, min: 0.86, offset: 0.023 }
    const zones: Zone[] = [{ ...pad }, { ...pad, offset: 0.1 }, { ...pad, file: 'mine.mp3' }]
    const map = { custom: { attack: 0, release: 1, zones } }
    addAsset({ file, name: file, blob: new Blob(), seconds: 1, peaks: new Uint8Array(), added: 1 })
    try {
      restoreKitFiles(map)
      expect(zones[0]).toEqual(pad)
    } finally {
      forgetAsset(file)
    }
    restoreKitFiles(map)
    const last = padZones({}, DRUM_KIT, 38).at(-1)!
    expect(zones[0]).toEqual({ ...pad, file: last.file, offset: 0 })
    expect(zones[1]!.offset).toBeCloseTo(0.1 - 1105 / 44100)
    expect(zones[2]).toEqual({ ...pad, file: 'mine.mp3' })
  })
  it('names the bundled kit, and has a sound on every pad', () => {
    const names = kitOf(doc(kitSong()), DRUM_KIT)!
    for (const midi of BANKS.flat()) {
      expect(names[midi]).toBeTruthy()
      expect(padZones({}, DRUM_KIT, midi).some((z) => z.min === 0)).toBe(true)
    }
    expect(new Set(BANKS.flat()).size).toBe(32)
    expect(kitOf(doc(kitSong()), 'grand')).toBeNull()
  })
  it('copies the kit into the project once, and takes sounds from other instruments', async () => {
    const start = doc(kitSong())
    const { name, add } = ownKit(start, DRUM_KIT)
    const own = { ...start, song: produce(start.song, (d) => void (d.channels[0]!.sample = name)), instruments: add!.instruments, kits: add!.kits } as Doc
    own.kits![name]![36] = 'My kick'
    expect(ownKit(own, name)).toEqual({ name, add: null })
    expect(kitOf(own, name)![36]).toBe('My kick')
    expect(new Set(zonesFor({ midi: 38 }, 40, {}).map((z) => z.root))).toEqual(new Set([40]))
    const harp = zonesFor({ sample: 'harp' }, 50, {})
    expect(harp.length).toBeGreaterThan(0)
    expect(harp.every((z) => z.root === 50)).toBe(true)
    const bundle = await writeBundle(own, { samples: false, recordings: false, packed: false })
    expect(readBundle(new Uint8Array(await bundle.arrayBuffer())).doc.kits).toEqual(own.kits)
  })
  it('goes to MIDI channel 10 and comes back as the kit', () => {
    const song = produce(kitSong(), (d) => {
      for (const [step, midi] of [[0, 36], [12, 38], [24, 36], [36, 38], [0, 42], [6, 42]] as const) putHit(d as SongDraft, 0, midi, step, 0.8)
    })
    const back = readMidi(writeMidi(song).buffer, 'beat', { stepsPerBeat: 12 })
    expect(back.channels.map((c) => c.sample)).toEqual([DRUM_KIT])
    const list = (s: SongSource) => heard(s).map(([step, midi]) => `${step} ${midi}`).sort()
    expect(list(back)).toEqual(list(song))
  })
})

describe('replacing', () => {
  it('empties a stretch but not what this take wrote, nor the other uses of a pattern', () => {
    const base = produce(blankSong(), (d) => {
      d.patterns.riff = { steps: 48, notes: [[0, 'C4', 6], [12, 'E4', 6], [24, 'G4', 6]] }
      d.channels[0]!.patterns = ['riff', 'riff']
    })
    let gone = 0
    const song = produce(base, (d) => void (gone = eraseSpan(d as SongDraft, 0, 48, 64, new Set(['48 60']))))
    expect(gone).toBe(1)
    expect(heard(song).map(([step, midi]) => [step, midi])).toEqual([[0, 60], [12, 64], [24, 67], [48, 60], [72, 67]])
  })
  it('makes the song longer when a take reaches the end', () => {
    const base = blankSong()
    const bars = base.loopBars
    const at = (step: number) => produce(base, (d) => growTo(d as SongDraft, step)).loopBars
    expect(at(bars * 48 - 1)).toBe(bars)
    expect(at(bars * 48)).toBe(bars + 1)
    expect(at(bars * 48 + 100)).toBe(bars + 3)
  })
})

describe('rings and chokes', () => {
  it('lets the cymbals of the kit ring, and has one hat silence another', () => {
    for (const midi of [49, 51, 52, 53, 57, 59]) expect(padZones({}, DRUM_KIT, midi).every((z) => z.ring)).toBe(true)
    for (const midi of [42, 44, 46]) expect(padZones({}, DRUM_KIT, midi).every((z) => z.chokeGroup === 1)).toBe(true)
    for (const midi of [36, 38, 41]) expect(padZones({}, DRUM_KIT, midi).some((z) => z.ring || z.chokeGroup)).toBe(false)
    // A copy in a project, and a piece on another pad, keep them.
    const copy = ownKit(doc(kitSong()), DRUM_KIT)
    expect(copy.add!.instruments[copy.name]!.zones!.filter((z) => z.ring)).toHaveLength(padZones({}, DRUM_KIT, 49).length + [51, 52, 53, 57, 59, 81].reduce((n, midi) => n + padZones({}, DRUM_KIT, midi).length, 0))
    expect(zonesFor({ midi: 49 }, 60, {}).every((z) => z.ring && z.root === 60)).toBe(true)
  })
})

describe('the pitch wheel', () => {
  const sampled = produce(blankSong(), (d) => void (d.channels[0] = { patch: 'pluck', sample: 'grand', vol: 0.8, patterns: [] }))
  // A step is 0.05 s.
  const bend = [[0, 0], [0.1, 0], [0.2, 200], [5, 0]] as const
  const curve = (song: SongSource) => placedNotes(song, 0)[0]!.fx?.pitchCurve
  it('is written as the pitch curve of the note, as far as the note goes', () => {
    expect(curve(play(sampled, [{ from: 12, seconds: 0.4, bend }]))).toEqual([[0, 0], [2, 0], [4, 200]])
  })
  it('is left out where a synth cannot play it, and where nobody touched it', () => {
    const synth = produce(blankSong(), (d) => void (d.channels[0] = { patch: 'subtractive', vol: 0.8, patterns: [] }))
    expect(curve(play(synth, [{ from: 12, seconds: 0.4, bend }]))).toBeUndefined()
    expect(curve(play(sampled, [{ from: 12, seconds: 0.4, bend: [] }]))).toBeUndefined()
  })
})
