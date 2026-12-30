// Small Standard MIDI files, independent of the writer. All deltas are under 128 ticks.
import { compileSong } from 'soundplan'
import { expect, it } from 'vitest'
import { readMidi } from '../src/model/midi'
import { placedNotes } from '../src/model/song'

function file(...tracks: number[][]) {
  const chunks = tracks.flatMap((data) => {
    const size = data.length + 4
    return [77, 84, 114, 107, 0, 0, size >> 8, size & 255, ...data, 0, 255, 47, 0]
  })
  return Uint8Array.from([77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, tracks.length, 0, 96, ...chunks]).buffer
}

it('reads the lead range and running status, centres between gates and preserves a fresh bend at the same tick', () => {
  const s = readMidi(file([
    0, 0xc3, 29,
    0, 0xb3, 101, 0, 0, 100, 0, 0, 6, 4, 0, 38, 0, 0, 101, 127, 0, 100, 127, 0, 6, 12,
    0, 0xe3, 0, 32, 0, 0x93, 60, 100, 24, 0xe3, 0, 96,
    24, 0x83, 60, 0, 0, 0xe3, 0, 64, 0, 0, 80, 0, 0x93, 62, 100,
    48, 0x83, 62, 0, 0, 0xe3, 0, 64, 0, 0x93, 64, 100, 48, 0x83, 64, 0,
  ]), 'lead')
  expect(s.stepsPerBeat).toBe(96)
  expect(s.channels[0]!.sample).toBe('riff')
  expect(placedNotes(s, 0).map((n) => n.fx?.pitchCurve)).toEqual([[[0, -200], [23, -200], [24, 200]], [[0, 100]], undefined])
  expect(compileSong(s).notes).toHaveLength(3)
})

it('honours fine sensitivity, NRPN selection and controller reset during a note', () => {
  const s = readMidi(file([
    0, 0x90, 60, 100, 6, 0xe0, 0, 96,
    6, 0xb0, 101, 0, 0, 100, 0, 0, 6, 4, 0, 38, 50,
    6, 99, 0, 0, 98, 0, 0, 6, 12, 6, 121, 0,
    24, 0x80, 60, 0,
  ]), 'wheel')
  expect(placedNotes(s, 0)[0]!.fx?.pitchCurve).toEqual([[0, 0], [5, 0], [6, 100], [11, 100], [12, 225], [23, 225], [24, 0]])
})

it('retains fractional offsets on a requested grid and limits large bends to a playable octave', () => {
  const settings = [0, 0xb0, 101, 0, 0, 100, 0, 0, 6, 48]
  const notes = [0, 0x90, 60, 127, 1, 0xe0, 0, 0, 1, 127, 127, 94, 0x80, 60, 0]
  const s = readMidi(file(settings, notes), 'quick', { stepsPerBeat: 24 })
  expect(s.stepsPerBeat).toBe(24)
  expect(placedNotes(s, 0)[0]!.fx?.pitchCurve).toEqual([[0, 0], [0.25, -1200], [0.5, 1200]])
  expect(compileSong(s).notes).toHaveLength(1)
})

it('skips nested overlaps and keeps the next isolated gate expressive', () => {
  const s = readMidi(file([
    0, 0xe0, 0, 96, 0, 0x90, 60, 100, 12, 62, 100, 12, 62, 0, 12, 64, 100, 12, 64, 0,
    24, 60, 0, 0, 67, 100, 24, 67, 0,
  ]), 'overlap')
  expect(placedNotes(s, 0).map((n) => n.fx?.pitchCurve)).toEqual([undefined, undefined, undefined, [[0, 100]]])
})

it('leaves drums, patches without samples and channels shared by note tracks untouched', () => {
  const part = (channel: number, program: number) => [
    0, 0xc0 | channel, program, 0, 0xe0 | channel, 0, 96,
    0, 0x90 | channel, 60, 100, 48, 0x80 | channel, 60, 0,
  ]
  const song = readMidi(file(part(9, 0), part(1, 35), part(2, 29), part(2, 29)), 'shared')
  expect(song.stepsPerBeat).toBe(24)
  expect(compileSong(song).notes.map((n) => n.curves)).toEqual([undefined, undefined, undefined, undefined])
})

it('restores a bent guitar track without overriding a supplied piano program', () => {
  const instrument = (name: string, program: number[] = []) => {
    const label = [...new TextEncoder().encode(name)]
    const s = readMidi(file([
      0, 0xff, 3, label.length, ...label, ...program,
      0, 0xe0, 0, 80, 0, 0x90, 60, 100, 48, 0x80, 60, 0,
    ]), 'guitar')
    return s.channels[0]!.sample
  }
  expect(instrument('riff')).toBe('riff')
  expect(instrument('Foundry Riff DI')).toBe('riff')
  expect(instrument('Piano riff')).toBe('grand')
  expect(instrument('Foundry Riff DI', [0, 0xc0, 0])).toBe('grand')
})
