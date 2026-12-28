import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { clamp, isBlackKey, midiName, pitchClass } from '~/model/song'
import { Canvas } from './canvas'

/** White keys from one key to another. */
export const whitesOf = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((m) => !isBlackKey(m))
const BLACK_HEIGHT = 0.62

/**
 * A piano to play with the pointer, or with several fingers. Lower on a key is louder.
 * Every key that is wide enough carries its note, and the computer key that plays it from `caps`.
 */
export function Keyboard({ from, to, held, marks, caps, colour, sounding, onPress, onRelease }: {
  /** The lowest and highest key, both white. */
  from: number
  to: number
  /** Keys shown as down, besides the ones under a pointer. */
  held?: ReadonlySet<number>
  /** Keys with a recording of their own. */
  marks?: ReadonlySet<number>
  /** What to press on the computer keyboard, by key. */
  caps?: ReadonlyMap<number, string>
  colour?: number
  /** Keys the song is playing now. Read on every frame. */
  sounding?: (() => ReadonlySet<number>) | undefined
  onPress: (midi: number, velocity: number, finger: number, stamp: number) => void
  onRelease: (midi: number, finger: number) => void
}) {
  const [down, setDown] = useState<ReadonlyMap<number, number>>(new Map())
  const box = useRef<HTMLDivElement>(null)
  const fingers = useRef(new Map<number, number>())
  const release = useRef(onRelease)
  release.current = onRelease
  useEffect(() => {
    const now = fingers.current
    return () => now.forEach((midi, finger) => release.current(midi, finger))
  }, [])
  const whites = whitesOf(from, to)
  const at = (x: number, y: number) => {
    const { width, height, left, top } = box.current!.getBoundingClientRect()
    const wide = width / whites.length
    const px = clamp(x - left, 0, width - 1)
    const white = whites[Math.floor(px / wide)]!
    const upper = y - top < height * BLACK_HEIGHT
    const inKey = px / wide - Math.floor(px / wide)
    let midi = white
    if (upper && inKey < 0.3 && isBlackKey(white - 1) && white - 1 >= from) midi = white - 1
    if (upper && inKey > 0.7 && isBlackKey(white + 1) && white + 1 <= to) midi = white + 1
    const deep = (y - top) / (height * (isBlackKey(midi) ? BLACK_HEIGHT : 1))
    return { midi, velocity: clamp(0.35 + deep * 0.6, 0.35, 0.95) }
  }
  const play = (event: PointerEvent, on: boolean) => {
    const finger = event.pointerId
    const old = fingers.current.get(finger)
    const next = on ? at(event.clientX, event.clientY) : null
    if (next?.midi === old) return
    if (old !== undefined) onRelease(old, finger)
    if (next) fingers.current.set(finger, next.midi)
    else fingers.current.delete(finger)
    setDown(new Map(fingers.current))
    if (next) onPress(next.midi, next.velocity, finger, event.timeStamp)
  }
  const lowest = caps?.size ? Math.min(...caps.keys()) : undefined
  return (
    <div
      ref={box}
      className="keys"
      role="img"
      aria-label={`Keyboard from ${midiName(from)} to ${midiName(to)}${lowest === undefined ? '' : `. ${caps!.get(lowest)} plays ${midiName(lowest)}`}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        play(e, true)
      }}
      onPointerMove={(e) => fingers.current.has(e.pointerId) && play(e, true)}
      onPointerUp={(e) => play(e, false)}
      onPointerCancel={(e) => play(e, false)}
    >
      <Canvas
        live={!!sounding}
        draw={(g, { width, height }, t) => {
          const wide = width / whites.length
          const { rem } = t
          const song = sounding?.()
          const touched = new Set(down.values())
          const lit = colour === undefined ? t.accent : t.parts[colour % t.parts.length]!
          const face = (midi: number, rest: string) => (touched.has(midi) || held?.has(midi) || song?.has(midi) ? lit : rest)
          const ink = (midi: number, rest: string) => (touched.has(midi) || held?.has(midi) || song?.has(midi) ? t.onPart : rest)
          g.textAlign = 'center'
          g.textBaseline = 'alphabetic'
          /** The computer key, drawn as a key top. */
          const cap = (midi: number, x: number, y: number, room: number) => {
            const label = caps?.get(midi)
            if (!label) return
            const size = Math.min(rem * 1.25, room)
            g.strokeStyle = g.fillStyle = ink(midi, isBlackKey(midi) ? t.keyWhite : t.keyBlack)
            g.lineWidth = 1
            g.globalAlpha = 0.55
            g.beginPath()
            g.roundRect(Math.round(x - size / 2) + 0.5, Math.round(y - size) + 0.5, Math.round(size) - 1, Math.round(size) - 1, 3)
            g.stroke()
            g.globalAlpha = 1
            g.font = `600 ${Math.round(Math.min(rem * 0.75, size * 0.68))}px ${t.sans}`
            g.textBaseline = 'middle'
            g.fillText(label, x, y - size / 2 + 0.5)
            g.textBaseline = 'alphabetic'
          }
          const type = Math.round(rem * 0.625)
          whites.forEach((midi, i) => {
            g.fillStyle = face(midi, t.keyWhite)
            g.beginPath()
            g.roundRect(i * wide + 0.5, 0, wide - 1, height - 1, [0, 0, 3, 3])
            g.fill()
            const x = i * wide + wide / 2
            if (marks?.has(midi)) {
              g.fillStyle = face(midi, t.keyWhite) === lit ? t.keyBlack : lit
              g.fillRect(x - 2, height * 0.68, 4, 4)
            }
            const isC = midi % 12 === 0
            if (wide < rem * (isC ? 0.7 : 1)) return
            g.fillStyle = ink(midi, isC ? t.keyBlack : t.keyInk)
            g.font = `${isC ? 700 : 500} ${type}px ${t.sans}`
            g.fillText(wide > rem * 1.35 || isC ? midiName(midi) : pitchClass(midi), x, height - rem * 0.45)
            if (wide > rem * 1.1) cap(midi, x, height - rem * 1.45, wide - 5)
          })
          whites.forEach((midi, i) => {
            const black = midi + 1
            if (!isBlackKey(black) || black > to) return
            const tall = height * BLACK_HEIGHT
            g.fillStyle = face(black, t.keyBlack)
            g.beginPath()
            g.roundRect((i + 0.7) * wide, 0, wide * 0.6, tall, [0, 0, 2, 2])
            g.fill()
            const x = (i + 1) * wide
            if (marks?.has(black)) {
              g.fillStyle = face(black, t.keyBlack) === lit ? t.keyBlack : lit
              g.fillRect(x - 2, tall * 0.34, 4, 4)
            }
            if (wide < rem * 1.5) return
            g.fillStyle = ink(black, t.keyWhite)
            g.globalAlpha = 0.85
            g.font = `500 ${Math.round(rem * 0.5625)}px ${t.sans}`
            g.fillText(pitchClass(black), x, tall - rem * 0.4)
            g.globalAlpha = 1
            cap(black, x, tall - rem * 1.35, wide * 0.6 - 3)
          })
        }}
      />
    </div>
  )
}
