import { readFileSync, readdirSync } from 'node:fs'
import { produce } from 'immer'
import { compileSong } from 'soundplan'
import type { SongSource } from 'soundplan'
import { describe, expect, it } from 'vitest'
import { readFx, showFx } from '../src/model/fx-codes'
import {
  blankSong, blockAt, blocksOf, channelLabel, hueOf, joinBlocks, looksOf, makeUnique, mapNotes, midiName, placedNotes, plainSong, positionLabel, putNote,
  rescaleSteps, splitBlock, timingOf, usesOf, withLooks,
} from '../src/model/song'

const demos = readdirSync('public/demos').filter((f) => f.endsWith('.json') && !['index.json', 'ledger.json'].includes(f))
const demo = (file: string) => JSON.parse(readFileSync('public/demos/' + file, 'utf8')) as { song: SongSource }
const heard = (song: SongSource) =>
  compileSong(song).notes.map((n) => [n.channel, n.midi, Number(n.startSeconds.toFixed(6)), Number(n.velocity.toFixed(4))])

describe('notes', () => {
  it('writes into a new pattern and pads the channel up to it', () => {
    const song = produce(blankSong(), (d) => {
      putNote(d, 1, { step: 100, midi: 50, length: 6, velocity: 0.5 })
    })
    expect(blocksOf(song, 1).map((b) => [b.start, b.steps])).toEqual([[0, 96], [96, 48]])
    expect(placedNotes(song, 1).map((n) => [n.start, midiName(n.midi), n.velocity])).toEqual([[100, 'D3', 0.5]])
    expect(compileSong(song).notes[0]!.step).toBe(100)
  })
  it('replaces the same pitch at the same step, and shortens a note that would cross its pattern', () => {
    const song = produce(blankSong(), (d) => {
      putNote(d, 0, { step: 0, midi: 60, length: 4 })
      putNote(d, 0, { step: 0, midi: 60, length: 400 })
      putNote(d, 0, { step: 0, midi: 64, length: 4 })
    })
    expect(placedNotes(song, 0).map((n) => [n.midi, n.length])).toEqual([[64, 4], [60, 48]])
  })
  it('writes the sounding pitch into a transposed block', () => {
    const song = produce(blankSong(), (d) => {
      putNote(d, 0, { step: 0, midi: 60, length: 4 })
      const name = d.channels[0]!.patterns[0] as string
      d.channels[0]!.patterns.push({ name, transpose: 5 })
      putNote(d, 0, { step: 60, midi: 70, length: 4 })
    })
    expect(placedNotes(song, 0).map((n) => n.midi)).toEqual([60, 65, 65, 70])
    expect(usesOf(song, blocksOf(song, 0)[0]!.name)).toBe(2)
  })
  it('moves notes and reports their new keys', () => {
    let keys: string[] = []
    const song = produce(blankSong(), (d) => {
      const key = putNote(d, 0, { step: 4, midi: 60, length: 4 })!
      keys = mapNotes(d, new Set([key]), (n) => ({ ...n, step: n.step + 3, midi: n.midi + 1 }))
    })
    expect(placedNotes(song, 0).map((n) => [n.start, n.midi, n.key])).toEqual([[7, 61, keys[0]]])
  })
})

describe('blocks', () => {
  const file = demos.find((f) => f.includes('last-orange'))!
  const { song } = demo(file)
  it('splitting and joining keeps what is heard', () => {
    const channel = song.channels.findIndex((_, i) => blocksOf(song, i).length > 0)
    const block = blocksOf(song, channel).find((b) => b.steps > song.stepsPerBeat * 4)!
    // Cut where no note is sounding, since a cut ends the notes it crosses.
    const cut = Array.from({ length: block.steps - 1 }, (_, i) => i + 1).find((at) =>
      song.patterns[block.name]!.notes.every((n) => n[0] >= at || n[0] + n[2] <= at),
    )
    if (!cut) return
    const split = produce(song, (d) => void splitBlock(d, channel, block.start + cut))
    expect(blocksOf(split, channel)).toHaveLength(blocksOf(song, channel).length + 1)
    expect(heard(split)).toEqual(heard(song))
    const joined = produce(split, (d) => void joinBlocks(d, channel, block.order))
    expect(heard(joined)).toEqual(heard(song))
  })
  it('a unique copy leaves other uses alone', () => {
    const copy = produce(song, (d) => void makeUnique(d, 0, 0))
    expect(heard(copy)).toEqual(heard(song))
    expect(blockAt(copy, 0, 0)!.name).not.toBe(blockAt(song, 0, 0)!.name)
  })
})

it('a finer grid sounds the same, and a coarser one is refused when notes would move', () => {
  const song = produce(blankSong(), (d) => void putNote(d, 0, { step: 7, midi: 60, length: 5 }))
  const finer = produce(song, (d) => void rescaleSteps(d, 24))
  expect(heard(finer)).toEqual(heard(song))
  produce(song, (d) => void expect(rescaleSteps(d, 4)).toBe(false))
})

it('names positions in bars, beats and steps', () => {
  const timing = timingOf({ ...blankSong(), meter: [[0, 4, 4], [1, 3, 4]] })
  expect(positionLabel(timing, 0)).toBe('1.1.01')
  expect(positionLabel(timing, 48 + 36)).toBe('3.1.01')
})

it('effect codes survive a round trip', () => {
  for (const code of ['D25', 'R3', 'T2', 'B-200', 'S100', 'V30', 'W50', 'L60', 'E50', 'G', '@fingerNylon'])
    expect(showFx(readFx(code))).toBe(code)
  expect(() => readFx('R9')).toThrow()
  expect(() => readFx('X1')).toThrow()
  const curve = { pitchCurve: [[0, 0], [2, 50]] as [number, number][] }
  expect(readFx('P~ D10', curve)).toEqual({ ...curve, delay: 0.1 })
})

describe('bundled demos', () => {
  const files = new Set([...readdirSync('public/demos/audio'), ...readdirSync('public/bank')])
  it.each(demos)('%s compiles and has all of its audio', (file) => {
    const { song } = demo(file)
    compileSong(song, { conditions: [] })
    for (const layer of song.recording ?? [])
      for (const clip of layer.clips) for (const f of [clip.file, ...(clip.takes ?? []).map((t) => t.file)]) expect(files).toContain(f)
  })
})

describe('channel names and colours', () => {
  it('follow the channel, and stay out of the score', () => {
    const song = blankSong()
    const named = withLooks(song, [{ label: 'Lead', hue: 7 }])
    expect([channelLabel(named.channels[0], 0), hueOf(named, 0), hueOf(named, 1)]).toEqual(['Lead', 7, 1])
    expect(channelLabel(named.channels[1], 1)).toMatch(/ 2$/)
    const looks = looksOf(named)!
    expect(plainSong(named)).toEqual(song)
    expect(withLooks(plainSong(named), looks)).toEqual(named)
    expect(looksOf(song)).toBeUndefined()
    expect(compileSong(named).notes).toEqual(compileSong(song).notes)
  })
})
