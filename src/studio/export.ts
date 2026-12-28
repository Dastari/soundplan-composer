// The export job: what to render, ringing, how to encode it, and what came out.
import { zipSync } from 'fflate'
import { engine, useTransport } from '~/audio/engine'
import { applyGain, encodeAudio, FORMATS, gainFor, type Bitrate, type Format } from '~/audio/encode'
import { measure, render, ringing, type Loudness, type RenderOptions } from '~/audio/render'
import { bankInstruments } from '~/model/files'
import { barStart, channelLabel, slug, timingOf } from '~/model/song'
import { isHeard, renderingOf, studio, type Rendering } from './store'

export interface ExportSettings {
  what: 'mix' | 'stems'
  format: Format
  bitrate: Bitrate
  source: Rendering
  /** "song", "loop" or "section:<name>". */
  range: string
  passes: number
  tail: number
  /** Keep only a middle pass, with the tails of the one before it, so the file repeats without a gap. */
  seamless: boolean
  /** Null follows the score. */
  intensity: number | null
  /** LUFS, or null to leave the level alone. */
  loudness: number | null
  muted: boolean
}
export interface ExportResult {
  name: string
  blob: Blob
  seconds: number
  loudness: Loudness
}

export function rangeOf(range: string): { from: number; to: number; label: string } {
  const { doc, loop } = studio()
  const timing = timingOf(doc.song)
  const seconds = (from: number, to: number, label: string) => ({ from: timing.secondsAt(from), to: timing.secondsAt(to), label })
  if (range === 'loop' && loop) return seconds(loop.from, loop.to, 'loop')
  const section = range.startsWith('section:') ? doc.song.sections?.find((s) => s.name === range.slice(8)) : undefined
  if (section) return seconds(barStart(timing, section.entry), barStart(timing, section.exit), slug(section.name))
  return seconds(0, timing.lengthSteps, '')
}

export async function runExport(settings: ExportSettings, progress: (fraction: number, label: string) => void, signal: AbortSignal): Promise<ExportResult> {
  const { doc } = studio()
  const { song } = doc
  // With the mutes and solos, a soloed part is in the file whatever else was asked for, as it is in the studio.
  const heard = { ...studio(), source: settings.source }
  const source = settings.muted ? renderingOf(heard) : settings.source
  const { from, to, label } = rangeOf(settings.range)
  const { master, room } = useTransport.getState()
  const passes = settings.seamless ? 2 : settings.passes
  const base = [slug(doc.title), label].filter(Boolean).join('-')
  const { extension } = FORMATS[settings.format]
  // An offline render and live playback compete for the same cores.
  if (useTransport.getState().playing) engine.pause()
  const options: RenderOptions = {
    ...{ song, conditions: doc.conditions, map: { ...bankInstruments, ...doc.instruments }, source, from, to, passes, master, room, signal },
    ...{ tail: settings.seamless ? 0 : settings.tail, intensity: settings.intensity, limiter: true },
    ...(settings.muted
      ? {
          muted: {
            channels: song.channels.flatMap((_, i) => (isHeard(heard, 'channels', i) ? [] : [i])),
            layers: (song.recording ?? []).flatMap((_, i) => (isHeard(heard, 'layers', i) ? [] : [i])),
          },
        }
      : {}),
  }
  // The last cymbal rings to its end, in the mix and in every stem, so that all the files are as long.
  if (options.tail > 0) options.tail = Math.max(options.tail, await ringing(options))
  signal.throwIfAborted()
  const audio = async (more: Partial<RenderOptions>) => {
    const buffer = await render({ ...options, ...more })
    const start = settings.seamless ? Math.round((to - from) * buffer.sampleRate) : 0
    const end = settings.seamless ? start + Math.round((to - from) * buffer.sampleRate) : buffer.length
    return Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i).slice(start, end))
  }
  const encode = (data: readonly Float32Array[], title: string) => encodeAudio(data, { format: settings.format, bitrate: settings.bitrate, title, bpm: song.bpm, signal })

  if (settings.what === 'mix') {
    const data = await audio({ progress: (f) => progress(f * 0.85, 'Rendering') })
    progress(0.88, 'Measuring')
    await new Promise((r) => setTimeout(r))
    let loudness = measure(data)
    if (settings.loudness !== null) {
      const gain = gainFor(loudness, settings.loudness)
      applyGain(data, gain)
      loudness = { integrated: loudness.integrated + gain, truePeak: loudness.truePeak + gain }
    }
    progress(0.92, 'Encoding')
    const blob = await encode(data, doc.title)
    return { name: `${base}.${extension}`, blob, seconds: data[0]!.length / 48000, loudness }
  }

  const parts: { name: string; only: NonNullable<RenderOptions['only']> }[] = [
    ...(source === 'recording' ? [] : song.channels.flatMap((c, index) => (c.patterns.length ? [{ name: channelLabel(c, index), only: { kind: 'channel' as const, index } }] : []))),
    ...(source === 'notes' ? [] : (song.recording ?? []).map((l, index) => ({ name: l.name, only: { kind: 'layer' as const, index } }))),
  ].filter(({ only }) => !settings.muted || isHeard(heard, only.kind === 'channel' ? 'channels' : 'layers', only.index))
  if (!parts.length) throw Error('There is no part to render')
  const files = new Map<number, [name: string, data: Uint8Array]>()
  let sum: Float32Array[] | undefined
  // An offline context renders on a thread of its own, so a few parts at once finish sooner. More would hold too much audio.
  const queue = [...parts.entries()]
  const done = new Array<number>(parts.length).fill(0)
  const report = (i: number, f: number) => {
    done[i] = f
    progress(done.reduce((a, b) => a + b, 0) / parts.length, `${files.size} of ${parts.length} parts`)
  }
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [i, part] = next
      // Stems leave the limiter to the mix that uses them.
      const data = await audio({ only: part.only, limiter: false, progress: (f) => report(i, f * 0.9) })
      signal.throwIfAborted()
      if (!sum) sum = data.map((c) => c.slice())
      else data.forEach((c, k) => c.forEach((v, n) => void (sum![k]![n]! += v)))
      const blob = await encode(data, `${doc.title}, ${part.name}`)
      files.set(i, [`${String(i + 1).padStart(2, '0')}-${slug(part.name)}.${extension}`, new Uint8Array(await blob.arrayBuffer())])
      report(i, 1)
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) }, work))
  progress(1, 'Packing')
  await new Promise((r) => setTimeout(r))
  const packed = Object.fromEntries([...files].sort(([a], [b]) => a - b).map(([, [name, data]]) => [name, [data, { level: 0 }] as [Uint8Array, { level: 0 }]]))
  const blob = new Blob([zipSync(packed) as Uint8Array<ArrayBuffer>], { type: 'application/zip' })
  return { name: `${base}-stems.zip`, blob, seconds: sum![0]!.length / 48000, loudness: measure(sum!) }
}
