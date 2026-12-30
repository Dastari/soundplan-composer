// Where audio comes from: the bundled bank, the bundled demos, or files imported into this browser.
import type { InstrumentMap } from 'soundplan'
import { create } from 'zustand'

export const PEAKS_PER_SECOND = 40
/** Loudest sample in each 25 ms, 0–255. */
export type Peaks = Uint8Array

export interface Asset {
  file: string
  blob: Blob
  name: string
  seconds: number
  peaks: Peaks
  added: number
}
export interface DemoInfo {
  id: string
  title: string
  group: string
  source: string
  bpm: number
  bars: number
  seconds: number
  notes: number
  channels: number
  layers: number
  sections: number
}

export let bankInstruments: InstrumentMap = {}
/** Bundled sample file names, including takes that no instrument selects. */
export const bankFiles = new Set<string>()
const assets = new Map<string, Asset & { url: string }>()
const peaks = new Map<string, Peaks>()
const lengths = new Map<string, number>()
// A saved copy of the kit may name the padded MP3s that shipped through 0.2.0.
// Identify the exact old take using the source recording in the bank ledger.
let drumAliases: Record<string, { file: string; gain: number }> = {}
const replacements = new Map<string, string>()

async function json<T>(path: string): Promise<T> {
  const response = await fetch(path)
  if (!response.ok) throw Error(`Could not load ${path}`)
  return response.json() as Promise<T>
}

/** Where a file of the site is served. The studio may live below the root, as it does on GitHub Pages. */
export const site = (path: string) => import.meta.env.BASE_URL + path

let bank: Promise<void> | undefined
export const loadBank = () =>
  (bank ??= (async () => {
    const [instruments, ledger, aliases] = await Promise.all([
      json<InstrumentMap>(site('bank/instruments.json')),
      json<{ file: string; seconds: number; previousFile?: string }[]>(site('bank/ledger.json')),
      json<typeof drumAliases>(site('bank/aliases.json')),
    ])
    drumAliases = aliases
    bankInstruments = instruments
    for (const { file, seconds, previousFile } of ledger) {
      if (previousFile) replacements.set(previousFile, file)
      bankFiles.add(file)
      lengths.set(file, seconds)
    }
  })())

/** Resolve missing bundled hits only. Projects that carry their own audio
 * keep both those bytes and any deliberate offsets, including Finale. */
export function restoreKitFiles(instruments: InstrumentMap) {
  for (const instrument of Object.values(instruments)) {
    for (const zone of instrument.zones ?? []) {
      const match = Object.hasOwn(drumAliases, zone.file) ? drumAliases[zone.file] : undefined
      if (match && !assets.has(zone.file)) {
        zone.file = match.file
        zone.gain = (zone.gain ?? 1) * match.gain
        continue
      }
      const file = replacements.get(zone.file)
      if (!file || assets.has(zone.file)) continue
      zone.file = file
      // Preserve the same entry point if the author trimmed the old priming frames.
      if (zone.offset) zone.offset = Math.max(0, zone.offset - 1105 / 44100)
    }
  }
}

export const loadDemos = () => json<DemoInfo[]>(site('demos/index.json'))

/** Counts changes to the imported files, for lists of them. */
export const useAssetVersion = create<number>(() => 0)
export const assetList = (): Asset[] => [...assets.values()].sort((a, b) => b.added - a.added)
export function forgetAsset(file: string) {
  const old = assets.get(file)
  if (!old) return
  URL.revokeObjectURL(old.url)
  assets.delete(file)
  useAssetVersion.setState((n) => n + 1, true)
}
export function addAsset(asset: Asset) {
  const old = assets.get(asset.file)
  if (old) URL.revokeObjectURL(old.url)
  assets.set(asset.file, { ...asset, url: URL.createObjectURL(asset.blob) })
  peaks.set(asset.file, asset.peaks)
  lengths.set(asset.file, asset.seconds)
  useAssetVersion.setState((n) => n + 1, true)
}
export const assetOf = (file: string): Asset | undefined => assets.get(file)
export const urlOf = (file: string) =>
  assets.get(file)?.url ?? site(bankFiles.has(file) ? 'bank/' : 'demos/audio/') + encodeURIComponent(file)

export const setPeaks = (file: string, value: Peaks) => void peaks.set(file, value)
export const peaksOf = (file: string) => peaks.get(file)
export const setSeconds = (file: string, value: number) => void lengths.set(file, value)
/** Length of a file once something has decoded it. */
export const secondsOf = (file: string) => lengths.get(file) ?? (peaks.has(file) ? peaks.get(file)!.length / PEAKS_PER_SECOND : undefined)

export function measurePeaks(buffer: AudioBuffer): Peaks {
  const size = buffer.sampleRate / PEAKS_PER_SECOND
  const out = new Uint8Array(Math.ceil(buffer.length / size))
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < out.length; i++) {
      let top = 0
      const end = Math.min(data.length, Math.floor((i + 1) * size))
      for (let k = Math.floor(i * size); k < end; k++) top = Math.max(top, Math.abs(data[k]!))
      out[i] = Math.max(out[i]!, Math.min(255, Math.round(top * 255)))
    }
  }
  return out
}
export const decodePeaks = (text: string): Peaks => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
export function encodePeaks(value: Peaks) {
  let text = ''
  for (let i = 0; i < value.length; i += 8192) text += String.fromCharCode(...value.subarray(i, i + 8192))
  return btoa(text)
}

/** Every audio file a document refers to. */
export function filesOf(song: import('soundplan').SongSource, instruments: InstrumentMap): Set<string> {
  const files = new Set<string>()
  for (const layer of song.recording ?? [])
    for (const clip of layer.clips) {
      files.add(clip.file)
      for (const take of clip.takes ?? []) files.add(take.file)
    }
  for (const sting of Object.values(song.stingers ?? {})) files.add(sting.file)
  for (const instrument of Object.values(instruments)) for (const zone of instrument.zones ?? []) files.add(zone.file)
  return files
}

// crypto.randomUUID needs a secure context, and a studio on a local network address is not one.
export const newId = () =>
  [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('')

export function save(name: string, data: Blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(data)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000)
}
