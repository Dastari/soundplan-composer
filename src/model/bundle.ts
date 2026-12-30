// Projects as files: a score with the instruments and audio it needs.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import { SampleBank } from 'soundplan'
import type { InstrumentMap, SongSource } from 'soundplan'
import { assetOf, bankFiles, bankInstruments, peaksOf, site, urlOf } from './files'
import { compile, looksOf, plainSong, slug, withLooks, type Doc, type Look } from './song'

/** The instruments a score plays, with the ones their aliases and releases lead to. */
export function usedInstruments(doc: Doc): InstrumentMap {
  const all: InstrumentMap = { ...bankInstruments, ...doc.instruments }
  const used: InstrumentMap = {}
  const take = (name: string | undefined) => {
    const entry = name === undefined ? undefined : all[name]
    if (!name || !entry || used[name]) return
    used[name] = entry
    take(entry.alias)
    for (const zone of entry.zones ?? []) take(zone.releaseSample?.instrument)
    if (name === 'grand') take('keyOff')
  }
  for (const channel of doc.song.channels) take(channel.sample)
  for (const pattern of Object.values(doc.song.patterns)) for (const note of pattern.notes) take(note[4]?.sample)
  return used
}
/** The samples the notes select. Zones that no note reaches stay out. */
export function usedSamples(doc: Doc): Set<string> {
  const { song, error } = compile(doc.song, doc.conditions)
  if (!song) throw Error(error)
  return new SampleBank({ ...bankInstruments, ...doc.instruments }).files(song)
}
/** The editor keeps every custom zone, even those no current note selects.
 * Include local imports and takes the demo supplied with a waveform. Old
 * playback bundles can refer to takes they never supplied. */
export function projectTakes(doc: Doc): Set<string> {
  const files = new Set<string>()
  for (const instrument of Object.values(doc.instruments))
    for (const zone of instrument.zones ?? []) if (assetOf(zone.file) || peaksOf(zone.file)) files.add(zone.file)
  return files
}
const usedPhrases = (song: SongSource) =>
  new Set([
    ...(song.recording ?? []).flatMap((l) => l.clips.flatMap((c) => [c.file, ...(c.takes ?? []).map((t) => t.file)])),
    ...Object.values(song.stingers ?? {}).map((s) => s.file),
  ])

/** Keep only the zones whose samples travel along. */
export function trimInstruments(map: InstrumentMap, files: ReadonlySet<string>): InstrumentMap {
  return Object.fromEntries(
    Object.entries(map).flatMap(([name, def]) => {
      if (def.alias) return [[name, def]]
      const zones = def.zones?.filter((z) => files.has(z.file)) ?? []
      return zones.length ? [[name, { ...def, zones }]] : []
    }),
  )
}

async function read(file: string) {
  const response = await fetch(urlOf(file))
  if (!response.ok) throw Error('Missing audio file ' + file)
  return new Uint8Array(await response.arrayBuffer())
}
async function readAll(files: Iterable<string>, progress?: (done: number, total: number) => void) {
  const list = [...files]
  const out: Record<string, Uint8Array> = {}
  const queue = [...list]
  let done = 0
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        out[file] = await read(file)
        progress?.(++done, list.length)
      }
    }),
  )
  return out
}
/** Author and licence of every bundled file. Imported audio has no entry. */
async function ledgerFor(files: ReadonlySet<string>) {
  const lists = (await Promise.all(['bank/ledger.json', 'demos/ledger.json'].map(async (p) => (await fetch(site(p))).json()))) as { file: string }[][]
  const known = lists.flat().filter((x) => files.has(x.file))
  const names = new Set(known.map((x) => x.file))
  return [...known, ...[...files].filter((f) => !names.has(f)).map((file) => ({ file, licence: 'Imported by the author of this project' }))]
}

export interface BundleOptions {
  samples: boolean
  /** With samples, include imported instrument takes for later edits. Defaults to true. */
  includeUnusedTakes?: boolean
  recordings: boolean
  /** One download with an index, for packedSamples(). */
  packed: boolean
  progress?: (done: number, total: number) => void
}
export async function writeBundle(doc: Doc, options: BundleOptions): Promise<Blob> {
  const name = slug(doc.song.name || doc.title)
  const samples = options.samples ? usedSamples(doc) : new Set<string>()
  if (options.samples && options.includeUnusedTakes !== false) for (const file of projectTakes(doc)) samples.add(file)
  const phrases = options.recordings ? usedPhrases(doc.song) : new Set<string>()
  const data = await readAll(new Set([...samples, ...phrases]), options.progress)
  const text = (value: unknown, space?: number) => strToU8(JSON.stringify(value, null, space) + '\n')
  const zip: Zippable = {
    [`${name}.song.json`]: text(plainSong(doc.song), 1),
    'project.json': text({ format: 'soundplan-composer', version: 1, title: doc.title, conditions: doc.conditions, instruments: doc.instruments, ...(doc.kits ? { kits: doc.kits } : {}), ...(doc.notation ? { notation: doc.notation } : {}), ...(looksOf(doc.song) ? { looks: looksOf(doc.song) } : {}), score: `${name}.song.json` }, 1),
  }
  if (options.samples) zip['instruments.json'] = text(trimInstruments(usedInstruments(doc), samples), 1)
  if (samples.size + phrases.size) zip['ledger.json'] = text(await ledgerFor(new Set([...samples, ...phrases])), 1)
  if (options.packed && samples.size) {
    const index: Record<string, [number, number]> = {}
    let at = 0
    for (const file of samples) {
      index[file] = [at, data[file]!.length]
      at += data[file]!.length
    }
    const bin = new Uint8Array(at)
    for (const file of samples) bin.set(data[file]!, index[file]![0])
    zip['samples.bin'] = [bin, { level: 0 }]
    zip['index.json'] = text(index)
  } else for (const file of samples) zip['samples/' + file] = [data[file]!, { level: 0 }]
  for (const file of phrases) zip['phrases/' + file] = [data[file]!, { level: 0 }]
  return new Blob([zipSync(zip) as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
}

export interface Imported {
  doc: Doc
  audio: { file: string; data: Uint8Array<ArrayBuffer> }[]
}
const isSong = (value: unknown): value is SongSource =>
  !!value && typeof value === 'object' && 'channels' in value && 'patterns' in value && 'stepsPerBeat' in value

/** A bare score, a tracker file with its instruments, or a project saved here. */
export function readJson(value: unknown, fallback: string): Doc {
  const file = value as { title?: string; song?: unknown; instruments?: InstrumentMap; conditions?: string[]; kits?: Doc['kits']; notation?: Doc['notation'] }
  const song = isSong(value) ? value : file?.song
  if (!isSong(song)) throw Error('This JSON file is not a Soundplan score')
  const instruments = isSong(value) ? {} : (file.instruments ?? {})
  return { title: (isSong(value) ? undefined : file.title) ?? (song.name || fallback), song, instruments, conditions: file.conditions ?? [], ...(file.kits ? { kits: file.kits } : {}), ...(file.notation ? { notation: file.notation } : {}) }
}
export function readBundle(bytes: Uint8Array): Imported {
  const files = unzipSync(bytes)
  const parse = (path: string) => (files[path] ? (JSON.parse(strFromU8(files[path])) as unknown) : undefined)
  const project = parse('project.json') as { title?: string; conditions?: string[]; instruments?: InstrumentMap; kits?: Doc['kits']; notation?: Doc['notation']; looks?: (Look | null)[]; score?: string } | undefined
  const score = project?.score ?? Object.keys(files).find((f) => f.endsWith('.song.json')) ?? Object.keys(files).find((f) => f.endsWith('.json') && isSong(parse(f)))
  const song = score && parse(score)
  if (!isSong(song)) throw Error('The archive has no Soundplan score')
  const inside = (parse('instruments.json') ?? {}) as InstrumentMap
  const audio: Imported['audio'] = []
  const take = (file: string, data: Uint8Array) => {
    if (!bankFiles.has(file)) audio.push({ file, data: new Uint8Array(data) })
  }
  for (const [path, data] of Object.entries(files)) if (/\.(wav|mp3|flac|opus|ogg|m4a|aac)$/i.test(path)) take(path.split('/').at(-1)!, data)
  const index = parse('index.json') as Record<string, [number, number]> | undefined
  if (index && files['samples.bin']) for (const [file, [at, length]] of Object.entries(index)) take(file, files['samples.bin'].subarray(at, at + length))
  // Instruments the bundled bank already has stay with the bank.
  const own = project?.instruments ?? Object.fromEntries(Object.entries(inside).filter(([name]) => !bankInstruments[name]))
  return { doc: { title: project?.title ?? song.name, song: withLooks(song, project?.looks), instruments: own, conditions: project?.conditions ?? [], ...(project?.kits ? { kits: project.kits } : {}), ...(project?.notation ? { notation: project.notation } : {}) }, audio }
}
