// A small player for a finished file, in the look of the transport.
import { Button } from 'glass-ux/button'
import { useEffect, useRef, useState } from 'react'
import { engine } from '~/audio/engine'
import { clockLabel } from '~/model/song'
import { IconPlay, IconStop } from '~/studio/icons'
import { Canvas, drag, useFrame, type Draw } from './canvas'

/** The loudest sample in each of `count` stretches, over every channel. */
async function outline(url: string, count: number) {
  // Decoding needs no speakers. A low rate is enough to draw from.
  const audio = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await (await fetch(url)).arrayBuffer())
  const data = Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c))
  return Array.from({ length: count }, (_, i) => {
    let top = 0
    for (let k = Math.floor((i / count) * audio.length); k < ((i + 1) / count) * audio.length; k++) for (const d of data) top = Math.max(top, Math.abs(d[k] ?? 0))
    return top
  })
}

export function Player({ url, seconds, loop, label }: { url: string; seconds: number; loop?: boolean; label: string }) {
  const audio = useRef<HTMLAudioElement>(null)
  const clock = useRef<HTMLSpanElement>(null)
  const [playing, setPlaying] = useState(false)
  const [shape, setShape] = useState<number[]>([])
  useEffect(() => {
    let gone = false
    setShape([])
    outline(url, 360).then((s) => gone || setShape(s), () => undefined)
    return () => void (gone = true)
  }, [url])
  const at = () => audio.current?.currentTime ?? 0
  const seek = (to: number) => {
    if (audio.current) audio.current.currentTime = Math.max(0, Math.min(seconds, to))
  }
  useFrame(() => {
    if (clock.current) clock.current.textContent = clockLabel(at())
  })
  const draw: Draw = (g, { width, height }, t) => {
    const done = at() / Math.max(0.01, seconds)
    const middle = height / 2
    shape.forEach((v, i) => {
      const part = i / shape.length
      g.fillStyle = part < done ? t.accent : t.muted
      g.globalAlpha = part < done ? 1 : 0.55
      const h = Math.max(1, v * (height - 6))
      g.fillRect(part * width, middle - h / 2, Math.max(1, width / shape.length - 1), h)
    })
    g.globalAlpha = 1
    g.fillStyle = t.text
    g.fillRect(done * width, 0, 1.5, height)
  }
  return (
    <div className="player" role="group" aria-label={label}>
      <audio ref={audio} src={url} loop={!!loop} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
      <Button
        {...{ size: 'sm', variant: playing ? 'secondary' : 'primary', icon: playing ? <IconStop /> : <IconPlay /> }}
        aria-label={playing ? 'Pause' : 'Play'}
        onClick={() => {
          // The song and its export would only blur each other.
          engine.pause()
          if (playing) audio.current?.pause()
          else void audio.current?.play()
        }}
      />
      <div
        className="player-wave"
        role="slider"
        tabIndex={0}
        aria-label="Position"
        aria-valuemin={0}
        aria-valuemax={Math.round(seconds)}
        aria-valuenow={0}
        aria-valuetext={clockLabel(seconds) + ' long'}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          const { left, width } = e.currentTarget.getBoundingClientRect()
          const to = (x: number) => seek(((x - left) / width) * seconds)
          to(e.clientX)
          drag(e, (m) => to(m.clientX))
        }}
        onKeyDown={(e) => {
          const by = { ArrowLeft: -5, ArrowRight: 5, ArrowDown: -5, ArrowUp: 5, Home: -Infinity, End: Infinity }[e.key]
          if (by === undefined) return
          e.preventDefault()
          seek(by === -Infinity ? 0 : by === Infinity ? seconds : at() + by)
          e.currentTarget.setAttribute('aria-valuenow', String(Math.round(at())))
          e.currentTarget.setAttribute('aria-valuetext', clockLabel(at()))
        }}
      >
        <Canvas draw={draw} live />
      </div>
      <span className="player-clock">
        <span ref={clock}>{clockLabel(0)}</span> / {clockLabel(seconds)}
      </span>
    </div>
  )
}
