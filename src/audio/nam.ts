import { NAM_MAX_BYTES } from 'soundplan/nam'
import { encodeAudio } from './encode'
import { captureRate, type AmpMessage, type AmpTake } from './nam-dsp'

export type AmpFormat = 'pcm24' | 'mp3'

function processTake(take: AmpTake, signal: AbortSignal, progress: (value: number) => void) {
  const worker = new Worker(new URL('./nam-worker.ts', import.meta.url), { type: 'module' })
  return new Promise<Extract<AmpMessage, { peak: number }>>((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    worker.onerror = () => reject(Error('Could not start the Soundplan amp processor.'))
    worker.onmessage = ({ data }: MessageEvent<AmpMessage>) => {
      if ('error' in data) reject(Error(data.error))
      else if ('progress' in data) progress(data.progress)
      else resolve(data)
    }
    worker.postMessage(take, [take.model.buffer, ...take.channels.map((c) => c.buffer)])
  }).finally(() => worker.terminate())
}

export async function renderAmp(capture: File, input: File, trim: number, format: AmpFormat, signal: AbortSignal, progress: (value: number) => void) {
  if (!capture.size || capture.size > NAM_MAX_BYTES) throw Error('Choose a .nam model up to 1 MiB.')
  if (!input.size || input.size > 128 * 1024 * 1024) throw Error('Choose an audio file up to 128 MiB.')
  const model = new Uint8Array(await capture.arrayBuffer())
  const rate = captureRate(model)
  if (format === 'mp3' && ![32000, 44100, 48000].includes(rate)) throw Error('Use WAV for a model at ' + rate + ' Hz.')
  signal.throwIfAborted()
  const context = new OfflineAudioContext(1, 1, rate)
  const decoded = await context.decodeAudioData(await input.arrayBuffer())
  if (decoded.numberOfChannels > 2) throw Error('Choose a mono or stereo take.')
  if (decoded.length * decoded.numberOfChannels * 4 > 256 * 1024 * 1024) throw Error('Choose a shorter take, up to 256 MiB decoded.')
  signal.throwIfAborted()
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i).slice())
  const wet = await processTake({ model, rate, channels, trim }, signal, progress)
  signal.throwIfAborted()
  progress(1)
  const blob = await encodeAudio(wet.channels, { format, bitrate: 256, signal }, rate)
  return { blob, peak: wet.peak, rate, seconds: decoded.duration }
}
