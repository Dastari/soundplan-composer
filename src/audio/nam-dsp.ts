import { NAM_BLOCK_FRAMES, NamProcessor } from 'soundplan/nam'

export interface AmpTake {
  model: Uint8Array<ArrayBuffer>
  rate: number
  channels: Float32Array<ArrayBuffer>[]
  trim: number
}

export type AmpMessage =
  | { progress: number }
  | { error: string }
  | { channels: AmpTake['channels']; peak: number }

/** The browser decodes the DI at the capture rate. Soundplan validates the full model in the worker. */
export function captureRate(model: Uint8Array) {
  let rate: number
  try {
    rate = JSON.parse(new TextDecoder().decode(model)).sample_rate ?? 48000
  } catch {
    throw Error('Choose a valid .nam model.')
  }
  if (!Number.isInteger(rate) || rate < 8000 || rate > 192000) throw Error('Invalid model sample rate.')
  return rate
}

/** Process each side in its own amp, preserving the model state across blocks. */
export function reamp(module: WebAssembly.Module, take: AmpTake, progress: (fraction: number) => void) {
  const { channels, model, rate, trim } = take
  const length = channels[0]?.length
  if (!length || channels.length > 2 || channels.some((c) => c.length !== length)) throw Error('Choose a mono or stereo take.')
  if (!Number.isFinite(trim) || trim < -90 || trim > 36) throw Error('Invalid output gain.')
  const gain = 10 ** (trim / 20)
  let peak = 0
  for (const [index, channel] of channels.entries()) {
    const amp = new NamProcessor(module, model, rate)
    for (let at = 0; at < length; at += NAM_BLOCK_FRAMES) {
      const block = channel.subarray(at, at + NAM_BLOCK_FRAMES)
      amp.process(block)
      for (let i = 0; i < block.length; i++) {
        block[i]! *= gain
        peak = Math.max(peak, Math.abs(block[i]!))
      }
      if (at % (NAM_BLOCK_FRAMES * 32) === 0) progress((index + at / length) / channels.length)
    }
  }
  if (!Number.isFinite(peak)) throw Error('The model returned invalid audio.')
  if (peak >= 1) throw Error('Output would clip. Lower the output gain by at least ' + Math.ceil(20 * Math.log10(peak) + 1) + ' dB.')
  return peak
}
