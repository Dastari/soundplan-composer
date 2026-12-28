// The computer keyboard as a piano, or as drum pads. By key position, so it is the same on every layout.
import { useEffect, useSyncExternalStore } from 'react'
import { engine } from '~/audio/engine'
import { BANKS, kitOf, PAD_CODES } from '~/model/kit'
import { clamp, round } from '~/model/song'
import { levelCurve } from '~/ui/dial'
import { editChannel } from './commands'
import { allUp, live, noteDown, noteUp, setSustain, turnWheel, useLive } from './live'
import { setStudio, studio } from './store'
import { isVisible } from './ui-state'

const LOWER = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM', 'Comma', 'KeyL', 'Period', 'Semicolon', 'Slash']
const UPPER = ['KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU', 'KeyI', 'Digit9', 'KeyO', 'Digit0', 'KeyP']
const PIANO = new Map<string, number>([...LOWER.map((k, i) => [k, i] as const), ...UPPER.map((k, i) => [k, i + 12] as const)])
export const SUSTAIN_CODE = 'Backquote'
/** Keys from the lowest to the highest the letters reach. */
export const REACH = 28

const isKit = () => {
  const { doc, channel } = studio()
  return !!kitOf(doc, doc.song.channels[channel]?.sample)
}
/** What each key plays: pads for a drum kit, else a piano from the current octave. */
export function keymap(kit: boolean, octave: number, bank: 0 | 1): Map<string, number> {
  if (kit) return new Map(PAD_CODES.map((code, i) => [code, BANKS[bank]![i]!]))
  return new Map([...PIANO].map(([code, offset]) => [code, (octave + 1) * 12 + offset] as const).filter(([, midi]) => midi <= 127))
}
/** The pitch a key plays now, or null. */
export function midiOfKey(event: { code: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }) {
  if (event.ctrlKey || event.metaKey || event.altKey) return null
  return keymap(isKit(), studio().octave, live().bank).get(event.code) ?? null
}

/** Sound the selected channel for a key that is held, and let go with the key. */
export function playKey(code: string, midi: number, stamp?: number) {
  const source = 'key-' + code
  noteDown(source, midi, studio().velocity, stamp)
  const up = (event: KeyboardEvent) => {
    if (event.code !== code) return
    noteUp(source)
    removeEventListener('keyup', up)
  }
  addEventListener('keyup', up)
}

// ---- What is printed on each key -----------------------------------------------------------------

const PRINTED: Record<string, string> = { Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Backquote: '`' }
let labels: ReadonlyMap<string, string> = new Map()
const watchers = new Set<() => void>()
const learn = (code: string, label: string) => {
  if (label.length !== 1 || labels.get(code) === label) return
  labels = new Map(labels).set(code, label)
  for (const watcher of watchers) watcher()
}
/** The letter on the key in this person's layout, once the browser or a key press has told. */
export const printedOn = (known: ReadonlyMap<string, string>, code: string) => known.get(code) ?? PRINTED[code] ?? code.replace(/^(Key|Digit)/, '')
export const useKeyLabels = () =>
  useSyncExternalStore(
    (watcher) => (watchers.add(watcher), () => void watchers.delete(watcher)),
    () => labels,
    () => labels,
  )

const TYPING = 'input,textarea,select,[contenteditable],[role="combobox"],[role="listbox"],[role="menu"],[role="menubar"],[role="menuitem"],[role="dialog"],[role="alertdialog"]'

/** While the keyboard or the pads are on screen the letters play, wherever the focus is. */
export function useTypingKeys() {
  useEffect(() => {
    const layout = (navigator as { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard
    void layout?.getLayoutMap?.().then(
      (map) => map.forEach((label, code) => learn(code, label.toUpperCase())),
      () => {},
    )
    const elsewhere = (event: KeyboardEvent) =>
      event.defaultPrevented || !(isVisible('keys') || isVisible('drums')) || !!(event.target as Element).closest?.(TYPING) || !!document.querySelector('[role="dialog"],[role="menu"]')
    const press = (event: KeyboardEvent) => {
      if (!event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) learn(event.code, event.key.toUpperCase())
      if (elsewhere(event)) return
      if (event.code === SUSTAIN_CODE && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        if (!event.repeat) setSustain(true)
        return
      }
      const octave = { BracketLeft: -1, BracketRight: 1 }[event.code]
      if (octave && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        return setStudio({ octave: Math.max(0, Math.min(8, studio().octave + octave)) })
      }
      const midi = midiOfKey(event)
      if (midi === null) return
      event.preventDefault()
      if (!event.repeat) playKey(event.code, midi, event.timeStamp)
    }
    const lift = (event: KeyboardEvent) => event.code === SUSTAIN_CODE && setSustain(false)
    addEventListener('keydown', press)
    addEventListener('keyup', lift)
    addEventListener('blur', allUp)
    return () => {
      removeEventListener('keydown', press)
      removeEventListener('keyup', lift)
      removeEventListener('blur', allUp)
    }
  }, [])
}

/** The controllers every keyboard agrees on: the wheel, the level and the pan. */
const CONTROLS: Record<number, (value: number) => void> = {
  1: (value) => engine.setIntensity(value),
  7: (value) => editChannel('Change level', (c) => void (c.vol = round(levelCurve.from(value))), 'vol'),
  10: (value) => editChannel('Change pan', (c) => void (c.pan = round(clamp(value * 2.016 - 1.008, -1, 1), 2)), 'pan'),
}
/** Cents at either end of the pitch wheel: a whole tone, as keyboards expect. */
const WHEEL = 200
/** MIDI keyboards and pads play and record the selected channel. Needs a browser with Web MIDI in a secure context. */
export function useMidiInput() {
  useEffect(() => {
    if (!('requestMIDIAccess' in navigator)) return
    let access: MIDIAccess | undefined
    let closed = false
    const heard = (event: MIDIMessageEvent) => {
      const [status = 0, one = 0, two = 0] = event.data ?? []
      const command = status >> 4
      if (status === 0xfa || status === 0xfb) void engine.play()
      if (status === 0xfc) engine.stop()
      if (command === 9 && two > 0) noteDown('midi-' + one, one, two / 127, event.timeStamp)
      else if (command === 8 || command === 9) noteUp('midi-' + one)
      else if (command === 14) turnWheel((((two << 7) | one) / 8192 - 1) * WHEEL, event.timeStamp)
      else if (command === 11 && one === 64) setSustain(two >= 64)
      else if (command === 11 && one in CONTROLS) CONTROLS[one]!(two / 127)
      else if (command === 11 && (one === 120 || one === 123)) allUp()
    }
    const connect = () => {
      const inputs = [...(access?.inputs.values() ?? [])]
      for (const input of inputs) input.onmidimessage = heard
      useLive.setState({ devices: inputs.filter((i) => i.state === 'connected').map((i) => i.name ?? 'MIDI input') })
    }
    // Ask only where permission already exists, or after the first click on the page.
    const ask = () => {
      navigator.requestMIDIAccess().then(
        (granted) => {
          if (closed) return
          access = granted
          access.onstatechange = connect
          connect()
        },
        () => {},
      )
    }
    addEventListener('pointerdown', ask, { once: true })
    return () => {
      closed = true
      removeEventListener('pointerdown', ask)
      access?.inputs.forEach((input) => (input.onmidimessage = null))
    }
  }, [])
}
