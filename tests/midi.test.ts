import { readFileSync } from 'node:fs'
import { compileSong } from 'soundplan'
import type { SongNote, SongSource } from 'soundplan'
import { expect, it } from 'vitest'
import { readMidi, writeMidi } from '../src/model/midi'
import { blankSong, type Doc } from '../src/model/song'

const read = (id: string) => (JSON.parse(readFileSync(`public/demos/${id}.json`, 'utf8')) as { song: SongSource }).song
it.each(['orchard-last-orange', 'orchard-fight-crossing', 'soundplan-01-theme-piano'])('%s survives a trip through MIDI', (id) => {
  const song = read(id)
  const back = readMidi(writeMidi(song).buffer, 'copy', { stepsPerBeat: 96 })
  // MIDI joins two notes of one pitch on one channel, so compare starts and pitches.
  const list = (s: SongSource) =>
    compileSong({ ...s, swing: 0 }).notes.map((n) => [n.midi, Math.round(n.startSeconds * 20) / 20] as const).sort((a, b) => a[1] - b[1] || a[0] - b[0])
  const [a, b] = [list(song), list(back)]
  expect(Math.abs(a.length - b.length)).toBeLessThanOrEqual(a.length * 0.01)
  expect(b.at(-1)![1]).toBeCloseTo(a.at(-1)![1], 0)
  expect(compileSong(back).lengthSeconds).toBeGreaterThanOrEqual(a.at(-1)![1])
})
it('rejects other files', () => expect(() => readMidi(new ArrayBuffer(40), 'x')).toThrow('not a MIDI file'))

it('carries the key and its changes, and doubts a lone C major', () => {
  const song = read('soundplan-01-theme-piano')
  const keys = [[4, 7, false], [8, 3, true]] as const
  const trip = (more: object) => readMidi(writeMidi({ ...song, markers: undefined, ...more } as SongSource).buffer, 'copy').keys
  const markers = { tonic: 9, minor: true, entryBar: 0, phraseBars: 4, exit: 'calm' }
  expect(trip({ markers, keys })).toEqual([[0, 9, true], ...keys])
  expect(trip({ keys })).toEqual(keys)
  expect(trip({ keys: [[0, 0, false]] })).toBeUndefined()
  expect(trip({})).toBeUndefined()
})

/** Decode the channel messages of one exported track without relying on the MIDI importer. */
function messages(bytes: Uint8Array, track = 1) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let at = 14
  for (let i = 0; i < track; i++) at += 8 + view.getUint32(at + 4)
  const end = at + 8 + view.getUint32(at + 4)
  at += 8
  const variable = () => {
    let value = 0
    for (;;) {
      if (at >= end) throw Error('Incomplete variable-length quantity')
      const byte = bytes[at++]!
      value = value * 128 + (byte & 127)
      if (byte < 128) return value
    }
  }
  let tick = 0
  const result: number[][] = []
  while (at < end) {
    tick += variable()
    const status = bytes[at++]!
    if (status === 0xff) {
      at++
      const size = variable()
      at += size
    } else if ((status >> 4) === 0xc) result.push([tick, status, bytes[at++]!])
    else result.push([tick, status, bytes[at++]!, bytes[at++]!])
  }
  return result
}
const line = (notes: SongNote[], sample = 'riff'): SongSource => ({
  ...blankSong(), loopBars: 1,
  channels: [{ sample, patch: 'pluck', vol: 1, pan: 0, patterns: ['a'] }],
  patterns: { a: { steps: 48, notes } },
})

it('preserves the ending rest through tempo and meter changes without stretching the note', () => {
  const source: SongSource = {
    ...line([[0, 'E2', 12]]), loopBars: 3, tempo: [[0, 120], [48, 90]], meter: [[1, 3, 4]],
  }
  const bytes = writeMidi(source)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = 22 + view.getUint32(18)
  // Six silent quarter notes follow the last conductor event, at 960 ticks per quarter.
  expect([...bytes.slice(end - 5, end)]).toEqual([0xad, 0, 0xff, 0x2f, 0])
  const copy = readMidi(bytes.buffer, 'copy', { stepsPerBeat: 12 })
  expect(copy.loopBars).toBe(3)
  const compiled = compileSong(copy)
  expect(compiled.lengthSeconds).toBeCloseTo(6, 5)
  expect(compiled.notes).toHaveLength(1)
  expect(compiled.notes[0]?.durationSeconds).toBeCloseTo(0.5, 5)
})

it('sets one bend range, samples the curve, and centres the wheel between adjoining notes', () => {
  const events = messages(writeMidi(line([
    [0, 'C4', 12, 1, { pitchCurve: [[0, -400], [12, 400]] }],
    [12, 'D4', 12, 1, { pitchCurve: [[0, 50]] }],
    [24, 'G4', 12],
  ])))
  expect(events.slice(0, 6)).toEqual([[101, 0], [100, 0], [6, 4], [38, 0], [101, 127], [100, 127]].map((pair) => [0, 0xb0, ...pair]))
  expect(events.slice(6, 8)).toEqual([[0, 0xe0, 0, 0], [0, 0x90, 60, 127]])
  expect(events.some(([at]) => at! > 0 && at! < 480)).toBe(true)
  expect(events).toContainEqual([959, 0xe0, 127, 127])
  expect(events.filter(([t]) => t === 960)).toEqual([[960, 0x80, 60, 0], [960, 0xe0, 0, 64], [960, 0xe0, 0, 72], [960, 0x90, 62, 127]])
  expect(events.filter(([t]) => t === 1920).slice(0, 2)).toEqual([[1920, 0x80, 62, 0], [1920, 0xe0, 0, 64]])
})
it('keeps the compiled hold and the timing of its jump', () => {
  const events = messages(writeMidi(line([[0, 'A4', 12, 1, { pitchCurve: [[0, -50, 'hold'], [6, 100]] }]])))
  const wheel = events.filter(([, status]) => status === 0xe0)
  expect(wheel.slice(0, 2)).toEqual([[0, 0xe0, 0, 48], [480, 0xe0, 0, 48]])
  expect(wheel.slice(-2)).toEqual([[486, 0xe0, 0, 96], [960, 0xe0, 0, 64]])
  expect(wheel.length).toBeGreaterThan(4)
})
it('follows tempo changes inside a pitch curve', () => {
  const song = line([[12, 'C4', 12, 1, { pitchCurve: [[0, -200], [12, 200]] }]])
  const events = messages(writeMidi({ ...song, tempo: [[0, 100], [18, 50]] }))
  expect(events).toContainEqual([1440, 0xe0, 0, 64])
  expect(events).toContainEqual([1919, 0xe0, 127, 127])
})
it('leaves all overlapping notes straight, including notes nested under a long gate', () => {
  const fx = { pitchCurve: [[0, -100]] as const }
  const events = messages(writeMidi(line([
    [0, 'G3', 24, 1, fx], [2, 'B3', 2, 1, fx], [5, 'C4', 2, 1, fx], [24, 'D4', 4, 1, fx],
  ])))
  expect(events.filter(([, status]) => status === 0xe0)).toEqual([[1920, 0xe0, 0, 32], [2240, 0xe0, 0, 64]])
})
it('sends no controllers to drums, reused output channels or unbent parts', () => {
  const rows: SongNote[] = [[0, 'C2', 12, 1, { pitchCurve: [[0, 300]] }]]
  const kit = line(rows, 'drumKit')
  const song = line(rows)
  const many = { ...song, channels: Array.from({ length: 16 }, () => song.channels[0]!) }
  const plain = writeMidi(line([[0, 'C2', 12, 1]]))
  expect(messages(writeMidi(kit))).toEqual([[0, 0x99, 36, 127], [960, 0x89, 36, 0]])
  expect(messages(plain)).toEqual([[0, 0x90, 36, 127], [960, 0x80, 36, 0]])
  const shared = writeMidi(many)
  expect(messages(shared, 1)).toEqual(messages(plain))
  expect(messages(shared, 16)).toEqual(messages(plain))
})

it('uses authored staves and amps for arbitrary bank names and restores the initial pan', () => {
  const song = line([[0, 'E2', 12, 1, { pitchCurve: [[0, -350], [6, 0]] }]], 'Take 42')
  const source = song.channels[0]!
  const doc: Doc = {
    title: 'Parts', conditions: [], instruments: {},
    song: { ...song, channels: [
      { ...source, pan: -1, inserts: [{ type: 'amp', drive: 4 }] },
      { ...source, pan: 1, inserts: [{ type: 'highGain', drive: 20 }] },
      source, source, source,
    ] },
    notation: { staves: [
      { staff: 'guitar' }, { staff: 'guitar' }, { staff: 'bassGuitar' }, { staff: 'guitar' }, { staff: 'guitar', midiProgram: 0 },
    ] },
  }
  const midi = writeMidi(doc)
  expect(messages(midi).slice(0, 2)).toEqual([[0, 0xc0, 29], [0, 0xb0, 10, 0]])
  expect(messages(midi, 2).slice(0, 2)).toEqual([[0, 0xc1, 30], [0, 0xb1, 10, 127]])
  expect(messages(midi, 3).slice(0, 2)).toEqual([[0, 0xc2, 34], [0, 0xb2, 10, 64]])
  expect(messages(midi, 4)[0]).toEqual([0, 0xc3, 27])
  expect(messages(midi, 5)[0]).toEqual([0, 0xc4, 0])
  // All sensitivity, wheel, key and reset messages are unchanged.
  expect(messages(midi).slice(2)).toEqual(messages(writeMidi(song)))
  const back = readMidi(midi.buffer, 'parts')
  expect(back.channels.map((c) => c.sample)).toEqual(['riff', 'riff', 'picked', 'riff', 'grand'])
  expect(back.channels.map((c) => c.pan)).toEqual([-1, 1, 0, 0, 0])
})

it('keeps custom kits, percussion staves and reused outputs clear of channel-wide setup', () => {
  const song = line([[0, 'C2', 12, 1, { pitchCurve: [[0, 80]] }]], 'riff')
  const source = song.channels[0]!
  const channels = Array.from({ length: 16 }, () => source)
  channels[1] = { ...source, sample: 'Pads' }
  const doc: Doc = {
    title: 'Kits', conditions: [], song: { ...song, channels },
    instruments: { Pads: { attack: 0, release: 0.1, zones: [] } }, kits: { Pads: { 36: 'Kick' } },
    notation: { staves: [null, null, { staff: 'drums' }] },
  }
  const midi = writeMidi(doc)
  for (const track of [1, 16]) expect(messages(midi, track)).toEqual([[0, 0x90, 36, 127], [960, 0x80, 36, 0]])
  for (const track of [2, 3]) expect(messages(midi, track)).toEqual([[0, 0x99, 36, 127], [960, 0x89, 36, 0]])
  expect(messages(midi, 10)[0]).toEqual([0, 0xca, 30])
  expect(messages(writeMidi(song, [], () => true))).toEqual(messages(midi, 2))
})
