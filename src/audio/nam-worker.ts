import wasmUrl from 'soundplan/soundplan_dsp.wasm?url'
import { reamp, type AmpMessage, type AmpTake } from './nam-dsp'

const send = (message: AmpMessage) => self.postMessage(message, { transfer: 'channels' in message ? message.channels.map((c) => c.buffer) : [] })

self.onmessage = async ({ data }: MessageEvent<AmpTake>) => {
  try {
    const response = await fetch(wasmUrl)
    if (!response.ok) throw Error('Could not load the Soundplan amp processor.')
    const module = await WebAssembly.compile(await response.arrayBuffer())
    const peak = reamp(module, data, (progress) => send({ progress }))
    send({ channels: data.channels, peak })
  } catch (e) {
    send({ error: e instanceof Error ? e.message : String(e) })
  }
}
