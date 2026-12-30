import { readFileSync } from 'node:fs'
import { produce } from 'immer'
import { compileSong } from 'soundplan'
import { expect, it } from 'vitest'
import { replaceSound, type Doc } from '../src/model/song'

const doc = JSON.parse(readFileSync('public/demos/soundplan-finale-foundry-29.json', 'utf8')) as Doc

it('changing either rhythm guitar, bass or lead replaces even notes with explicit articulations', () => {
  for (const i of [1, 2, 3, 4, 12]) {
    const next = produce(doc.song, (draft) => replaceSound(draft, i, { sample: 'grand' }))
    const score = compileSong(next)
    expect(score.channels[i]!.sample).toBe('grand')
    expect(score.notes).toHaveLength(2372)
    expect(score.notes.filter((n) => n.channel === i).every((n) => !n.effects?.sample)).toBe(true)
    expect(next.channels[i]!.inserts).toEqual(doc.song.channels[i]!.inserts)
  }
})

it('a part used by another channel keeps its original articulations and repeats', () => {
  const shared = produce(doc.song, (d) => { d.channels[2]!.patterns = [...d.channels[1]!.patterns] })
  const next = produce(shared, (draft) => replaceSound(draft, 1, { sample: 'grand' }))
  expect(next.channels[2]).toEqual(shared.channels[2])
  expect(next.patterns['Rhythm L']).toEqual(shared.patterns['Rhythm L'])
  expect(next.channels[1]!.patterns).not.toEqual(shared.channels[1]!.patterns)
})

it('copies keep alternate takes while a synth swap removes only incompatible sample effects', () => {
  const copy = produce(doc.song, (draft) => replaceSound(draft, 1, { sample: 'test-copy', copy: true }))
  const tones = compileSong(copy).notes.filter((n) => n.channel === 1).map((n) => n.effects?.sample)
  expect(tones).toContain('Foundry Hold')
  expect(tones).not.toContain('Foundry Down')
  const synth = produce(doc.song, (draft) => replaceSound(draft, 3, { patch: 'fm' }))
  const score = compileSong(synth)
  expect(score.channels[3]?.sample).toBeUndefined()
  expect(score.notes).toHaveLength(2372)
  expect(synth.channels[3]!.inserts).toEqual(doc.song.channels[3]!.inserts)
})
