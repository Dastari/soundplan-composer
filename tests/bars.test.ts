import { readFileSync } from 'node:fs'
import { produce } from 'immer'
import { compileSong } from 'soundplan'
import type { SongSource } from 'soundplan'
import { expect, it } from 'vitest'
import { deleteBars, insertBars } from '../src/model/bars'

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
