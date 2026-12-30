import { produce } from 'immer'
import { compileSong } from 'soundplan'
import { expect, it } from 'vitest'
import { usedSamples } from '../src/model/bundle'
import { kitOf } from '../src/model/kit'
import { defaults, dryTake, performanceRows, preparePerformance, TAKE_RATE, type Performance } from '../src/model/metal'
import { readMidi, writeMidi } from '../src/model/midi'
import { partScore } from '../src/model/notation'
import { blankSong, placedNotes, type Doc } from '../src/model/song'
import { findProblems } from '../src/model/validate'

const empty: Doc = { title: 'Test', song: { ...blankSong(), channels: [] }, instruments: {}, conditions: [] }
const add = (p: Performance, at = 0, doc = empty, target?: number) => {
  const plan = preparePerformance(doc, p, at, target)
  const name = 'instrument-' + Object.keys(doc.instruments).length
  return produce(doc, (d) => void plan.write(d, name, plan.roots.map((root) => ({ root, min: 0, file: name + '-' + root + '.wav' }))))
}
const grip = { ...defaults('guitar', 12), rake: 1 }

it('writes directional string attacks over a bar line, one release and a single editable amp rack', () => {
  const doc = add(grip, 45)
  const notes = placedNotes(doc.song, 0)
  expect(notes.map((n) => [n.start, n.midi, n.start + n.length])).toEqual([[45, 40, 57], [46, 47, 57], [47, 52, 57]])
  expect(notes[2]!.velocity).toBeLessThan(notes[0]!.velocity)
  expect(notes[1]!.fx?.damping).toBe(grip.mute)
  expect(doc.song.channels[0]!.inserts?.map((i) => i.type)).toContain('highGain')
  expect(usedSamples(doc).size).toBe(3)
  expect(findProblems(doc)).toEqual([])
  const part = partScore(doc, 0, { signature: 0, choice: doc.notation!.staves![0]! })
  expect([part.kind, part.tuning?.id, part.outside]).toEqual(['guitar', 'dropD', 0])
  const back = add({ ...grip, direction: 'up' }, 58, doc, 0)
  expect(placedNotes(back.song, 0).slice(-3).map((n) => n.midi)).toEqual([52, 47, 40])
  expect(back.song.channels[0]!.inserts).toEqual(doc.song.channels[0]!.inserts)
  expect(usedSamples(back).size).toBe(6)
})

it('keeps earlier repeats intact and rejects collisions, short gates and invalid frets', () => {
  const doc = add(grip)
  const repeated = produce(doc, (d) => { const refs = d.song.channels[0]!.patterns; refs.push(refs[0]!) })
  const next = add(grip, 72, repeated, 0)
  expect(placedNotes(next.song, 0).map((n) => n.start)).toEqual([0, 1, 2, 48, 49, 50, 72, 73, 74])
  expect(() => add(grip, 48, repeated, 0)).toThrow(/already/)
  expect(() => add(grip, 42, repeated, 0)).toThrow(/pattern/)
  expect(() => add(grip, 760)).toThrow(/song/)
  expect(() => performanceRows({ ...grip, frets: '24 x 70' })).toThrow(/fret/)
  expect(() => performanceRows({ ...grip, frets: 'x x' })).toThrow(/string/)
  expect(() => performanceRows({ ...grip, length: 2 })).toThrow(/rake/)
  expect(() => performanceRows({ ...grip, rake: 0, frets: '7 0' })).toThrow(/same pitch/)
})

it('models individual dry sounds with independent pick, harmonic, pressure and drum controls', () => {
  for (const [sound, root, changes] of [
    ['guitar', 40, { direction: 'up' }], ['lead', 69, { harmonic: 3 }], ['bass', 28, { mute: 0.75 }], ['kick', 36, { fundamental: 45 }],
  ] as const) {
    const p = defaults(sound, 12)
    const audio = dryTake(p, root, 0.6)
    expect(audio.length).toBe(TAKE_RATE * (sound === 'kick' ? 0.5 : 0.6))
    expect(audio.every((x) => Number.isFinite(x) && Math.abs(x) <= 1)).toBe(true)
    expect(audio.some((x) => Math.abs(x) > 0.05)).toBe(true)
    const alt = dryTake({ ...p, ...changes }, root, 0.6)
    expect(audio.some((x, i) => Math.abs(x - alt[i]!) > 0.001)).toBe(true)
  }
})

it('round-trips authored lead, bass and kick through the combined MIDI importer and exporter', () => {
  const lead = add({ ...defaults('lead', 12), rig: 'dry' }, 96)
  const bass = add(defaults('bass', 12), 12, lead)
  const doc = add(defaults('kick', 12), 12, bass)
  expect(findProblems(doc)).toEqual([])
  expect(kitOf(doc, doc.song.channels[2]!.sample)).toEqual({ 36: 'Kick' })
  const bent = produce(doc, (d) => {
    const channel = d.song.channels[0]!
    channel.pan = -0.5
    const pattern = d.song.patterns[channel.patterns.at(-1) as string]!
    pattern.notes[0]![4] = { pitchCurve: [[0, 0], [24, 300], [42, 0]] }
  })
  const back = readMidi(writeMidi(bent).buffer, 'roundtrip')
  expect(back.channels.map((c) => c.sample)).toEqual(['riff', 'picked', 'drumKit'])
  expect(back.channels[0]!.pan).toBeCloseTo(-0.5, 2)
  expect(compileSong(back).notes).toHaveLength(3)
  expect(Math.max(...placedNotes(back, 0)[0]!.fx!.pitchCurve!.map((pt) => pt[1]))).toBeCloseTo(300, 1)
})
