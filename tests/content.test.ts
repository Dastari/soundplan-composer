// Everything that ships must open without a complaint.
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
