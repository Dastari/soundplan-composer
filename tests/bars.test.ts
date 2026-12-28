import { readdirSync, readFileSync } from 'node:fs'
import { produce } from 'immer'
import { compileSong } from 'soundplan'
import type { SongSource } from 'soundplan'
import { describe, expect, it } from 'vitest'
import { deleteBars, insertBars, resizeSong } from '../src/model/bars'

const read = (id: string) => (JSON.parse(readFileSync(`public/demos/${id}.json`, 'utf8')) as { song: SongSource }).song
const steps = (song: SongSource) => compileSong(song).notes.map((n) => [n.channel, n.step, n.midi])

it.each(['orchard-last-orange', 'soundplan-11-scifi-b-pulse', 'orchard-fight-crossing'])('%s: inserted bars delete again without a trace', (id) => {
  const song = read(id)
  const wider = produce(song, (d) => insertBars(d, 2, 3))
  const { barSteps } = compileSong(song)
  const at = barSteps[2]!
  const added = compileSong(wider).lengthSteps - compileSong(song).lengthSteps
  // Notes across the cut end there, so compare where each note starts.
  expect(steps(wider)).toEqual(steps(song).map(([c, s, m]) => [c, s! >= at ? s! + added : s, m]))
  const back = produce(wider, (d) => void deleteBars(d, 2, 5))
  expect(steps(back)).toEqual(steps(song))
  expect(back.sections).toEqual(song.sections)
  expect(back.loopBars).toBe(song.loopBars)
  expect(compileSong(back).lengthSeconds).toBeCloseTo(compileSong(song).lengthSeconds, 6)
})
it('refuses to delete every bar', () => {
  const song = read('orchard-last-orange')
  produce(song, (d) => void expect(deleteBars(d, 0, song.loopBars)).toBe(false))
})

describe('a shorter song', () => {
  const demos = readdirSync('public/demos').filter((f) => f.endsWith('.json') && !['index.json', 'ledger.json'].includes(f)).map((f) => f.slice(0, -5))
  it.each(demos)('%s: still plays the same up to its new end', (id) => {
    const song = read(id)
    for (const bars of new Set([1, Math.ceil(song.loopBars / 3), song.loopBars - 1].filter((b) => b > 0 && b < song.loopBars))) {
      const short = compileSong(produce(song, (d) => resizeSong(d, bars)))
      const full = compileSong(song)
      expect(short.lengthSteps).toBe(full.barSteps[bars])
      // A tempo ramp ends one step early at most, so the clock may differ by a hair.
      expect(Math.abs(short.lengthSeconds - full.secondsAt(short.lengthSteps))).toBeLessThan(0.02)
    }
  })
  it('ends a cut ramp at the value it had reached', () => {
    const song = produce(read('orchard-last-orange'), (d) => {
      d.channels[0]!.automation = { vol: [[0, 0], [d.stepsPerBeat * 16, 1]] }
      delete (d as { tempo?: unknown }).tempo
      resizeSong(d, 2)
    })
    expect(song.channels[0]!.automation!.vol).toEqual([[0, 0], [song.stepsPerBeat * 8, 0.5]])
  })
})
