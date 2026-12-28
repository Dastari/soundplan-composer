// Recorded layers: which stretch of which file sounds where, its alternate performances, and how the layer follows the game.
import { Button } from 'glass-ux/button'
import { EmptyState } from 'glass-ux/empty-state'
import { Menu } from 'glass-ux/menu'
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { engine, useTransport } from '~/audio/engine'
import { clipEnd, clipSeconds, FRAMES, slipClip, trimEnd, type Clip } from '~/model/clips'
import { assetList, assetOf, secondsOf, useAssetVersion } from '~/model/files'
import { barAt, barStart, clamp, positionLabel, timingOf } from '~/model/song'
import { pickFiles } from '~/studio/actions'
import { addClip, copyClip, cutClip, editClip, removeClip, removeLayer } from '~/studio/commands'
import { IconCopy, IconFileAudio, IconPlay, IconPlus, IconStop, IconTrash, IconUpload, IconWaves } from '~/studio/icons'
import { selectLayer, setStudio, studio, useSong, useStudio } from '~/studio/store'
import { importFiles } from '~/studio/transfer'
import { Num, Prop, PropNum } from '~/ui/bits'
import { Canvas, drag, useFrame } from '~/ui/canvas'
import { LevelBar } from '~/ui/meter'
import { partVar } from '~/ui/theme'
import { LayerGroup } from './inspector'
import { Device } from './synth'
import { MonitorButtons } from './tracker'

const nameOf = (file: string) => (assetOf(file)?.name ?? file).replace(/\.[^.]+$/, '')

/** Files a clip can use: imported ones, then the ones this song plays already. */
function FileMenu({ label, icon, onPick, children }: { label: string; icon?: React.ReactNode; onPick: (file: string, seconds: number) => void; children?: string }) {
  useAssetVersion()
  const song = useSong()
  const own = assetList().map((a) => a.file)
  const used = [...new Set((song.recording ?? []).flatMap((l) => l.clips.flatMap((c) => [c.file, ...(c.takes ?? []).map((t) => t.file)])))].filter((f) => !own.includes(f))
  const item = (file: string) => (
    <Menu.Item key={file} detail={secondsOf(file) === undefined ? '' : `${secondsOf(file)!.toFixed(1)} s`} onClick={async () => onPick(file, secondsOf(file) ?? (await engine.decode(file)).duration)}>
      {nameOf(file)}
    </Menu.Item>
  )
  return (
    <Menu.Root>
      <Menu.Trigger render={<Button {...{ size: 'sm', variant: 'ghost', icon: icon ?? <IconPlus /> }} {...(children ? {} : { tooltip: label })} aria-label={label}>{children}</Button>} />
      <Menu.Popup>
        <Menu.Item
          icon={<IconUpload />}
          onClick={async () => {
            for (const asset of await importFiles(await pickFiles('audio/*'))) onPick(asset.file, asset.seconds)
          }}
        >
          Import audio…
        </Menu.Item>
        {own.length > 0 && <Menu.Separator />}
        {own.slice(0, 30).map(item)}
        {used.length > 0 && <Menu.Separator />}
        {used.slice(0, 40).map(item)}
      </Menu.Popup>
    </Menu.Root>
  )
}

export function Recording() {
  const song = useSong()
  const { layer: index, clip: at } = useStudio()
  const layers = song.recording ?? []
  const layer = layers[Math.min(index, layers.length - 1)]
  const playing = useTransport((s) => s.playing)
  if (!layer)
    return (
      <div className="studio-panel">
        <EmptyState icon={<IconWaves />} action={<FileMenu label="Add a recording" onPick={(file, seconds) => addClip(file, seconds)}>Add a recording</FileMenu>}>
          Recorded layers play finished audio against this score, and follow the game.
        </EmptyState>
      </div>
    )
  const clip = layer.clips[Math.min(at, layer.clips.length - 1)]
  return (
    <div className="studio-panel recordings">
      <div className="layer-list">
        <div className="layer-list-bar">
          <FileMenu label="Add a layer" onPick={(file, seconds) => addClip(file, seconds)}>
            Layer
          </FileMenu>
        </div>
        <ul className="studio-scroll">
          {layers.map((l, i) => (
            <li key={l.name} className="layer-row" data-selected={i === index || undefined} style={{ '--part': partVar(song.channels.length + i) } as CSSProperties}>
              <button type="button" aria-pressed={i === index} onClick={() => selectLayer(i)}>
                {l.name}
              </button>
              <MonitorButtons kind="layers" index={i} name={l.name} />
              <LevelBar {...{ live: playing, label: `${l.name} level`, orientation: 'horizontal' }} read={() => engine.levelOf('layer', i)} />
            </li>
          ))}
        </ul>
      </div>
      <div className="studio-scroll">
        <div className="devices">
          <Device
            wide
            title={`${layer.name}, ${layer.clips.length} ${layer.clips.length === 1 ? 'clip' : 'clips'}`}
            end={
              <span className="bar-buttons">
                <FileMenu label="Add a clip" onPick={(file, seconds) => addClip(file, seconds, { layer: index })}>
                  Clip
                </FileMenu>
                <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash />, tooltip: 'Delete layer' }} aria-label={`Delete layer ${layer.name}`} onClick={() => removeLayer(index)} />
              </span>
            }
          >
            <ClipStrip clips={layer.clips} at={at} colour={song.channels.length + index} />
          </Device>
          {clip && <ClipEditor key={clip.file} clip={clip} index={Math.min(at, layer.clips.length - 1)} colour={song.channels.length + index} />}
          {clip && <Takes clip={clip} />}
          <section className="device" aria-label="How the layer follows the game">
            <LayerGroup />
          </section>
        </div>
      </div>
    </div>
  )
}

/** Every clip of the layer along the song. */
function ClipStrip({ clips, at, colour }: { clips: readonly Clip[]; at: number; colour: number }) {
  const song = useSong()
  const timing = timingOf(song)
  const share = (step: number) => `${(Math.min(step, timing.lengthSteps) / timing.lengthSteps) * 100}%`
  const line = useRef<HTMLDivElement>(null)
  useFrame(() => line.current?.style.setProperty('left', share(engine.position())))
  return (
    <div className="clip-strip" role="group" aria-label="Clips" style={{ '--part': partVar(colour) } as CSSProperties}>
      {clips.map((c, i) => (
        <button
          key={i}
          type="button"
          aria-pressed={i === at}
          aria-label={`Clip ${i + 1}, ${nameOf(c.file)}, from ${positionLabel(timing, c.step)}`}
          style={{ left: share(c.step), width: `calc(${share(clipEnd(c, timing))} - ${share(c.step)})` }}
          onClick={() => setStudio({ clip: i, focus: 'layer' })}
        >
          {nameOf(c.file)}
        </button>
      ))}
      <div ref={line} className="clip-line" aria-hidden />
    </div>
  )
}

function ClipEditor({ clip, index, colour }: { clip: Clip; index: number; colour: number }) {
  const song = useSong()
  const layer = useStudio((s) => s.layer)
  const timing = timingOf(song)
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    engine.decode(clip.file).then((b) => live && setBuffer(b), () => live && setFailed(true))
    return () => void (live = false)
  }, [clip.file])
  const file = buffer?.duration ?? secondsOf(clip.file)
  const bar = barAt(timing, clip.step)
  const beat = timing.beatAt(clip.step)
  const inBar = (clip.step - barStart(timing, bar)) / beat + 1
  const id = `clip-${layer}-${index}`
  const playing = useTransport((s) => s.file?.id === id)
  // Another clip, or another panel, ends it.
  useEffect(() => () => void (useTransport.getState().file?.id === id && engine.stopFile()), [id])
  /** The clip by itself, from a second of its file. */
  const hear = (from = clip.offset ?? 0) => {
    engine.pause()
    void engine.playFile(clip.file, { id, offset: from, gain: clip.gain ?? 1, seconds: (clip.offset ?? 0) + clipSeconds(clip) - from })
  }
  return (
    <Device
      wide
      title={nameOf(clip.file)}
      end={
        <span className="bar-buttons">
          <Button
            {...{ size: 'sm', icon: playing ? <IconStop /> : <IconPlay />, className: 'clip-play' }}
            {...(failed ? { disabledReason: 'This audio is not in this browser' } : {})}
            aria-label={playing ? 'Stop clip' : 'Play clip'}
            onClick={() => (playing ? engine.stopFile() : hear())}
          >
            {playing ? 'Stop' : 'Play'}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => cutClip(layer, index, studio().cursor.step)}>
            Split at the cursor
          </Button>
          <Button {...{ size: 'sm', variant: 'ghost', icon: <IconCopy />, tooltip: 'Repeat after itself' }} aria-label="Repeat clip after itself" onClick={() => copyClip(layer, index)} />
          <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash />, tooltip: 'Delete clip' }} aria-label="Delete clip" onClick={() => removeClip(layer, index)} />
        </span>
      }
    >
      <ClipWave {...{ clip, buffer, failed, colour, playing }} onHear={hear} />
      <div className="device-props">
        <Prop label="Starts at">
          <Num {...{ label: 'Bar', value: bar + 1, min: 1, max: song.loopBars, unit: 'bar' }} onChange={(v) => v && editClip('Move clip', (c) => void (c.step = barStart(timing, Math.round(v) - 1) + (inBar - 1) * beat), 'bar')} />
          <Num {...{ label: 'Beat', value: inBar, min: 1, max: 16.999, step: 0.25, unit: 'beat' }} onChange={(v) => v && editClip('Move clip', (c) => void (c.step = clamp(barStart(timing, bar) + (v - 1) * beat, 0, timing.lengthSteps - 0.01)), 'beat')} />
        </Prop>
        <PropNum {...{ label: 'Length', value: clipSeconds(clip), min: 0.02, max: file ? Math.max(0.02, file - (clip.offset ?? 0)) : 3600, step: 0.01, unit: 's' }} onChange={(v) => v && editClip('Trim clip', (c) => void (c.frames = Math.round(v * FRAMES)), 'length')} />
        <PropNum {...{ label: 'File offset', value: clip.offset, min: 0, max: file ?? 3600, step: 0.01, digits: 4, unit: 's', placeholder: '0' }} onChange={(v) => editClip('Slip clip', (c) => slipClip(c, v ?? 0), 'offset')} />
        <PropNum
          {...{ label: 'Lead-in', value: clip.join === undefined ? undefined : Math.round(clip.join * 1000), min: 0, max: Math.floor((clip.offset ?? 0) * 1000), unit: 'ms', placeholder: clip.offset ? 'None' : 'Needs an offset' }}
          onChange={(v) => editClip('Change lead-in', (c) => void (v ? (c.join = v / 1000) : delete c.join), 'join')}
        />
        <PropNum {...{ label: 'Level', value: Math.round((clip.gain ?? 1) * 100), min: 0, max: 400, unit: '%' }} onChange={(v) => editClip('Change clip level', (c) => void (v === undefined || v === 100 ? delete c.gain : (c.gain = v / 100)), 'gain')} />
        <div className="prop">
          <span className="prop-label">Fit</span>
          <div className="prop-control">
            <Button
              size="sm"
              onClick={() => {
                const end = clipEnd(clip, timing)
                const line = timing.barSteps.reduce((best, s) => (s > clip.step && Math.abs(s - end) < Math.abs(best - end) ? s : best), timing.lengthSteps)
                editClip('Fit clip to bars', (c) => trimEnd(c, timing, line, file))
              }}
            >
              End on a bar line
            </Button>
          </div>
        </div>
      </div>
    </Device>
  )
}

/** The whole file, with the part that plays lit and the score's bars over it. */
function ClipWave({ clip, buffer, failed, colour, playing, onHear }: { clip: Clip; buffer: AudioBuffer | null; failed: boolean; colour: number; playing: boolean; onHear: (from: number) => void }) {
  const song = useSong()
  const timing = timingOf(song)
  const box = useRef<HTMLDivElement>(null)
  const peaks = useRef<{ buffer: AudioBuffer; width: number; tops: Float32Array } | null>(null)
  const offset = clip.offset ?? 0
  const length = clipSeconds(clip)
  const start = timing.secondsAt(clip.step)
  // Where the clip is heard: by itself, or as the song goes through it.
  const line = useRef<HTMLDivElement>(null)
  useFrame(() => {
    if (!buffer || !line.current) return
    const at = playing ? engine.fileAt() : timing.secondsAt(engine.position()) - start + offset
    line.current.style.left = `${(at / buffer.duration) * 100}%`
    line.current.style.visibility = playing || (at > offset - 1e-3 && at < offset + length) ? 'visible' : 'hidden'
  })
  const grip = (e: { clientX: number }) => {
    if (!buffer) return null
    const rect = box.current!.getBoundingClientRect()
    const seconds = ((e.clientX - rect.left) / rect.width) * buffer.duration
    const slack = (7 / rect.width) * buffer.duration
    if (Math.abs(seconds - offset - length) < slack) return { part: 'end' as const, seconds, rect }
    if (Math.abs(seconds - offset) < slack) return { part: 'start' as const, seconds, rect }
    return seconds > offset && seconds < offset + length ? { part: 'body' as const, seconds, rect } : null
  }
  return (
    <div
      ref={box}
      className="device-graph clip-wave"
      onPointerMove={(e) => {
        if (e.buttons) return
        const part = grip(e)?.part
        e.currentTarget.style.cursor = part === 'body' ? 'grab' : part ? 'ew-resize' : 'default'
      }}
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
        const from = grip(e)
        if (e.button !== 0 || !from || !buffer) return
        const { part, rect, seconds } = from
        let moved = false
        drag(e, (m) => {
          moved ||= Math.abs(m.clientX - e.clientX) > 3
          if (!moved) return
          const by = ((m.clientX - e.clientX) / rect.width) * buffer.duration
          if (part === 'end') editClip('Trim clip', (c) => void (c.frames = Math.round(clamp(length + by, 0.02, buffer.duration - offset) * FRAMES)), 'drag-end')
          else editClip('Slip clip', (c) => {
            const to = clamp(offset + by, 0, buffer.duration - 0.02)
            slipClip(c, to)
            c.frames = Math.round(Math.min(length, buffer.duration - to) * FRAMES)
          }, 'drag-slip')
        }, () => !moved && part === 'body' && onHear(seconds))
      }}
    >
      <Canvas
        role="img"
        aria-label={buffer ? `Waveform of ${nameOf(clip.file)}, ${buffer.duration.toFixed(1)} seconds` : 'Waveform'}
        draw={(g, { width, height }, t) => {
          if (!buffer) {
            if (!failed) return
            g.fillStyle = t.muted
            g.font = `${Math.round(t.rem * 0.75)}px ${t.sans}`
            g.textAlign = 'center'
            g.fillText('This audio is not in this browser. Import it again to hear the clip.', width / 2, height / 2)
            g.textAlign = 'left'
            return
          }
          const x = (seconds: number) => (seconds / buffer.duration) * width
          if (peaks.current?.buffer !== buffer || peaks.current.width !== width) {
            const tops = new Float32Array(Math.ceil(width))
            const per = buffer.length / width
            const jump = Math.max(1, Math.floor(per / 160))
            for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) {
              const data = buffer.getChannelData(c)
              tops.forEach((top, px) => {
                for (let i = Math.floor(px * per); i < (px + 1) * per; i += jump) top = Math.max(top, Math.abs(data[i] ?? 0))
                tops[px] = top
              })
            }
            peaks.current = { buffer, width, tops }
          }
          const [a, b] = [x(offset), x(offset + length)]
          const hue = t.parts[colour % t.parts.length]!
          g.fillStyle = t.partsSoft[colour % t.partsSoft.length]!
          g.fillRect(a, 0, b - a, height)
          // Bars of the score that fall inside the clip.
          g.font = `500 ${Math.round(t.rem * 0.625)}px ${t.sans}`
          let last = -99
          for (let bar = barAt(timing, clip.step); bar < song.loopBars; bar++) {
            const at = x(timing.secondsAt(barStart(timing, bar)) - start + offset)
            if (at < a - 1) continue
            if (at > b) break
            g.fillStyle = t.lineStrong
            g.fillRect(Math.round(at), 0, 1, height)
            if (at - last < t.rem * 1.8) continue
            last = at
            g.fillStyle = t.muted
            g.fillText(String(bar + 1), at + 3, t.rem * 0.7)
          }
          const middle = height / 2 + t.rem * 0.3
          const half = height / 2 - t.rem * 0.6
          const gain = clip.gain ?? 1
          peaks.current.tops.forEach((top, px) => {
            const on = px >= a && px <= b
            g.fillStyle = on ? hue : t.faint
            g.globalAlpha = on ? 1 : 0.45
            const h = Math.max(0.5, Math.min(half, top * half * (on ? gain : 1)))
            g.fillRect(px, middle - h, 1, h * 2)
          })
          g.globalAlpha = 1
          if (clip.join) {
            g.beginPath()
            g.moveTo(x(offset - clip.join), height)
            g.lineTo(a, 0)
            g.lineTo(a, height)
            g.fillStyle = t.accentSoft
            g.fill()
          }
          g.fillStyle = t.text
          g.fillRect(Math.round(a), 0, 1.5, height)
          g.fillRect(Math.round(b) - 1.5, 0, 1.5, height)
        }}
      />
      <div ref={line} className="clip-line" aria-hidden />
    </div>
  )
}

/** The main performance and the others that repeats go through in turn. */
function Takes({ clip }: { clip: Clip }) {
  const playing = useTransport((s) => s.file?.id)
  const idOf = (i: number) => `take-${i}-${clip.file}`
  useEffect(() => () => void (useTransport.getState().file?.id.startsWith('take-') && engine.stopFile()), [clip.file])
  const takes = [{ file: clip.file, offset: clip.offset, gain: clip.gain }, ...(clip.takes ?? [])]
  const hear = (i: number) => {
    if (playing === idOf(i)) return engine.stopFile()
    const { file, offset = 0, gain = 1 } = takes[i]!
    engine.pause()
    void engine.playFile(file, { id: idOf(i), offset, gain, seconds: clipSeconds(clip) })
  }
  return (
    <Device
      title={takes.length > 1 ? `${takes.length} performances` : 'Performances'}
      end={
        <FileMenu
          label="Add a performance"
          onPick={(file) => editClip('Add performance', (c) => void (c.takes = [...(c.takes ?? []), { file, ...(c.offset ? { offset: c.offset } : {}) }]))}
        >
          Performance
        </FileMenu>
      }
    >
      <ul className="takes">
        {takes.map((take, i) => (
          <li key={i}>
            <Button {...{ size: 'sm', variant: 'ghost', icon: playing === idOf(i) ? <IconStop /> : <IconPlay /> }} aria-label={`${playing === idOf(i) ? 'Stop' : 'Hear'} performance ${i + 1}`} onClick={() => hear(i)} />
            <span className="takes-name">
              <IconFileAudio size="sm" />
              {nameOf(take.file)}
            </span>
            {i > 0 && (
              <>
                <Num {...{ label: `Offset of performance ${i + 1}`, value: take.offset, min: 0, max: 3600, step: 0.01, digits: 4, unit: 's', placeholder: '0' }} onChange={(v) => editClip('Slip performance', (c) => void (v ? (c.takes![i - 1]!.offset = v) : delete c.takes![i - 1]!.offset), `take-${i}`)} />
                <Num {...{ label: `Level of performance ${i + 1}`, value: Math.round((take.gain ?? 1) * 100), min: 0, max: 400, unit: '%' }} onChange={(v) => editClip('Change performance level', (c) => void (v === undefined || v === 100 ? delete c.takes![i - 1]!.gain : (c.takes![i - 1]!.gain = v / 100)), `take-gain-${i}`)} />
                <Button
                  {...{ size: 'sm', variant: 'ghost', icon: <IconTrash />, tooltip: 'Remove' }}
                  aria-label={`Remove performance ${i + 1}`}
                  onClick={() =>
                    editClip('Remove performance', (c) => {
                      c.takes!.splice(i - 1, 1)
                      if (!c.takes!.length) delete c.takes
                    })
                  }
                />
              </>
            )}
          </li>
        ))}
      </ul>
    </Device>
  )
}
