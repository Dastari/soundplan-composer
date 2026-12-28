import { produce } from 'immer'
import { compileSong, type SongSource } from 'soundplan'
import { describe, expect, it } from 'vitest'
import { clipEnd, repeatClip, slipClip, splitClip, trimEnd, trimStart, type Clip } from '../src/model/clips'
import { blankSong, blocksOf, placeBlock, putNote, timingOf } from '../src/model/song'
import { addInsert, moveInsert, removeInsert, setInsert, type StripDraft } from '../src/model/strip'

const layout = (song: SongSource, channel = 0) => blocksOf(song, channel).map((b) => [b.name.startsWith('rest-') ? '-' : b.name, b.start, b.steps])
describe('placing blocks', () => {
  // Four beats of twelve steps to a bar. One pattern at bar 1 and one at bar 3.
  const base = produce(blankSong(), (d) => {
    for (const [name, midi] of [['a', 60], ['b', 64]] as const) d.patterns[name] = { steps: 48, notes: [[0, midi === 60 ? 'C4' : 'E4', 12]] }
    d.patterns['rest-1'] = { steps: 48, notes: [] }
    d.channels[0]!.patterns = ['a', 'rest-1', 'b']
  })
  const put = (from: number, step: number, copy = false, channel = 0) => {
    let at: number | undefined
    const song = produce(base, (d) => void (at = placeBlock(d, { channel: 0, order: from }, channel, step, copy)))
    compileSong(song)
    return { song, at }
  }
  it('moves into silence and leaves silence behind', () => {
    const { song, at } = put(0, 48)
    expect(layout(song)).toEqual([['-', 0, 48], ['a', 48, 48], ['b', 96, 48]])
    expect(at).toBe(1)
  })
  it('copies past the end and pads the way there', () => {
    const { song, at } = put(0, 240, true)
    expect(layout(song)).toEqual([['a', 0, 48], ['-', 48, 48], ['b', 96, 48], ['-', 144, 96], ['a', 240, 48]])
    expect(at).toBe(4)
  })
  it('trades places with a block it is dropped on', () => {
    const { song } = put(2, 0)
    expect(layout(song).slice(0, 2)).toEqual([['b', 0, 48], ['a', 48, 48]])
  })
  it('moves to another channel', () => {
    const { song, at } = put(2, 96, false, 1)
    expect(layout(song)).toEqual([['a', 0, 48]])
    expect(layout(song, 1)).toEqual([['-', 0, 96], ['b', 96, 48]])
    expect(at).toBe(1)
  })
})

describe('insert chains', () => {
  it('keeps automation on the insert it was drawn for', () => {
    const strip: StripDraft = {}
    for (const type of ['eq', 'filter', 'compressor'] as const) addInsert(strip, type)
    strip.automation = { volume: [[0, 1]], '1.hz': [[0, 500]], '2.threshold': [[0, -20]] }
    moveInsert(strip, 1, 0)
    expect(strip.inserts!.map((i) => i.type)).toEqual(['filter', 'eq', 'compressor'])
    expect(Object.keys(strip.automation).sort()).toEqual(['0.hz', '2.threshold', 'volume'])
    removeInsert(strip, 1)
    expect(Object.keys(strip.automation).sort()).toEqual(['0.hz', '1.threshold', 'volume'])
    setInsert(strip, 0, 'hz', undefined)
    expect(Object.keys(strip.automation).sort()).toEqual(['1.threshold', 'volume'])
  })
})

describe('clips', () => {
  // 100 BPM and 12 steps to a beat: 0.05 s a step, 2.4 s a bar.
  const timing = timingOf(blankSong())
  const clip = (): Clip => ({ step: 48, file: 'a.wav', frames: 48000 * 4.8, offset: 0.5, join: 0.1, takes: [{ file: 'b.wav', offset: 0.7 }] })
  it('trims the start without moving the audio on the score', () => {
    const c = produce(clip(), (d) => trimStart(d, timing, 60))
    expect(c).toMatchObject({ step: 60, offset: 1.1, takes: [{ offset: 1.3 }] })
    expect(c.frames).toBe(48000 * 4.2)
    expect(clipEnd(c, timing)).toBeCloseTo(144, 3)
    // The file starts half a second before the clip. There is nothing before that.
    expect(produce(clip(), (d) => trimStart(d, timing, 0)).step).toBeCloseTo(38, 3)
  })
  it('stops the end at the end of the file', () => {
    expect(produce(clip(), (d) => trimEnd(d, timing, 96)).frames).toBe(48000 * 2.4)
    expect(produce(clip(), (d) => trimEnd(d, timing, 700, 6)).frames).toBe(48000 * 5.5)
  })
  it('never asks for more lead-in than the file has', () => {
    expect(produce(clip(), (d) => slipClip(d, 0.04)).join).toBe(0.04)
    expect(produce(clip(), (d) => slipClip(d, 0))).not.toHaveProperty('join')
  })
  it('splits into two clips that play as one', () => {
    const layer = produce({ name: 'l', floor: 1, quantize: 'bar' as const, fadeBeats: 1, clips: [clip()] }, (d) => void splitClip(d, 0, timing, 100))
    const [a, b] = layer.clips
    expect(a!.frames + b!.frames).toBe(48000 * 4.8)
    expect(b!.offset).toBeCloseTo(0.5 + 2.6, 5)
    expect(b).not.toHaveProperty('join')
    expect(b!.takes![0]!.offset).toBeCloseTo(0.7 + 2.6, 5)
  })
  it('repeats on the next bar line', () => {
    let at: number | undefined
    const layer = produce({ name: 'l', floor: 1, quantize: 'bar' as const, fadeBeats: 1, clips: [clip()] }, (d) => void (at = repeatClip(d, 0, timing)))
    expect(layer.clips.map((c) => c.step)).toEqual([48, 144])
    expect(at).toBe(1)
  })
})
it('keeps a score playable after a note is written by hand', () => {
  const song = produce(blankSong(), (d) => void putNote(d, 2, { step: 0, midi: 60, length: 12 }))
  expect(compileSong(song).notes).toHaveLength(1)
})
