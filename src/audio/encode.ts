// Finished audio as files. MP3 is LAME and Ogg is libvorbis, both compiled to WebAssembly.
import type { WavFormat } from './render'
import { encodeWav } from './render'

export type Format = WavFormat | 'mp3' | 'ogg'
export const FORMATS: Record<Format, { label: string; extension: string; type: string }> = {
  pcm24: { label: 'WAV, 24-bit', extension: 'wav', type: 'audio/wav' },
  pcm16: { label: 'WAV, 16-bit', extension: 'wav', type: 'audio/wav' },
  float32: { label: 'WAV, 32-bit float', extension: 'wav', type: 'audio/wav' },
  mp3: { label: 'MP3', extension: 'mp3', type: 'audio/mpeg' },
  ogg: { label: 'Ogg Vorbis', extension: 'ogg', type: 'audio/ogg' },
}
export const BITRATES = [320, 256, 192, 160, 128] as const
export type Bitrate = (typeof BITRATES)[number]
export interface EncodeOptions {
  format: Format
  /** Constant rate for MP3. Ogg uses the nearest quality. */
  bitrate?: Bitrate
  title?: string
  bpm?: number
  signal?: AbortSignal
}

/** An ID3v2.3 tag, so players show a title. */
export function id3(frames: Record<string, string>): Uint8Array<ArrayBuffer> {
  const parts = Object.entries(frames).map(([id, value]) => {
    // UTF-16 with a byte-order mark: version 2.3 has no UTF-8.
    const text = new Uint8Array(3 + value.length * 2)
    text.set([1, 0xff, 0xfe])
    for (let i = 0; i < value.length; i++) new DataView(text.buffer).setUint16(3 + i * 2, value.charCodeAt(i), true)
    const frame = new Uint8Array(10 + text.length)
    frame.set([...id].map((c) => c.charCodeAt(0)))
    new DataView(frame.buffer).setUint32(4, text.length)
    frame.set(text, 10)
    return frame
  })
  const size = parts.reduce((sum, p) => sum + p.length, 0)
  const tag = new Uint8Array(10 + size)
  // Seven bits to a byte, so the size never looks like an MPEG sync.
  tag.set([0x49, 0x44, 0x33, 3, 0, 0, (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127])
  let at = 10
  for (const part of parts) {
    tag.set(part, at)
    at += part.length
  }
  return tag
}

const QUALITY: Record<Bitrate, number> = { 320: 9, 256: 8, 192: 6, 160: 5, 128: 4 }
export async function encodeAudio(channels: readonly Float32Array[], options: EncodeOptions, rate = 48000): Promise<Blob> {
  const { format, bitrate = 256, title, bpm, signal } = options
  if (format !== 'mp3' && format !== 'ogg') return encodeWav(channels, format, rate)
  const { createMp3Encoder, createOggEncoder } = await import('wasm-media-encoders')
  const pair = [channels[0]!, channels[1] ?? channels[0]!]
  const parts: Uint8Array<ArrayBuffer>[] = []
  if (format === 'mp3' && (title || bpm)) parts.push(id3({ ...(title ? { TIT2: title } : {}), ...(bpm ? { TBPM: String(Math.round(bpm)) } : {}) }))
  const encoder = format === 'mp3' ? await createMp3Encoder() : await createOggEncoder()
  if (format === 'mp3') (encoder as Awaited<ReturnType<typeof createMp3Encoder>>).configure({ sampleRate: rate, channels: 2, bitrate })
  else (encoder as Awaited<ReturnType<typeof createOggEncoder>>).configure({ sampleRate: rate, channels: 2, vbrQuality: QUALITY[bitrate] })
  // The encoder reuses its output buffer, so each piece is copied out.
  const keep = (data: Uint8Array) => void (data.length && parts.push(new Uint8Array(data)))
  const block = rate
  for (let at = 0; at < pair[0]!.length; at += block) {
    keep(encoder.encode(pair.map((c) => c.subarray(at, at + block))))
    // Encoding holds the page. Let it breathe every ten seconds of audio.
    if ((at / block) % 10 === 9) {
      await new Promise((r) => setTimeout(r))
      signal?.throwIfAborted()
    }
  }
  keep(encoder.finalize())
  return new Blob(parts, { type: FORMATS[format].type })
}

/** Bring a render to a loudness target, as far as the peak ceiling allows. Returns the gain in decibels. */
export function gainFor({ integrated, truePeak }: { integrated: number; truePeak: number }, target: number, ceiling = -1) {
  if (!Number.isFinite(integrated)) return 0
  return Math.min(target - integrated, ceiling - truePeak)
}
export function applyGain(channels: readonly Float32Array[], db: number) {
  const gain = 10 ** (db / 20)
  for (const c of channels) for (let i = 0; i < c.length; i++) c[i]! *= gain
}
