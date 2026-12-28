import { readFileSync } from 'node:fs'
import { compileSong } from 'soundplan'
import type { SongSource } from 'soundplan'
import { expect, it } from 'vitest'
import { readMidi, writeMidi } from '../src/model/midi'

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
