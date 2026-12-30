// Everything that ships must open without a complaint.
import { createHash } from 'node:crypto'
import { compileSong } from 'soundplan'
import { projectTakes } from '../src/model/bundle'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { bankFiles, bankInstruments, decodePeaks, filesOf, loadBank, setPeaks, type DemoInfo } from '../src/model/files'
import type { Doc } from '../src/model/song'
import { soundGroups } from '../src/model/sounds'
import { findProblems } from '../src/model/validate'

const read = <T>(path: string) => JSON.parse(readFileSync('public/' + path, 'utf8')) as T
beforeAll(async () => {
  vi.stubGlobal('fetch', async (path: string) => new Response(readFileSync('public' + path)))
  await loadBank()
})
const demos = read<DemoInfo[]>('demos/index.json')

it('has a file and a ledger entry for every bundled sound', () => {
  const zones = Object.values(bankInstruments).flatMap((i) => i.zones?.map((z) => z.file) ?? [])
  expect(zones.length).toBeGreaterThan(400)
  const files = new Set(readdirSync('public/bank'))
  expect(zones.filter((f) => !files.has(f) || !bankFiles.has(f))).toEqual([])
  const named = new Set(read<{ file: string }[]>('demos/ledger.json').map((e) => e.file))
  expect(readdirSync('public/demos/audio').filter((f) => !named.has(f))).toEqual([])
})
it('puts every instrument in one group', () => {
  const names = soundGroups({}).flatMap(([, list]) => list)
  expect(names.toSorted()).toEqual(Object.keys(bankInstruments).toSorted())
})
describe.each(demos)('$title ($id)', ({ id }) => {
  it('opens', () => {
    const file = read<Doc & { peaks: Record<string, string> }>(`demos/${id}.json`)
    for (const [name, text] of Object.entries(file.peaks)) setPeaks(name, decodePeaks(text))
    const { problems, lost } = {
      problems: findProblems({ ...file, conditions: [] }).filter((p) => p.tone === 'danger').map((p) => `${p.title}. ${p.detail ?? ''}`),
      lost: [...filesOf(file.song, file.instruments)].filter((f) => !existsSync('public/bank/' + f) && !existsSync('public/demos/audio/' + f)),
    }
    expect(problems).toEqual([])
    expect(lost).toEqual([])
  })
})

it('ships the editable Finale before the mix, including its unused takes and kit', () => {
  const entries = demos.filter((d) => d.title.startsWith('Finale'))
  expect(entries.map((d) => d.title)).toEqual(['Finale', 'Finale, original mix'])
  const entry = entries[0]!
  const doc = read<Doc & { peaks: Record<string, string> }>(`demos/${entry.id}.json`)
  expect(doc.song.recording).toBeUndefined()
  expect(doc.kits?.['Foundry Kit']?.[36]).toBe('Kick')
  expect(doc.notation?.staves?.[1]?.tuning).toBe('dropD')
  const score = compileSong(doc.song)
  expect(score.notes).toHaveLength(2372)
  expect(score.lengthSeconds).toBeCloseTo(130.8)
  expect(entry).toMatchObject({ channels: 14, bars: 54, layers: 0, notes: score.notes.length })
  const credits = new Map(read<{ file: string; sha256: string }[]>('demos/ledger.json').map((r) => [r.file, r.sha256]))
  for (const [file, text] of Object.entries(doc.peaks)) {
    setPeaks(file, decodePeaks(text))
    expect(createHash('sha256').update(readFileSync('public/demos/audio/' + file)).digest('hex')).toBe(credits.get(file))
  }
  expect(projectTakes(doc)).toEqual(new Set(Object.keys(doc.peaks)))
  expect(projectTakes(doc).size).toBe(282)
})
