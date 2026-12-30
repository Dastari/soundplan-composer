import { strFromU8, unzipSync } from 'fflate'
import { SampleBank } from 'soundplan'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readBundle, writeBundle, type BundleOptions } from '../src/model/bundle'
import { addAsset, forgetAsset } from '../src/model/files'
import { blankSong, type Doc } from '../src/model/song'

const doc: Doc = {
  title: 'Session',
  conditions: [],
  song: {
    ...blankSong(),
    channels: [{ sample: 'Lead', patch: 'subtractive', vol: 1, patterns: ['solo'] }],
    patterns: { solo: { steps: 48, notes: [[0, 'D4', 12, 0.8, { take: 1 }]] } },
  },
  instruments: {
    Lead: {
      attack: 0.001, release: 0.2,
      zones: [
        { root: 60, min: 0, file: 'c.wav', offset: 0.013 },
        { root: 62, min: 0, file: 'd.wav' },
        { root: 62, min: 0, file: 'alternate.wav' },
        { root: 62, min: 0.9, file: 'loud.wav' },
        { root: 64, min: 0, file: 'missing.wav' },
      ],
    },
  },
}

const files = ['c.wav', 'd.wav', 'alternate.wav', 'loud.wav', 'unrelated.wav']
beforeAll(() => {
  const get = globalThis.fetch
  vi.stubGlobal('fetch', async (url: string) => url.endsWith('/ledger.json') ? Response.json([]) : get(url))
  files.forEach((file, i) => addAsset({ file, name: file, blob: new Blob([Uint8Array.of(i)]), peaks: new Uint8Array(), seconds: 1, added: 0 }))
})
afterAll(() => {
  files.forEach(forgetAsset)
  vi.unstubAllGlobals()
})

const bundle = async (options: Partial<BundleOptions>) => {
  const blob = await writeBundle(doc, { samples: true, packed: false, recordings: false, ...options })
  return new Uint8Array(await blob.arrayBuffer())
}

it.each([false, true])('keeps custom takes for future pitches, dynamics and alternate hits (packed %s)', async (packed) => {
  const bytes = await bundle({ packed })
  const imported = readBundle(bytes)
  const bank = new SampleBank(imported.doc.instruments)
  const files = new Map(imported.audio.map(({ file, data }) => [file, data[0]]))
  expect(files.size).toBe(4)
  expect(files.get(bank.zone('Lead', 60, 0.8).file)).toBe(0)
  expect(files.get(bank.zone('Lead', 62, 0.8, 1).file)).toBe(1)
  expect(files.get(bank.zone('Lead', 62, 0.8, 2).file)).toBe(2)
  expect(files.get(bank.zone('Lead', 62, 1).file)).toBe(3)
  expect(imported.doc.instruments).toEqual(doc.instruments)
  const ledger = JSON.parse(strFromU8(unzipSync(bytes)['ledger.json']!)) as { file: string }[]
  expect(ledger.map((e) => e.file).sort()).toEqual([...files.keys()].sort())
})

it('keeps playback-only and score-only exports small', async () => {
  const playback = readBundle(await bundle({ includeUnusedTakes: false }))
  expect(playback.audio.map((a) => a.file)).toEqual(['d.wav'])
  const score = readBundle(await bundle({ samples: false }))
  expect(score.audio).toEqual([])
})
