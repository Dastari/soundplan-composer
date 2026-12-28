// The studio's audio: one transport for the note tracker and the recorded layers.
//
// Notes go through Soundplan's own SampleBank, MusicMixer and MusicDeck, and recordings through its Player,
// so a score sounds here as it does in a game. The scheduler is the studio's. Soundplan's Sequencer plays a
// compiled song, and a composer has to hear edits, loop regions and mutes while the song runs.
import {
  compileSong, createReverbImpulse, humanizeNote, MusicMixer, noteWindow, Player, protectOutput, SampleBank, sampleZone,
} from 'soundplan'
import type { CompiledSong, InstrumentMap, MusicDeck, RowEffects, Section, SongChannel, SongNote, SongSource } from 'soundplan'
import { create } from 'zustand'
import peakUrl from '~/audio/peak-url'
import { bankInstruments, secondsOf, urlOf } from '~/model/files'
import { barAt, barStart, clamp, compile, midiName, timingOf } from '~/model/song'
import { isHeard, openDoc, renderingOf, setStudio, studio, useStudio, type Loop } from '~/studio/store'
import { LevelTap, MasterTap } from './meters'

export interface TransportState {
  playing: boolean
  /** Samples still to load before playback starts, or while it runs. */
  loading: { done: number; total: number } | null
  error: string | null
  /** Where playback starts next, in steps. */
  position: number
  /** Counts the moves by hand while stopped, so one to the same place still shows. */
  moves: number
  section: string | null
  queued: string | null
  /** Manual intensity, 0–1. */
  intensity: number
  /** Drive intensity from the score's conductor track. */
  conductor: boolean
  master: 'standard' | 'flat'
  room: number
  monitor: number
  limiter: 'oversampled' | 'soft ceiling' | null
  /** One file played by itself: whose Play button started it, the second it began at, and when on the audio clock. */
  file: { id: string; from: number; at: number } | null
}
export const useTransport = create<TransportState>(() => ({
  ...{ playing: false, loading: null, error: null, position: 0, moves: 0, section: null, queued: null, intensity: 1 },
  ...{ conductor: true, master: 'standard', room: 2.8, monitor: 1, limiter: null, file: null },
}))
const transport = useTransport.getState
const setTransport = useTransport.setState

/** A stretch of score on the audio clock. Loops and section changes start a new one. */
interface Span {
  at: number
  from: number
  to: number
  pass: number
}
const LOOKAHEAD = 0.28
const HIDDEN_LOOKAHEAD = 2.6 // A hidden tab only gets a timer once a second.
const START_WINDOW = 5
const LOOP = '__loop'
const DRY = ['drum', 'timpani', 'shortBasses', 'spiccato'] // Soundplan sends these to the hall at 35 %.
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Everything about a mix that an AudioParam cannot change. A new shape needs a new deck. */
const shapeOf = (song: CompiledSong) =>
  JSON.stringify([
    song.source.buses,
    song.channels.map((c, i) => {
      const def = song.source.channels[i]!
      return [
        ...[!!c.sample, DRY.includes(c.sample ?? ''), def.bus, def.parallel, !!def.layer],
        def.inserts?.map((x) => {
          if (x.type === 'filter') return [x.type, x.depth]
          if (x.type === 'room') return [x.type, x.size]
          if (x.type === 'tremolo') return [x.type, x.depth]
          if (x.type === 'saturation' || x.type === 'amp') return [x.type, x.drive]
          if (x.type === 'compressor') return [x.type, x.attack === undefined, x.release === undefined, x.knee === undefined]
          return x.type
        }),
        ...[c.sends.reverb > 0, c.sends.chorus > 0, c.sends.delay > 0, Object.keys(def.automation ?? {})],
        c.sample ? 0 : c.instrument.vibrato?.rateHz,
      ]
    }),
  ])

class Engine {
  context: AudioContext | undefined
  readonly map: InstrumentMap = {}
  master: MasterTap | undefined
  private bank!: SampleBank
  private mixer!: MusicMixer
  private auditions!: MusicMixer
  private mix!: GainNode
  private notes!: GainNode
  private recordings!: GainNode
  private monitor!: GainNode
  private starting: Promise<void> | undefined
  private bytes = new Map<string, Promise<ArrayBuffer>>()

  private compiled: CompiledSong | undefined
  private deck: MusicDeck | undefined
  private shape = ''
  private player: Player | undefined
  private playerScore: SongSource | undefined
  private playerKey = ''
  private spans: Span[] = []
  private cursor = 0
  private beginsAt = 0
  private endsAt = Infinity
  private jump: { at: number; section: Section; overlap: number } | undefined
  private level = 3
  private timer: ReturnType<typeof setInterval> | undefined
  private token = 0
  private startStep = 0
  /** Where a pause left the song, and where Stop still goes back to. */
  private paused: { at: number; start: number } | undefined
  /** Notes and recorded layers both run, so mutes and solos are enough to go from one to the other. */
  private both = false
  private channelTaps: LevelTap[] = []
  private layerTaps: LevelTap[] = []
  private held = new Map<string, { release: () => void }>()
  private refreshTimer: ReturnType<typeof setTimeout> | undefined
  private rebuildTimer: ReturnType<typeof setTimeout> | undefined
  private reloadTimer: ReturnType<typeof setTimeout> | undefined
  private adopting = false
  /** Notes heard while the record button is on. */

  constructor() {
    useStudio.subscribe((state, before) => {
      if (state.id !== before.id) {
        if (!this.adopting) this.stop(true)
        this.syncInstruments()
        this.bank?.retain([])
        setTransport({ position: 0, section: null, queued: null, error: null })
        return
      }
      if (state.doc.instruments !== before.doc.instruments) this.syncInstruments()
      if (state.channels !== before.channels || state.layers !== before.layers || state.source !== before.source) {
        this.applyMonitor()
        const { playing, loading } = transport()
        if ((playing || loading) && !this.both && renderingOf(state) !== renderingOf({ ...before, doc: state.doc })) this.restart()
      }
      const looped = state.loop !== before.loop || state.loopOn !== before.loopOn
      if (transport().playing && (state.doc !== before.doc || looped)) {
        clearTimeout(this.refreshTimer)
        this.refreshTimer = setTimeout(() => this.refresh(), 30)
      }
    })
  }

  syncInstruments() {
    for (const name of Object.keys(this.map)) delete this.map[name]
    Object.assign(this.map, bankInstruments, studio().doc.instruments)
  }
  /** Follow an alias to an instrument with zones. */
  instrument(name: string): InstrumentMap[string] | undefined {
    const entry = this.map[name]
    return entry?.alias ? this.map[entry.alias] : entry
  }

  /** Create the audio graph. Browsers only let it sound after a click or a key. */
  async start() {
    this.starting ??= (async () => {
      const context = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
      this.context = context
      this.monitor = context.createGain()
      this.monitor.gain.value = transport().monitor
      this.monitor.connect(context.destination)
      const guard = await protectOutput(context, this.monitor, new URL(peakUrl, location.href))
      setTransport({ limiter: guard.mode })
      this.mix = context.createGain()
      this.mix.connect(guard.input)
      this.master = new MasterTap(context, guard.input)
      this.notes = context.createGain()
      this.notes.connect(this.mix)
      this.recordings = context.createGain()
      this.recordings.connect(this.mix)
      this.syncInstruments()
      const read = (file: string) => {
        const known = this.bytes.get(file)
        this.bytes.delete(file)
        return known ?? this.fetch(file)
      }
      this.bank = new SampleBank(this.map, urlOf, read)
      this.buildMixer()
      // Auditions hold notes longer than the score does. Their own bank keeps them from trimming its samples.
      const hall = createReverbImpulse(context, 2.8)
      this.auditions = new MusicMixer(context, this.notes, new SampleBank(this.map, urlOf), hall)
    })().catch((error: unknown) => {
      this.starting = undefined
      throw error
    })
    await this.starting
    if (this.context!.state !== 'running') await this.context!.resume()
  }
  private buildMixer() {
    this.mixer?.dispose()
    this.mixer = new MusicMixer(this.context!, this.notes, this.bank, transport().room, transport().master)
  }
  private async fetch(file: string) {
    const response = await fetch(urlOf(file))
    if (!response.ok) throw Error('Missing sample ' + file)
    return response.arrayBuffer()
  }
  /** The bank decodes two files at a time. Download ahead of it, so a slow connection is not the limit. */
  private prefetch(files: readonly string[]) {
    const queue = files.filter((f) => !this.bank.ready(f) && !this.bytes.has(f))
    const next = () => {
      const file = queue.shift()
      if (!file) return
      const job = this.fetch(file)
      this.bytes.set(file, job)
      job.then(next, () => {
        this.bytes.delete(file)
        next()
      })
    }
    for (let i = 0; i < 8; i++) next()
  }

  // ---- Position ----------------------------------------------------------------------------------

  /** Seconds between scheduling a sound and hearing it. */
  get latency() {
    return this.context ? this.context.outputLatency || this.context.baseLatency || 0 : 0
  }
  private secondsAt(time: number) {
    const span = this.spans.findLast((s) => s.at <= time) ?? this.spans[0]
    return span ? clamp(span.from + Math.max(0, time - span.at), 0, span.to) : 0
  }
  /** Score position now being heard, in steps. */
  position(): number {
    if (!transport().playing || !this.compiled || !this.context) return transport().position
    return this.compiled.stepAt(this.secondsAt(this.context.currentTime - this.latency))
  }
  /** The song length and swing the running transport uses. */
  get song() {
    return this.compiled
  }

  private loopSpan(song: CompiledSong): Loop | null {
    const { section } = transport()
    if (section) {
      const found = song.source.sections?.find((s) => s.name === section)
      const back = found?.hold ?? (found?.repeat ? found.entry : undefined)
      return found && back !== undefined ? { from: song.barSteps[back]!, to: barStart(song, found.exit) } : null
    }
    const { loop, loopOn } = studio()
    if (!loopOn) return null
    if (!loop) return { from: 0, to: song.lengthSteps }
    if (this.rendering === 'notes')
      return { from: clamp(loop.from, 0, song.lengthSteps - 1), to: clamp(loop.to, 1, song.lengthSteps) }
    // Recordings repeat whole bars.
    const from = barAt(song, clamp(loop.from, 0, song.lengthSteps - 1))
    const end = barAt(song, clamp(loop.to - 1, 0, song.lengthSteps - 1)) + 1
    return { from: barStart(song, from), to: barStart(song, Math.max(from + 1, end)) }
  }
  /** Where a span from this second has to stop. */
  private spanEnd(song: CompiledSong, from: number) {
    const loop = this.loopSpan(song)
    if (loop && from < song.secondsAt(loop.to) - 1e-6) return song.secondsAt(loop.to)
    const { section } = transport()
    const found = section ? song.source.sections?.find((s) => s.name === section) : undefined
    return found ? song.secondsAt(barStart(song, found.exit)) : song.lengthSeconds
  }

  // ---- Transport ---------------------------------------------------------------------------------

  private compile(): CompiledSong | undefined {
    const { doc } = studio()
    const { song, error } = compile(doc.song, doc.conditions)
    if (!song) {
      setTransport({ error })
      return undefined
    }
    // A note for an instrument that is not there would stop the whole bank from loading.
    const has = (name: string | undefined) => name === undefined || !!this.instrument(name)?.zones?.length
    const known = song.channels.map((c) => has(c.sample))
    return song.notes.every((n) => known[n.channel] && has(n.effects?.sample))
      ? song
      : { ...song, notes: song.notes.filter((n) => known[n.channel] && has(n.effects?.sample)) }
  }
  private get rendering() {
    return this.both && studio().doc.song.recording?.length ? 'both' : renderingOf(studio())
  }

  /** Play, or pause. A paused song goes on from where it was held, in the same section. */
  async toggle() {
    const { playing, loading, position, section } = transport()
    if (playing || loading) return this.pause()
    const known = studio().doc.song.sections?.some((s) => s.name === section)
    await this.play(position, known ? section : null)
  }
  /** Play from a step, or a section from its start unless the step is inside it. */
  async play(from: number = transport().position, section: string | null = null) {
    const token = ++this.token
    this.halt()
    this.stopFile()
    this.both = renderingOf(studio()) === 'both'
    setTransport({ error: null, loading: { done: 0, total: 1 }, playing: false, section, queued: null, position: from })
    try {
      await this.start()
      const song = this.compile()
      if (!song || token !== this.token) return
      this.compiled = song
      const part = section ? song.source.sections?.find((s) => s.name === section) : undefined
      const inside = part && from >= song.barSteps[part.entry]! && from < barStart(song, part.exit)
      let step = part && !inside ? song.barSteps[part.entry]! : clamp(from, 0, song.lengthSteps)
      const loop = this.loopSpan(song)
      if (step >= song.lengthSteps - 1e-6) step = loop?.from ?? 0
      const seconds = song.secondsAt(step)
      const notes = this.rendering !== 'recording'
      await Promise.all([
        notes ? this.loadNotes(song, seconds, token) : undefined,
        this.rendering === 'notes' ? undefined : this.loadPlayer(song, seconds).then((p) => (this.player = p)),
      ])
      if (token !== this.token) return
      const context = this.context!
      const beat = song.secondsAt(step + song.beatAt(step)) - seconds
      const beats = Math.max(1, Math.round(barStart(song, barAt(song, step) + 1) - barStart(song, barAt(song, step))) / song.beatAt(step))
      const lead = studio().armed && studio().countIn ? beats * beat : 0
      const at = context.currentTime + 0.06 + lead
      for (let i = 0; i < beats && lead; i++) this.click(at - lead + i * beat, i === 0)
      this.startStep = this.paused?.at === from ? this.paused.start : step
      this.paused = undefined
      this.beginsAt = this.cursor = at
      this.endsAt = Infinity
      this.jump = undefined
      this.spans = [{ at, from: seconds, to: this.spanEnd(song, seconds), pass: 0 }]
      this.level = this.levelAt(song, step)
      if (notes) {
        this.newDeck(song, at)
        this.resume(song, seconds, at)
      }
      if (this.player) this.startPlayer(this.player, at, seconds)
      this.master?.reset()
      // Notes keep loading while they play. Recorded layers have what they need.
      setTransport({ playing: true, loading: notes ? transport().loading : null })
      this.timer = setInterval(() => this.tick(), 60)
      this.tick()
    } catch (error) {
      if (token !== this.token) return
      this.halt()
      setTransport({ playing: false, loading: null, error: error instanceof Error ? error.message : String(error) })
    }
  }
  /** Bring in what was not running, from the same place. */
  private restart() {
    const at = this.position()
    if (transport().playing) this.paused = { at, start: this.startStep }
    void this.play(at, transport().section)
  }
  /** Stop and go back to where playback began. Stopping twice goes back to the start. */
  stop(reset = false) {
    const { playing, loading, position: at } = transport()
    const position = reset ? 0 : playing ? this.startStep : (this.paused?.start ?? (loading ? at : 0))
    this.token++
    this.halt()
    this.paused = undefined
    // Stopped already, this moves the playhead by hand.
    setTransport((s) => ({ playing: false, loading: null, position, moves: playing || reset ? s.moves : s.moves + 1, section: null, queued: null }))
  }
  /** Hold the song where it is. */
  pause() {
    const { playing, loading } = transport()
    if (!playing && !loading) return
    const position = this.position()
    if (playing) this.paused = { at: position, start: this.startStep }
    this.token++
    this.halt()
    setTransport({ playing: false, loading: null, position, queued: null })
  }
  seek(step: number) {
    const position = clamp(step, 0, Math.max(0, timingOf(studio().doc.song).lengthSteps - 1))
    if (transport().playing) void this.play(position)
    else {
      this.paused = undefined
      setTransport((s) => ({ position, moves: s.moves + 1, section: null }))
    }
  }
  private halt() {
    clearInterval(this.timer)
    clearTimeout(this.refreshTimer)
    clearTimeout(this.rebuildTimer)
    clearTimeout(this.reloadTimer)
    this.timer = undefined
    if (this.deck) this.retire(this.deck, 0.06)
    this.deck = undefined
    this.player?.dispose()
    this.player = undefined
    this.playerKey = ''
    this.spans = []
    this.setTaps('channelTaps', [])
    this.setTaps('layerTaps', [])
  }
  private retire(deck: MusicDeck, fade: number, delay = 0) {
    const now = this.context!.currentTime
    if (delay) deck.fadeTo(0, fade, now + delay, 1)
    else deck.fadeTo(0, fade, now)
    setTimeout(() => deck.dispose(), (delay + fade) * 1000 + 60)
  }

  private async loadNotes(song: CompiledSong, seconds: number, token = this.token) {
    // Prepare in the order it will be heard. Playback starts once the first seconds are in.
    const later = song.notes.findIndex((n) => n.startSeconds >= seconds)
    const order = later > 0 ? { ...song, notes: [...song.notes.slice(later), ...song.notes.slice(0, later)] } : song
    const files = [...this.bank.files(order)]
    const first = this.bank.files(noteWindow(song, Math.min(seconds, song.lengthSeconds), START_WINDOW))
    this.prefetch(files)
    let failed: unknown
    let finished = false
    const job = this.bank.prepare(this.context!, order).then(
      () => void (finished = true),
      (error: unknown) => {
        failed = error
        finished = true
      },
    )
    const report = () => {
      if (token !== this.token) return
      const done = files.filter((f) => this.bank.ready(f)).length
      setTransport({ loading: finished || done === files.length ? null : { done, total: files.length } })
    }
    void (async () => {
      while (!finished && token === this.token) {
        report()
        await sleep(120)
      }
      report()
      if (failed && token === this.token) setTransport({ error: failed instanceof Error ? failed.message : 'A sample did not load' })
    })()
    while (!finished && token === this.token && ![...first].every((f) => this.bank.ready(f))) await sleep(30)
    await Promise.race([job, sleep(0)])
  }

  // ---- Recorded layers ---------------------------------------------------------------------------

  private recordingScore(song: CompiledSong): SongSource {
    const { source } = song
    const loop = transport().section ? null : this.loopSpan(song)
    const extra: Section[] = loop
      ? [{ name: LOOP, entry: barAt(song, loop.from), exit: barAt(song, loop.to - 1) + 1, repeat: true }]
      : []
    return {
      ...source,
      sections: [...(source.sections ?? []), ...extra],
      // In both renderings together the tracker already plays the parts marked for use beside recordings.
      channels: this.rendering === 'both' ? [] : source.channels.filter((c) => c.alongside),
    }
  }
  private keyOf(song: CompiledSong) {
    const { source } = song
    return JSON.stringify([source.recording, source.sections, source.stingers, song.lengthSeconds, source.bpm, source.tempo, source.meter, transport().section ? null : this.loopSpan(song)])
  }
  private async loadPlayer(song: CompiledSong, seconds: number) {
    const score = this.recordingScore(song)
    const player = new Player(this.context!, this.recordings, urlOf, undefined, this.bank)
    await player.load(score, { ahead: 12, from: Math.min(seconds, song.lengthSeconds - 0.001) })
    this.playerScore = score
    this.playerKey = this.keyOf(song)
    return player
  }
  private startPlayer(player: Player, at: number, from: number) {
    const { section } = transport()
    const looped = this.playerScore?.sections?.some((s) => s.name === LOOP)
    const loop = looped ? this.compiled!.secondsAt(barStart(this.compiled!, this.playerScore!.sections!.at(-1)!.exit)) : 0
    player.play({
      ...{ at, from, intensity: this.level / 3 },
      ...(section ? { section, repeat: true } : looped && from < loop ? { section: LOOP, repeat: true } : {}),
    })
    this.setTaps('layerTaps', (this.playerScore?.recording ?? []).map((_, i) => new LevelTap(this.context!, player.tap(i))))
    this.applyMonitor()
  }
  /** Rebuild the recorded layers around an edit, and cross to them without stopping. */
  private async reloadPlayer() {
    const token = this.token
    const song = this.compiled
    if (!song || !transport().playing || this.rendering === 'notes' || this.keyOf(song) === this.playerKey) return
    const old = this.player
    try {
      const ahead = this.context!.currentTime + 0.5
      const next = await this.loadPlayer(song, this.secondsAt(ahead))
      if (token !== this.token) return next.dispose()
      const at = this.context!.currentTime + 0.05
      this.player = next
      this.startPlayer(next, at, this.secondsAt(at))
      old?.fadeOut(at, 0.04)
      setTimeout(() => old?.dispose(), 400)
      setTransport({ error: null })
    } catch (error) {
      if (token === this.token) setTransport({ error: error instanceof Error ? error.message : String(error) })
    }
  }

  // ---- Deck --------------------------------------------------------------------------------------

  private newDeck(song: CompiledSong, at: number, fade = 0.003) {
    this.deck = this.mixer.createDeck(song)
    this.deck.fadeTo(1, fade, at, 0)
    this.shape = shapeOf(song)
    this.deck.setIntensity(this.level, at, 0.005, true)
    const { deck } = this
    this.setTaps('channelTaps', song.channels.map((_, i) => new LevelTap(this.context!, deck.tap(i))))
    this.applyMonitor(true)
  }
  private setTaps(list: 'channelTaps' | 'layerTaps', taps: LevelTap[]) {
    for (const tap of this[list]) tap.dispose()
    this[list] = taps
  }
  private applyMonitor(at_once = false) {
    const state = studio()
    const now = this.context?.currentTime ?? 0
    this.deck?.song.channels.forEach((_, i) => {
      if (at_once) this.deck!.tap(i).gain.value = isHeard(state, 'channels', i) ? 1 : 0
      else this.deck!.audible(i, isHeard(state, 'channels', i))
    })
    // Recorded layers have a level to set once they are started.
    if (this.layerTaps.length)
      this.playerScore?.recording?.forEach((_, i) =>
        this.player!.tap(i).gain.setTargetAtTime(isHeard(state, 'layers', i) ? 1 : 0, now, 0.006),
      )
  }
  /** Take an edit into the running song. */
  private refresh() {
    if (!transport().playing) return
    const song = this.compile()
    const old = this.compiled
    if (!song || !old) return
    setTransport({ error: null })
    const span = this.spans.at(-1)!
    const heard = span.from + (this.cursor - span.at)
    this.compiled = song
    const step = old.stepAt(Math.min(heard, span.to))
    const from = Math.min(song.secondsAt(Math.min(step, song.lengthSteps)), song.lengthSeconds)
    if (Math.abs(from - heard) > 1e-6) {
      // The tempo map moved. Carry on from the same step.
      this.spans.push({ at: this.cursor, from, to: this.spanEnd(song, from), pass: span.pass })
      span.to = heard
    } else span.to = Math.max(heard, this.spanEnd(song, from))
    this.endsAt = Infinity
    if (this.rendering !== 'recording') {
      const files = [...this.bank.files(song)].filter((f) => !this.bank.ready(f))
      if (files.length) void this.loadNotes(song, from)
      else void this.bank.prepare(this.context!, song).catch(() => {})
    }
    if (this.deck && this.deck.song.channels.length === song.channels.length) {
      Object.assign(this.deck, { song })
      this.applyMix(song)
    }
    if (this.deck && shapeOf(song) !== this.shape) {
      clearTimeout(this.rebuildTimer)
      const swap = () => {
        const latest = this.compiled
        if (!latest || !this.deck || shapeOf(latest) === this.shape) return
        // Notes that are sounding finish on the old strips.
        this.retire(this.deck, 0.5, 2.5)
        this.newDeck(latest, this.context!.currentTime)
      }
      // Another number of channels cannot wait: the next note needs its strip.
      if (this.deck.song.channels.length !== song.channels.length) swap()
      else this.rebuildTimer = setTimeout(swap, 220)
    }
    if (this.rendering !== 'notes') {
      clearTimeout(this.reloadTimer)
      this.reloadTimer = setTimeout(() => void this.reloadPlayer(), 260)
    }
  }
  /** Move the live strip parameters to the score's values. */
  private applyMix(song: CompiledSong) {
    this.mixer.configure(song)
    const now = this.context!.currentTime
    const strips = this.deck!['strips']
    song.channels.forEach((channel, i) => {
      const def = song.source.channels[i]!
      const strip = strips[i]!
      const set = (name: string, value: number | undefined) => {
        const param = strip.params.get(name)
        if (param && value !== undefined && !def.automation?.[name]) param.setTargetAtTime(value, now, 0.012)
      }
      strip.input.gain.setTargetAtTime(!def.layer || this.level >= def.layer ? channel.level : 0, now, 0.012)
      set('pan', channel.pan)
      set('volume', 1)
      set('reverb', channel.sends.reverb * (DRY.includes(channel.sample ?? '') ? 0.35 : 1))
      set('chorus', channel.sends.chorus)
      set('delay', channel.sends.delay)
      for (const [k, insert] of (def.inserts ?? []).entries())
        for (const [name, value] of Object.entries(insert)) if (typeof value === 'number') set(`${k}.${name}`, value)
    })
  }

  // ---- Scheduling --------------------------------------------------------------------------------

  private tick() {
    const context = this.context!
    const now = context.currentTime
    if (now > this.endsAt + this.latency) return this.finish()
    if (this.cursor < now - 0.1) this.cursor = now // Do not replay what a stalled tab missed.
    const horizon = now + (document.hidden ? HIDDEN_LOOKAHEAD : LOOKAHEAD)
    while (this.cursor < horizon) {
      const song = this.compiled!
      const span = this.spans.at(-1)!
      let end = span.at + span.to - span.from
      const jump = this.jump
      if (jump && jump.at <= end) end = Math.max(this.cursor, jump.at)
      const until = Math.min(horizon, end)
      if (until > this.cursor) this.schedule(song, span, this.cursor, until)
      this.cursor = until
      if (until < end - 1e-9) break
      if (jump && end >= jump.at - 1e-9) {
        this.land(song, jump)
        continue
      }
      const loop = this.loopSpan(song)
      if (!loop || span.to < song.secondsAt(loop.to) - 1e-6) {
        this.endsAt = end
        break
      }
      const from = song.secondsAt(loop.from)
      this.spans.push({ at: end, from, to: this.spanEnd(song, from), pass: span.pass + 1 })
      if (this.spans.length > 12) this.spans.shift()
    }
  }
  private finish() {
    this.token++
    this.halt()
    setTransport({ playing: false, loading: null, position: this.startStep, section: null, queued: null })
  }
  private levelAt(song: CompiledSong, step: number) {
    const { conductor, intensity } = transport()
    const track = conductor ? song.source.intensity : undefined
    return track?.length ? (track.findLast(([s]) => s <= step)?.[1] ?? track[0]![1]) : intensity * 3
  }
  private schedule(song: CompiledSong, span: Span, after: number, until: number) {
    const low = span.from + after - span.at
    const high = span.from + until - span.at
    const shift = span.at - span.from
    if (transport().conductor)
      for (const [step, level] of song.source.intensity ?? []) {
        const at = song.secondsAt(step)
        if (at < low || at >= high) continue
        this.level = level
        const beat = song.secondsAt(step + song.beatAt(step)) - at
        this.deck?.setIntensity(level, at + shift, beat)
        this.player?.setIntensity(level / 3, at + shift)
      }
    if (this.deck) {
      this.automate(song, low, high, shift)
      for (const note of song.notes) {
        if (note.startSeconds < low) continue
        if (note.startSeconds >= high) break
        const human = humanizeNote(song, note, span.pass)
        this.deck.playVoice({
          ...{ note, channel: song.channels[note.channel]!, start: Math.max(this.beginsAt, this.context!.currentTime, note.startSeconds + shift + human.offsetSeconds) },
          ...{ duration: note.durationSeconds, velocity: human.velocity, resumed: false },
        })
      }
    }
    if (studio().metronome) {
      let step = barStart(song, barAt(song, song.stepAt(low)))
      while (step < song.lengthSteps && song.secondsAt(step) < high) {
        const at = song.secondsAt(step)
        if (at >= low - 1e-9) this.click(at + shift, song.barSteps.includes(step))
        step += song.beatAt(step)
      }
    }
  }
  /** Write automation one window at a time, so a loop or an edit never leaves old ramps behind. */
  private automate(song: CompiledSong, low: number, high: number, shift: number) {
    const strips = this.deck!['strips']
    song.source.channels.forEach((channel, i) => {
      for (const [name, points] of Object.entries(channel.automation ?? {})) {
        const param = strips[i]?.params.get(name)
        if (!param || !points.length) continue
        const valueAt = (seconds: number) => {
          const k = points.findLastIndex(([step]) => song.secondsAt(step) <= seconds)
          const next = points[k + 1]
          const prior = points[k] ?? points[0]!
          if (!next || k < 0) return prior[1]
          const [a, b] = [song.secondsAt(prior[0]), song.secondsAt(next[0])]
          return prior[1] + ((next[1] - prior[1]) * (seconds - a)) / Math.max(1e-9, b - a)
        }
        param.setValueAtTime(valueAt(low), Math.max(0, low + shift))
        for (const [step, value] of points) {
          const at = song.secondsAt(step)
          if (at > low && at < high) param.linearRampToValueAtTime(value, at + shift)
        }
        param.linearRampToValueAtTime(valueAt(high), high + shift)
      }
    })
  }
  /** Pick up the notes that already sound at the start position. */
  private resume(song: CompiledSong, seconds: number, at: number) {
    for (const note of song.notes) {
      if (note.startSeconds >= seconds) break
      const def = song.source.channels[note.channel]!
      if (def.articulation === 'short' || def.articulation === 'oneShot') continue
      if (!def.sample && song.channels[note.channel]!.instrument.oneShot) continue
      const left = note.startSeconds + note.durationSeconds + (note.holdSeconds ?? 0) - seconds
      if (left < 0.25) continue
      this.deck!.playVoice({
        ...{ note, channel: song.channels[note.channel]!, start: at, duration: left, velocity: note.velocity },
        ...{ elapsed: seconds - note.startSeconds, resumed: true },
      })
    }
  }
  private click(at: number, accent: boolean) {
    const context = this.context!
    const tone = context.createOscillator()
    const gain = context.createGain()
    tone.frequency.value = accent ? 1760 : 1175
    gain.gain.setValueAtTime(accent ? 0.22 : 0.13, at)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.05)
    tone.connect(gain).connect(this.monitor)
    tone.start(at)
    tone.stop(at + 0.06)
  }

  // ---- Live control ------------------------------------------------------------------------------

  /** Play a named section, now or at the next beat, bar or phrase of the running song. */
  async cue(name: string, options: { quantize: 'beat' | 'bar' | 'phrase'; overlap: number }) {
    const song = this.compiled
    const { playing } = transport()
    if (!playing || !song) return this.play(0, name)
    const section = song.source.sections?.find((s) => s.name === name)
    if (!section) return
    setTransport({ queued: name })
    const token = this.token
    let next: Player | undefined
    try {
      next = this.player ? await this.loadPlayer(song, song.secondsAt(song.barSteps[section.entry]!)) : undefined
    } catch (error) {
      setTransport({ queued: null, error: error instanceof Error ? error.message : String(error) })
      return
    }
    if (token !== this.token || transport().queued !== name) return next?.dispose()
    let at: number
    if (next && this.player) {
      const old = this.player
      at = old.transitionTo(next, { ...options, section: name, repeat: true, intensity: this.level / 3, at: this.cursor })
      this.player = next
      this.setTaps('layerTaps', (this.playerScore?.recording ?? []).map((_, i) => new LevelTap(this.context!, next.tap(i))))
      this.applyMonitor()
      setTimeout(() => old.dispose(), (at - this.context!.currentTime + options.overlap) * 1000 + 500)
    } else {
      // The same grid as Player: the next beat, bar line, or line of an even bar.
      const from = song.stepAt(this.secondsAt(this.cursor))
      const bar = barAt(song, from)
      const beat = song.beatAt(from)
      const line = barStart(song, bar)
      const step =
        options.quantize === 'beat'
          ? line + (Math.floor((from - line) / beat + 1e-6) + 1) * beat
          : barStart(song, options.quantize === 'bar' ? bar + 1 : (Math.floor(bar / 2) + 1) * 2)
      at = this.cursor + song.secondsAt(Math.min(step, song.lengthSteps)) - song.secondsAt(from)
    }
    this.jump = { at, section, overlap: options.overlap }
  }
  private land(song: CompiledSong, { at, section, overlap }: NonNullable<Engine['jump']>) {
    this.jump = undefined
    setTransport({ section: section.name, queued: null })
    const from = song.secondsAt(song.barSteps[section.entry]!)
    this.spans.push({ at, from, to: this.spanEnd(song, from), pass: 0 })
    if (!this.deck) return
    const old = this.deck
    old.fadeTo(0, overlap, at, 1)
    setTimeout(() => old.dispose(), (at - this.context!.currentTime + overlap) * 1000 + 100)
    this.newDeck(song, at, 0.004)
  }
  /** Cross from the running recording to another score on the beat, and open that score. */
  async crossTo(target: Parameters<typeof openDoc>, options: { quantize: 'beat' | 'bar' | 'phrase'; overlap: number }) {
    const [doc, meta] = target
    const old = this.player
    const song = compile(doc.song, doc.conditions).song
    if (!old || !transport().playing || !song?.source.recording?.length) {
      openDoc(doc, meta)
      return this.play(0)
    }
    const token = this.token
    const score: SongSource = { ...doc.song, channels: doc.song.channels.filter((c) => c.alongside) }
    const next = new Player(this.context!, this.recordings, urlOf, undefined, this.bank)
    await next.load(score, { ahead: 12 })
    if (token !== this.token || this.player !== old) return next.dispose()
    if (this.deck) this.retire(this.deck, options.overlap)
    this.deck = undefined
    const at = old.transitionTo(next, { ...options, intensity: this.level / 3 })
    this.both = false
    this.adopting = true
    openDoc(doc, { ...meta, source: 'recording' })
    this.adopting = false
    setTimeout(() => old.dispose(), (at - this.context!.currentTime + options.overlap) * 1000 + 500)
    this.player = next
    this.playerScore = score
    this.compiled = song
    this.playerKey = this.keyOf(song)
    this.spans = [{ at, from: 0, to: song.lengthSeconds, pass: 0 }]
    this.beginsAt = this.cursor = at
    this.startStep = 0
    this.endsAt = Infinity
    this.setTaps('channelTaps', [])
    this.setTaps('layerTaps', score.recording!.map((_, i) => new LevelTap(this.context!, next.tap(i))))
  }
  setIntensity(value: number) {
    setTransport({ intensity: value, conductor: false })
    if (!transport().playing || !this.compiled) return
    this.level = value * 3
    const step = this.position()
    const beat = this.compiled.secondsAt(step + this.compiled.beatAt(step)) - this.compiled.secondsAt(step)
    this.deck?.setIntensity(this.level, this.context!.currentTime, beat, true)
    this.player?.setIntensity(value)
  }
  setState(state: 'combat' | 'calm') {
    if (this.player && transport().playing) {
      setTransport({ intensity: state === 'combat' ? 1 : 0, conductor: false })
      this.level = state === 'combat' ? 3 : 0
      this.player.setState(state)
      this.deck?.setIntensity(this.level, this.context!.currentTime, 0.5, true)
    } else this.setIntensity(state === 'combat' ? 1 : 0)
  }
  setConductor(conductor: boolean) {
    setTransport({ conductor })
    if (!this.compiled || !transport().playing) return
    this.level = this.levelAt(this.compiled, this.position())
    this.deck?.setIntensity(this.level, this.context!.currentTime, 0.4, true)
    this.player?.setIntensity(this.level / 3)
  }
  async stinger(name: string) {
    const sting = studio().doc.song.stingers?.[name]
    if (!sting) return
    if (this.player && transport().playing) return this.player.stinger(name)
    await this.playFile(sting.file, { gain: sting.gain })
  }
  /** Hold the music down for a moment, as under a line of dialogue. */
  duck(seconds: number, amount: number) {
    if (!this.context) return
    this.player?.duck(seconds, amount)
    const now = this.context.currentTime
    this.notes.gain.cancelScheduledValues(now)
    this.notes.gain.setTargetAtTime(amount, now, 0.02)
    this.notes.gain.setTargetAtTime(1, now + seconds, 0.19)
  }
  setMonitor(monitor: number) {
    setTransport({ monitor })
    if (this.context) this.monitor.gain.setTargetAtTime(monitor, this.context.currentTime, 0.01)
  }
  setMaster(options: Partial<Pick<TransportState, 'master' | 'room'>>) {
    setTransport(options)
    if (!this.context) return
    const { playing } = transport()
    const position = this.position()
    if (playing) this.halt()
    this.buildMixer()
    if (playing) void this.play(position)
  }

  // ---- Auditions ---------------------------------------------------------------------------------

  /** One bar of nothing but this channel's sound, to hear it by itself. */
  private alone(channel: SongChannel, notes: SongNote[]) {
    const { patterns: _, bus: __, layer: ___, automation: ____, arp: _____, ...sound } = channel
    const source: SongSource = {
      ...{ name: 'audition', bpm: 60, swing: 0, stepsPerBeat: 1, beatsPerBar: 4, loopBars: 3, humanize: 0 },
      masterGainDb: studio().doc.song.masterGainDb,
      ...(studio().doc.song.fx ? { fx: studio().doc.song.fx! } : {}),
      channels: [{ ...sound, patterns: ['a'] }],
      patterns: { a: { steps: 12, notes } },
    }
    return compileSong(source)
  }
  /**
   * Start a held note on a channel's sound, its inserts and sends included.
   * With `ring` it sounds to its natural end, whatever the key does, unless `cut` stops it.
   */
  async press(id: string, channel: SongChannel, midi: number, velocity: number, fx?: RowEffects, ring = false) {
    this.release(id)
    let released = false
    this.held.set(id, { release: () => (released = true) })
    await this.start()
    const context = this.context!
    const { sample: named, take } = fx ?? {}
    const effects = channel.sample && (named || take) ? { ...(named ? { sample: named } : {}), ...(take ? { take } : {}) } : undefined
    const name = named ?? channel.sample
    if (name && !this.instrument(name)?.zones?.length) return void this.held.delete(id)
    const song = this.alone(channel, [effects ? [0, midiName(midi), 9, velocity, effects] : [0, midiName(midi), 9, velocity]])
    await this.auditions.samples.prepare(context, song)
    const deck = this.auditions.createDeck(song)
    const at = context.currentTime
    deck.fadeTo(1, 0.002, at, 0)
    deck.playVoice({ note: song.notes[0]!, channel: song.channels[0]!, start: at, duration: 9, velocity, resumed: false })
    const lasts = ring && name ? (secondsOf(sampleZone(this.map, name, midi, velocity, take).file) ?? 4) * 1.6 : 9
    const release = ring ? 0.06 : name ? clamp(this.instrument(name)!.release, 0.12, 0.9) : clamp(song.channels[0]!.instrument.amp.release, 0.05, 1.5)
    let done = false
    const finish = () => {
      if (done) return
      done = true
      this.retire(deck, release)
      if (this.held.get(id)?.release === finish) this.held.delete(id)
    }
    // The sample arrived after the key went up. Let it speak briefly.
    if (released && !ring) setTimeout(finish, 220)
    else this.held.set(id, { release: finish })
    setTimeout(finish, lasts * 1000)
  }
  /** Fetch and decode what these keys play at these velocities, so the first stroke is not late. */
  async warm(channel: SongChannel, keys: readonly number[], levels: readonly number[]) {
    // Before the first click the browser would refuse to run audio and say so.
    if (!channel.sample || !navigator.userActivation?.hasBeenActive || !this.instrument(channel.sample)?.zones?.length) return
    await this.start()
    const zones = this.instrument(channel.sample)!.zones!
    const takes = zones.some((z, i) => zones.some((o, k) => k > i && o.root === z.root && o.min === z.min)) ? [1, 2] : [1]
    const notes = keys.flatMap((midi) => levels.flatMap((level) => takes.map((take): SongNote => [0, midiName(midi), 9, level, { take }])))
    await this.auditions.samples.prepare(this.context!, this.alone(channel, notes)).catch(() => {})
  }
  /** Seconds until the song starts, while a count-in runs. Zero after that. */
  get lead() {
    return transport().playing && this.context ? Math.max(0, this.beginsAt + this.latency - this.context.currentTime) : 0
  }
  release(id: string) {
    this.held.get(id)?.release()
    this.held.delete(id)
  }
  /** One short note. */
  async tap(channel: SongChannel, midi: number, velocity = 0.8, seconds = 0.45, fx?: RowEffects) {
    const id = 'tap' + midi
    await this.press(id, channel, midi, velocity, fx)
    setTimeout(() => this.release(id), seconds * 1000)
  }
  private readonly recent = new Map<string, Promise<AudioBuffer>>()
  /** The decoded file, for editors that draw or measure it. Keeps the last few. */
  decode(file: string): Promise<AudioBuffer> {
    const known = this.recent.get(file)
    const job = known ?? this.fetch(file).then((bytes) => new OfflineAudioContext(2, 1, 48000).decodeAudioData(bytes))
    this.recent.delete(file)
    this.recent.set(file, job)
    if (!known) job.catch(() => this.recent.delete(file))
    if (this.recent.size > 6) this.recent.delete(this.recent.keys().next().value!)
    return job
  }
  private preview: AudioBufferSourceNode | undefined
  async playFile(file: string, options: { id?: string; offset?: number; seconds?: number; gain?: number } = {}) {
    this.stopFile()
    const playing = { id: options.id ?? file, from: options.offset ?? 0, at: Infinity }
    setTransport({ file: playing })
    const ours = () => transport().file === playing
    let buffer: AudioBuffer
    try {
      await this.start()
      buffer = await this.decode(file)
    } catch (error) {
      if (ours()) setTransport({ file: null, error: error instanceof Error ? error.message : String(error) })
      return
    }
    if (!ours()) return
    const context = this.context!
    const source = context.createBufferSource()
    const gain = context.createGain()
    source.buffer = buffer
    gain.gain.value = options.gain ?? 1
    source.connect(gain).connect(this.recordings)
    source.onended = () => this.preview === source && this.stopFile()
    source.start(0, playing.from, options.seconds)
    this.preview = source
    playing.at = context.currentTime
  }
  /** The second of the file now being heard. */
  fileAt() {
    const { file } = transport()
    return file && this.context ? file.from + Math.max(0, this.context.currentTime - this.latency - file.at) : 0
  }
  stopFile() {
    try {
      this.preview?.stop()
    } catch {
      // Already over.
    }
    this.preview = undefined
    if (transport().file) setTransport({ file: null })
  }

  // ---- Meters ------------------------------------------------------------------------------------

  levelOf(kind: 'channel' | 'layer', index: number) {
    return (kind === 'channel' ? this.channelTaps : this.layerTaps)[index]?.read() ?? 0
  }
  /** Voices sounding, samples held and events lost, for the status bar. */
  get load() {
    const bank = this.bank as SampleBank | undefined
    return {
      voices: bank ? bank['voices'].filter((v: { stop: number }) => v.stop > (this.context?.currentTime ?? 0)).length : 0,
      megabytes: ((bank?.decodedBytes ?? 0) + (this.player?.bytes ?? 0)) / 1048576,
      dropped: (bank?.dropped ?? 0) + (this.player?.missed ?? 0),
    }
  }
}

export const engine = new Engine()
export { setTransport }
/** Loop a stretch of the score and switch the loop on. */
export const setLoop = (loop: Loop | null) => setStudio({ loop, loopOn: loop !== null })
