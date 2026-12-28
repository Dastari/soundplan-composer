// Level, loudness and spectrum taps. They read the signal and never change it.

export class LevelTap {
  private readonly node: AnalyserNode
  private readonly data: Float32Array<ArrayBuffer>
  constructor(
    context: BaseAudioContext,
    private readonly source: AudioNode,
  ) {
    this.node = context.createAnalyser()
    this.node.fftSize = 1024
    this.data = new Float32Array(1024)
    source.connect(this.node)
  }
  /** Sample peak of the last 21 ms, linear. */
  read() {
    this.node.getFloatTimeDomainData(this.data)
    let top = 0
    for (const v of this.data) top = Math.max(top, Math.abs(v))
    return top
  }
  dispose() {
    try {
      this.source.disconnect(this.node)
    } catch {
      // Its deck is gone already.
    }
  }
}

export interface MasterReading {
  left: number
  right: number
  /** Loudness of the last 400 ms and the last 3 s, in LUFS. */
  momentary: number
  short: number
  /** -1 out of phase, 0 wide, 1 mono. */
  correlation: number
  /** Highest sample peak since playback started, in dBFS. */
  peak: number
}

export class MasterTap {
  readonly spectrum: AnalyserNode
  private readonly raw: [AnalyserNode, AnalyserNode]
  private readonly weighted: [AnalyserNode, AnalyserNode]
  private readonly a: Float32Array<ArrayBuffer>
  private readonly b: Float32Array<ArrayBuffer>
  private readonly energies: { at: number; power: number }[] = []
  private peak = 0
  constructor(
    private readonly context: BaseAudioContext,
    source: AudioNode,
  ) {
    const split = context.createChannelSplitter(2)
    const analyser = (size: number) => {
      const node = context.createAnalyser()
      node.fftSize = size
      return node
    }
    this.raw = [analyser(2048), analyser(2048)]
    this.weighted = [analyser(4096), analyser(4096)]
    this.a = new Float32Array(4096)
    this.b = new Float32Array(4096)
    source.connect(split)
    this.raw.forEach((node, i) => split.connect(node, i))
    // K-weighting of ITU-R BS.1770, with the native filters closest to its two stages.
    const shelf = context.createBiquadFilter()
    shelf.type = 'highshelf'
    shelf.frequency.value = 1681
    shelf.gain.value = 4
    const low = context.createBiquadFilter()
    low.type = 'highpass'
    low.frequency.value = 38
    low.Q.value = -6
    const splitWeighted = context.createChannelSplitter(2)
    source.connect(shelf).connect(low).connect(splitWeighted)
    this.weighted.forEach((node, i) => splitWeighted.connect(node, i))
    this.spectrum = analyser(4096)
    this.spectrum.smoothingTimeConstant = 0.78
    source.connect(this.spectrum)
  }
  reset() {
    this.peak = 0
    this.energies.length = 0
  }
  read(): MasterReading {
    const a = this.a.subarray(0, 2048)
    const b = this.b.subarray(0, 2048)
    this.raw[0].getFloatTimeDomainData(a)
    this.raw[1].getFloatTimeDomainData(b)
    let left = 0
    let right = 0
    let ab = 0
    let aa = 0
    let bb = 0
    for (let i = 0; i < a.length; i++) {
      const [x, y] = [a[i]!, b[i]!]
      left = Math.max(left, Math.abs(x))
      right = Math.max(right, Math.abs(y))
      ab += x * y
      aa += x * x
      bb += y * y
    }
    this.peak = Math.max(this.peak, left, right)
    this.weighted[0].getFloatTimeDomainData(this.a)
    this.weighted[1].getFloatTimeDomainData(this.b)
    let power = 0
    for (let i = 0; i < 4096; i++) power += this.a[i]! ** 2 + this.b[i]! ** 2
    const now = this.context.currentTime
    this.energies.push({ at: now, power: power / 4096 })
    while (this.energies[0] && this.energies[0].at < now - 3) this.energies.shift()
    const over = (seconds: number) => {
      const part = this.energies.filter((e) => e.at >= now - seconds)
      const mean = part.reduce((sum, e) => sum + e.power, 0) / Math.max(1, part.length)
      return mean > 1e-9 ? -0.691 + 10 * Math.log10(mean) : -Infinity
    }
    return {
      ...{ left, right, momentary: over(0.4), short: over(3) },
      correlation: aa * bb > 1e-12 ? ab / Math.sqrt(aa * bb) : 0,
      peak: this.peak > 0 ? 20 * Math.log10(this.peak) : -Infinity,
    }
  }
}
export const decibels = (gain: number) => (gain > 0 ? 20 * Math.log10(gain) : -Infinity)
