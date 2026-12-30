// The playhead of the panels with a time axis. Its handle in the ruler picks it up.
import { useRef, type PointerEvent, type RefObject } from 'react'
import { engine, useTransport } from '~/audio/engine'
import { clamp, timingOf } from '~/model/song'
import { studio } from '~/studio/store'
import { drag, useFrame } from './canvas'

interface Hand {
  /** Where the pointer is on the page, and how far from the line it took hold. */
  x: number
  grip: number
  free: boolean
  moved: boolean
  step: number
}
/** This close to the side of the view, a held playhead pulls the score along. */
const EDGE = 24

export function Playhead({ scroller, perStep, left = 0, snap }: {
  scroller: RefObject<HTMLElement | null>
  perStep: number
  /** Width of the part before the first step, which does not scroll. */
  left?: number
  /** The grid it drops on. With Shift it drops anywhere. */
  snap: (step: number) => number
}) {
  const line = useRef<HTMLDivElement>(null)
  const held = useRef<Hand | null>(null)
  const playing = useTransport((s) => s.playing)

  const under = (box: HTMLElement, x: number) => clamp(x - box.getBoundingClientRect().left - left, 0, box.clientWidth - left) + box.scrollLeft
  const place = (at: number, free: boolean) => {
    const last = timingOf(studio().doc.song).lengthSteps - 1
    const step = clamp(at / perStep, 0, last)
    return free ? step : clamp(snap(step), 0, last)
  }
  // The song plays on while the playhead is held, and goes on from where it is let go.
  const carry = (box: HTMLElement, hand: Hand) => {
    const step = place(under(box, hand.x) - hand.grip, hand.free)
    if (step === hand.step) return
    hand.step = step
    if (!useTransport.getState().playing) engine.seek(step)
  }

  useFrame(() => {
    const [box, node, hand] = [scroller.current, line.current, held.current]
    if (!box || !node) return
    const room = box.clientWidth - left
    if (hand?.moved) {
      const from = hand.x - box.getBoundingClientRect().left - left
      const past = Math.min(0, from - EDGE) + Math.max(0, from - room + EDGE)
      if (past) box.scrollLeft += clamp(past, -60, 60) / 4
      carry(box, hand)
    }
    const at = (hand?.moved ? hand.step : engine.position()) * perStep
    if (playing && !hand && studio().follow && (at < box.scrollLeft || at > box.scrollLeft + room * 0.88)) box.scrollLeft = at - room * 0.1
    const x = left + at - box.scrollLeft
    node.style.transform = `translateX(${x.toFixed(1)}px)`
    node.style.visibility = x < left - 1 || x > box.clientWidth ? 'hidden' : 'visible'
  })

  const pickUp = (event: PointerEvent<HTMLElement>) => {
    const box = scroller.current
    if (event.button !== 0 || !box) return
    event.stopPropagation()
    const step = engine.position()
    const hand: Hand = { x: event.clientX, grip: under(box, event.clientX) - step * perStep, free: event.shiftKey, moved: false, step }
    held.current = hand
    const from = event.clientX
    drag(
      event,
      (e) => {
        Object.assign(hand, { x: e.clientX, free: e.shiftKey, moved: hand.moved || Math.abs(e.clientX - from) > 3 })
      },
      () => {
        held.current = null
        if (hand.moved) {
          carry(box, hand)
          // Snapping can land the dropped beat beyond the edge, even with the pointer
          // still inside the ruler. Reveal that beat without changing the seek target.
          const room = box.clientWidth - left
          const at = hand.step * perStep
          const inset = Math.min(EDGE / 2, room / 2)
          box.scrollLeft = clamp(box.scrollLeft, at - room + inset, at - inset)
        }
        // A click on it is a click on the ruler.
        engine.seek(hand.moved ? hand.step : place(under(box, from), hand.free))
      },
    )
  }
  return (
    <div ref={line} className="playhead" aria-hidden>
      <i className="playhead-grip" onPointerDown={pickUp} />
    </div>
  )
}
