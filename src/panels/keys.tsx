// The piano: every key with its note and the computer key that plays it.
import { Button } from 'glass-ux/button'
import { EmptyState } from 'glass-ux/empty-state'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { engine, useTransport } from '~/audio/engine'
import { kitOf } from '~/model/kit'
import { channelLabel, clamp, firstFrom, isBlackKey, midiName, pitchClass, placedNotes, hueOf } from '~/model/song'
import { keymap, printedOn, REACH, SUSTAIN_CODE, useKeyLabels } from '~/studio/keys'
import { noteDown, noteUp, setSustain, useLive } from '~/studio/live'
import { IconMinus, IconPiano, IconPlus } from '~/studio/icons'
import { setStudio, useSong, useStudio } from '~/studio/store'
import { Num, PanelBar } from '~/ui/bits'
import { Canvas, drag } from '~/ui/canvas'
import { Keyboard, whitesOf } from '~/ui/keyboard'
import { partVar, useTheme } from '~/ui/theme'
import { AddPart } from './arrange'
import { RecordControls } from './record-bar'

const LOW = 21
const HIGH = 108
const WHITES = whitesOf(LOW, HIGH)

/** Keys a channel is playing in the running song. */
export function useSounding(channel: number) {
  const song = useSong()
  const playing = useTransport((s) => s.playing)
  const notes = placedNotes(song, channel)
  const longest = useMemo(() => notes.reduce((most, n) => Math.max(most, n.length), 0), [notes])
  if (!playing) return undefined
  return () => {
    const at = engine.position()
    const now = new Set<number>()
    for (let i = firstFrom(notes, at - longest); i < notes.length && notes[i]!.start <= at; i++) if (notes[i]!.start + notes[i]!.length > at) now.add(notes[i]!.midi)
    return now
  }
}

export function Keys() {
  const song = useSong()
  const { channel: index, octave, velocity } = useStudio()
  const kits = useStudio((s) => s.doc.kits)
  const own = useStudio((s) => s.doc.instruments)
  const { held, sustain, bank, devices } = useLive()
  const channel = song.channels[index]
  const kit = !!kitOf({ instruments: own, ...(kits ? { kits } : {}) }, channel?.sample)
  const labels = useKeyLabels()
  const { rem } = useTheme()
  const box = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  const count = clamp(Math.floor(room / (rem * 2.1)), 8, WHITES.length)
  const caps = useMemo(() => {
    const map = new Map<number, string>()
    for (const [code, midi] of keymap(kit, octave, bank)) map.set(midi, printedOn(labels, code)) // The upper row wins where both rows reach a key.
    return map
  }, [kit, octave, bank, labels])
  const [low, high] = kit ? [35, 59] : [(octave + 1) * 12, (octave + 1) * 12 + REACH]
  const centre = (l: number, h: number) => {
    const [a, b] = [WHITES.findIndex((m) => m >= l), WHITES.findLastIndex((m) => m <= h)]
    return clamp(Math.round((a + b + 1 - count) / 2), 0, WHITES.length - count)
  }
  const [first, setFirst] = useState(0)
  // Changing octave brings the keys the letters reach back into view.
  useEffect(() => setFirst(centre(low, high)), [low, high, count])
  useLayoutEffect(() => {
    if (!box.current) return
    const observer = new ResizeObserver(([entry]) => setRoom(entry!.contentRect.width))
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [!!channel])
  const sounding = useSounding(index)
  useEffect(() => {
    if (channel) void engine.warm(channel, [...caps.keys()], [velocity])
  }, [channel?.sample, caps])
  const at = clamp(first, 0, WHITES.length - count)
  const move = (by: number) => setStudio({ octave: clamp(octave + by, 0, 8) })
  return (
    <div className="studio-panel">
      <PanelBar
        label="Keyboard"
        end={
          <>
            {devices.length > 0 && <span className="bar-hint">{devices.join(', ')}</span>}
            <span className="bar-field">
              Octave
              <span className="bar-buttons">
                <Button {...{ size: 'sm', variant: 'ghost', icon: <IconMinus />, tooltip: 'Octave down', shortcut: '[' }} aria-label="Octave down" {...(octave > 0 && !kit ? {} : { disabledReason: kit ? 'A kit keeps its keys' : 'This is the lowest octave' })} onClick={() => move(-1)} />
                <output className="octave" aria-label="Octave">
                  {kit ? '–' : octave}
                </output>
                <Button {...{ size: 'sm', variant: 'ghost', icon: <IconPlus />, tooltip: 'Octave up', shortcut: ']' }} aria-label="Octave up" {...(octave < 8 && !kit ? {} : { disabledReason: kit ? 'A kit keeps its keys' : 'This is the highest octave' })} onClick={() => move(1)} />
              </span>
            </span>
            <span className="bar-field">
              Velocity
              <Num {...{ label: 'Velocity of typed notes', value: Math.round(velocity * 100), min: 1, max: 100 }} onChange={(v) => v && setStudio({ velocity: v / 100 })} />
            </span>
            <Button
              {...{ size: 'sm', variant: sustain ? 'soft' : 'ghost' }}
              aria-pressed={sustain}
              tooltip={`Hold notes after their keys go up. Or hold down ${printedOn(labels, SUSTAIN_CODE)}`}
              onClick={() => setSustain(!sustain)}
            >
              Sustain
            </Button>
          </>
        }
      >
        <RecordControls />
      </PanelBar>
      {!channel ? (
        <EmptyState icon={<IconPiano />} action={<AddPart />}>
          Add a channel to play.
        </EmptyState>
      ) : (
        <div className="piano" style={{ '--part': partVar(hueOf(song, index)) } as CSSProperties} ref={box}>
          <div className="piano-head">
            <span className="piano-part">{channelLabel(channel, index)}</span>
            <Chord held={held} />
          </div>
          <Overview {...{ first: at, count, low, high, held, colour: index }} onMove={setFirst} />
          <div className="piano-keys">
            {room > 0 && (
              <Keyboard
                {...{ from: WHITES[at]!, to: WHITES[at + count - 1]!, held, caps, colour: index, sounding }}
                onPress={(midi, v, finger, stamp) => noteDown('board-' + finger, midi, v, stamp)}
                onRelease={(_, finger) => noteUp('board-' + finger)}
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}

const CHORDS: [string, number[]][] = [
  ['', [0, 4, 7]], ['m', [0, 3, 7]], ['7', [0, 4, 7, 10]], ['maj7', [0, 4, 7, 11]], ['m7', [0, 3, 7, 10]], ['sus4', [0, 5, 7]], ['sus2', [0, 2, 7]],
  ['dim', [0, 3, 6]], ['aug', [0, 4, 8]], ['6', [0, 4, 7, 9]], ['m6', [0, 3, 7, 9]], ['add9', [0, 2, 4, 7]], ['m7♭5', [0, 3, 6, 10]], ['dim7', [0, 3, 6, 9]],
  ['9', [0, 2, 4, 7, 10]], ['maj9', [0, 2, 4, 7, 11]], ['m9', [0, 2, 3, 7, 10]], ['5', [0, 7]],
]
/** The chord under the hands, from its lowest note where that is the root. */
export function chordName(keys: readonly number[]): string | null {
  const classes = [...new Set(keys.map((k) => k % 12))]
  if (classes.length < 2) return null
  const bass = Math.min(...keys) % 12
  for (const root of [bass, ...classes.filter((c) => c !== bass)]) {
    const shape = classes.map((c) => (c - root + 12) % 12).sort((a, b) => a - b)
    const found = CHORDS.find(([, steps]) => steps.length === shape.length && steps.every((s, i) => s === shape[i]))
    if (found && (root === bass || found[1].length > 2)) return pitchClass(root) + found[0] + (root === bass ? '' : '/' + pitchClass(bass))
  }
  return null
}
function Chord({ held }: { held: ReadonlySet<number> }) {
  const keys = [...held].sort((a, b) => a - b)
  return (
    <span className="piano-chord" aria-live="polite">
      <strong>{chordName(keys) ?? ''}</strong>
      {keys.map(midiName).join(' ')}
    </span>
  )
}

/** All 88 keys, with the part that is shown and the part the letters reach. Drag it to move along. */
function Overview({ first, count, low, high, held, colour, onMove }: { first: number; count: number; low: number; high: number; held: ReadonlySet<number>; colour: number; onMove: (first: number) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const to = (white: number) => onMove(clamp(Math.round(white), 0, WHITES.length - count))
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const { left, width } = box.current!.getBoundingClientRect()
    const at = (clientX: number) => ((clientX - left) / width) * WHITES.length
    const start = at(e.clientX)
    const grip = start >= first && start <= first + count ? start - first : count / 2
    to(start - grip)
    drag(e, (m) => to(at(m.clientX) - grip))
  }
  if (count >= WHITES.length) return null
  return (
    <div
      className="piano-overview"
      ref={box}
      role="scrollbar"
      tabIndex={0}
      aria-label="Keys shown"
      aria-valuemin={0}
      aria-valuemax={WHITES.length - count}
      aria-valuenow={first}
      aria-valuetext={`${midiName(WHITES[first]!)} to ${midiName(WHITES[first + count - 1]!)}`}
      onPointerDown={down}
      onKeyDown={(e) => {
        const by = { ArrowLeft: -1, ArrowRight: 1, PageUp: -7, PageDown: 7 }[e.key]
        if (!by) return
        e.preventDefault()
        to(first + by)
      }}
    >
      <Canvas
        draw={(g, { width, height }, t) => {
          const wide = width / WHITES.length
          const lit = t.parts[colour % t.parts.length]!
          WHITES.forEach((midi, i) => {
            const shown = i >= first && i < first + count
            g.globalAlpha = shown ? 1 : 0.38
            g.fillStyle = held.has(midi) ? lit : t.keyWhite
            g.fillRect(i * wide + 0.5, 0, wide - 1, height)
          })
          WHITES.forEach((midi, i) => {
            if (!isBlackKey(midi + 1) || midi + 1 > HIGH) return
            g.globalAlpha = i >= first && i < first + count ? 1 : 0.38
            g.fillStyle = held.has(midi + 1) ? lit : t.keyBlack
            g.fillRect((i + 0.7) * wide, 0, wide * 0.6, height * 0.58)
          })
          g.globalAlpha = 1
          // What the letters reach.
          const [a, b] = [WHITES.findIndex((m) => m >= low), WHITES.findLastIndex((m) => m <= high)]
          g.fillStyle = lit
          if (a >= 0 && b >= a) g.fillRect(a * wide, height - 3, (b + 1 - a) * wide, 3)
          g.strokeStyle = t.text
          g.lineWidth = 1
          g.strokeRect(Math.round(first * wide) + 0.5, 0.5, Math.round(count * wide) - 1, height - 1)
        }}
      />
    </div>
  )
}
