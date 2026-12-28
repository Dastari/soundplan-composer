// Lines that bend or hold, wherever they are drawn, cut or typed.
import { produce } from 'immer'
import { compileSong, type SongSource } from 'soundplan'
import { describe, expect, it } from 'vitest'
import { deleteBars, insertBars, resizeSong } from '../src/model/bars'
import { readFx, showFx } from '../src/model/fx-codes'
import { addResponse, freshInsert, nameOf, paramsOf, responseOf, INSERTS } from '../src/model/inserts'
import { bend, bendThrough, between, traced } from '../src/model/shapes'
import { blankSong, type SongDraft } from '../src/model/song'
import { chooseInsert, type StripDraft } from '../src/model/strip'
import { songLanes, valueAt } from '../src/studio/lanes'

const make = (more: object = {}) => ({ ...blankSong(), loopBars: 8, ...more }) as unknown as SongSource
const bar = blankSong().stepsPerBeat * 4

describe('a bent line', () => {
  it('starts slowly with a positive bend and quickly with a negative one', () => {
    expect(bend(0, 0.25)).toBe(0.25)
    expect(bend(0.5, 0.5)).toBeLessThan(0.25)
    expect(bend(-0.5, 0.5)).toBeGreaterThan(0.75)
    for (const shape of [-1, -0.3, 0.3, 1]) expect([bend(shape, 0), bend(shape, 1)]).toEqual([0, 1])
  })
  it('takes the bend that passes through the handle', () => {
    for (const halfway of [0.1, 0.3, 0.5, 0.8]) expect(bend(bendThrough(halfway), 0.5)).toBeCloseTo(halfway, 1)
    expect(bendThrough(0.51)).toBe(0)
    expect([bendThrough(-3), bendThrough(3)]).toEqual([1, -1])
  })
  it('is drawn through its points, and steps where it holds', () => {
    expect(traced([[0, 1], [4, 2]])).toEqual([[0, 1], [4, 2]])
    expect(traced([[0, 1, 'hold'], [4, 2]])).toEqual([[0, 1], [4, 1], [4, 2]])
    const bent = traced([[0, 0, 0.5], [16, 1]])
    expect(bent).toHaveLength(17)
    expect(bent.every(([, v], i) => i === 0 || v > bent[i - 1]![1])).toBe(true)
    expect(between([0, 0, 0.5], [16, 1], 8)).toBeCloseTo(bend(0.5, 0.5))
  })
})

describe('lanes', () => {
  const song = make({
    intensity: [[0, 0, 0.5], [bar * 4, 3]],
    master: { inserts: [{ type: 'eq', shape: 'highShelf', hz: 8000, db: 0 }], automation: { '0.db': [[0, 0, 0.5], [bar * 2, 6, 'hold'], [bar * 4, -6]] } },
  })
  const lane = (id: string) => songLanes(song).find((l) => l.id === id)!
  it('show the master with its inserts', () => {
    expect(lane('master.0.db')).toMatchObject({ group: 'Master', label: 'High shelf: gain', shape: 'bent' })
    expect(lane('master.volume').points).toEqual([])
    const at = (step: number) => valueAt(lane('master.0.db'), song, step)
    expect(at(bar)).toBeCloseTo(6 * bend(0.5, 0.5))
    expect([at(bar * 3), at(bar * 4), at(bar * 6)]).toEqual([6, -6, -6])
  })
  it('write a master that Soundplan plays, and take it away again when nothing is left', () => {
    const volume = produce(make(), (d) => songLanes(make()).find((l) => l.id === 'master.volume')!.write(d as SongDraft, [[0, 1, -0.4], [bar, 0.5]]))
    expect(volume.master).toEqual({ automation: { volume: [[0, 1, -0.4], [bar, 0.5]] } })
    compileSong(volume)
    expect(produce(volume, (d) => songLanes(volume).find((l) => l.id === 'master.volume')!.write(d as SongDraft, [])).master).toBeUndefined()
  })
  it('keep a ramp of the intensity', () => {
    const next = produce(song, (d) => lane('intensity').write(d as SongDraft, [[0, 1], [bar, 1, 0], [bar * 3, 3]]))
    expect(next.intensity).toEqual([[0, 1], [bar, 1, 0], [bar * 3, 3]])
    expect(compileSong(next).intensity.map(([, level]) => level)).toEqual([1, 1, 2, 3])
  })
})

describe('bars', () => {
  const song = make({
    keys: [[2, 7, false], [6, 9, true]],
    master: { automation: { volume: [[0, 0, 0.6], [bar * 4, 1]] } },
  })
  const edit = (recipe: (s: SongDraft) => unknown) => {
    const next = produce(song, (d) => void recipe(d as SongDraft))
    compileSong(next)
    return next
  }
  it('carry the keys and the master along', () => {
    const longer = edit((s) => insertBars(s, 1, 2))
    expect(longer.keys).toEqual([[4, 7, false], [8, 9, true]])
    expect(longer.master!.automation!.volume).toEqual([[0, 0, 0.6], [bar * 6, 1]])
    // What was cut out no longer changes key, but its last key still holds after it.
    expect(edit((s) => deleteBars(s, 1, 4)).keys).toEqual([[1, 7, false], [3, 9, true]])
    expect(edit((s) => resizeSong(s, 4)).keys).toEqual([[2, 7, false]])
  })
  it('cut a bent line where it stands, and leave its beginning as it was', () => {
    const [from, to] = edit((s) => resizeSong(s, 2)).master!.automation!.volume!
    expect(to![0]).toBe(bar * 2)
    expect(to![1]).toBeCloseTo(bend(0.6, 0.5), 3)
    expect(between(from!, to!, bar)).toBeCloseTo(bend(0.6, 0.25), 3)
  })
})

describe('effect codes', () => {
  it('read and write pan, mute and release beside the curves', () => {
    const fx = { pan: -0.4, damping: 0.6, releaseMs: 400, pitchCurve: [[0, -200, 0.5], [4, 0]] as const }
    expect(showFx(fx)).toBe('P-40 M60 F400 P~')
    expect(readFx('P-40 M60 F400 P~', fx)).toEqual(fx)
    expect(() => readFx('P120')).toThrow('Pan takes -100 to 100')
    expect(() => readFx('F2')).toThrow('Release takes 5 to 10000')
  })
})

describe('inserts', () => {
  const hz = Float32Array.of(50, 1000, 15000)
  const response = (insert: object) => [...responseOf([insert as never], hz)].map((v) => Math.round(v) + 0)
  it('draw shelves and the three filters as they sound', () => {
    expect(response({ type: 'eq', shape: 'lowShelf', hz: 500, db: 6 })).toEqual([6, expect.any(Number), 0])
    expect(response({ type: 'eq', shape: 'highShelf', hz: 5000, db: -6 })).toEqual([0, 0, -6])
    const [low, , high] = response({ type: 'filter', mode: 'highpass', hz: 1000, q: 0 })
    expect([low! < -40, high]).toEqual([true, 0])
    const [below, middle, above] = response({ type: 'filter', mode: 'bandpass', hz: 1000, q: 1 })
    expect([below! < -20, middle, above! < -15]).toEqual([true, 0, true])
    const flat = new Float32Array(3)
    addResponse(flat, hz, 'highshelf', 1000, 1, 0)
    expect([...flat].every((v) => Math.abs(v) < 1e-3)).toBe(true)
  })
  it('go by the name of what they do, and hide what does nothing', () => {
    const strip: StripDraft = { inserts: [{ ...freshInsert('eq') }, { ...freshInsert('filter') }] }
    chooseInsert(strip, 0, INSERTS.eq.choice!, 'lowShelf')
    chooseInsert(strip, 1, INSERTS.filter.choice!, 'bandpass')
    expect(strip.inserts!.map(nameOf)).toEqual(['Low shelf', 'Band-pass'])
    expect(paramsOf(strip.inserts![0]!).map((p) => p.key)).not.toContain('q')
    expect(paramsOf(strip.inserts![1]!).find((p) => p.key === 'q')!.label).toBe('Width')
    chooseInsert(strip, 0, INSERTS.eq.choice!, 'peak')
    expect(strip.inserts![0]).not.toHaveProperty('shape')
  })
  it('are all taken by Soundplan as they are added', () => {
    const inserts = (Object.keys(INSERTS) as (keyof typeof INSERTS)[]).map((type) => freshInsert(type))
    compileSong(make({ master: { inserts } }))
  })
})
