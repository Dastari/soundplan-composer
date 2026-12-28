// A rotary control and a channel fader. Both are sliders to assistive technology and to the keyboard.
import { Tooltip } from 'glass-ux/tooltip'
import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import { clamp } from '~/model/song'
import { drag } from './canvas'
import { parseEntry } from './entry'

export interface DialProps {
  label: string
  value: number
  min: number
  max: number
  step: number
  /** Double-click goes back to this. */
  reset?: number
  /** Where the arc starts. The middle for pan, the minimum for a level. */
  origin?: number
  format?: (value: number) => string
  /** Pointer travel in rem for the whole range. */
  travel?: number
  /** Position on the control, 0–1, for a value that is not linear. */
  curve?: { to: (value: number) => number; from: (position: number) => number }
  onChange: (value: number) => void
  disabledReason?: string | undefined
}

function useDial({ value, min, max, step, reset, travel = 9, curve, onChange, disabledReason }: DialProps) {
  const start = useRef(0)
  const to = curve?.to ?? ((v: number) => (v - min) / (max - min))
  const from = curve?.from ?? ((p: number) => min + p * (max - min))
  const set = (next: number) => {
    const snapped = clamp(Number((Math.round(next / step) * step).toFixed(6)), min, max)
    if (snapped !== value) onChange(snapped)
  }
  const off = disabledReason !== undefined
  return {
    position: clamp(to(value), 0, 1),
    handlers: off
      ? {}
      : {
          onPointerDown(event: PointerEvent<HTMLElement>) {
            if (event.button !== 0) return
            event.preventDefault()
            event.currentTarget.focus({ preventScroll: true })
            start.current = to(value)
            const y = event.clientY
            const x = event.clientX
            const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
            drag(event, (e) => {
              const moved = (y - e.clientY + (travel < 0 ? 0 : (e.clientX - x) * 0.5)) / (Math.abs(travel) * rem)
              set(from(clamp(start.current + moved * (e.shiftKey ? 0.15 : 1), 0, 1)))
            })
          },
          onDoubleClick() {
            if (reset !== undefined) onChange(reset)
          },
          onKeyDown(event: KeyboardEvent) {
            const big = event.shiftKey || event.key.startsWith('Page') ? 10 : 1
            const change = ['ArrowUp', 'ArrowRight', 'PageUp'].includes(event.key)
              ? 1
              : ['ArrowDown', 'ArrowLeft', 'PageDown'].includes(event.key)
                ? -1
                : 0
            if (change) set(value + change * big * step)
            else if (event.key === 'Home') set(min)
            else if (event.key === 'End') set(max)
            else if ((event.key === 'Delete' || event.key === 'Backspace') && reset !== undefined) onChange(reset)
            else return
            event.preventDefault()
            event.stopPropagation()
          },
        },
  }
}
const aria = ({ label, value, min, max, format, disabledReason }: DialProps, orientation?: 'vertical') => ({
  ...{ role: 'slider', tabIndex: 0, 'aria-label': label, 'aria-valuemin': min, 'aria-valuemax': max, 'aria-valuenow': value },
  ...{ 'aria-valuetext': format?.(value) ?? String(value), 'aria-disabled': disabledReason !== undefined || undefined },
  'aria-orientation': orientation,
})

const SWEEP = 270
const point = (angle: number, radius: number) => {
  const a = ((angle - 90) * Math.PI) / 180
  return `${(16 + Math.cos(a) * radius).toFixed(2)} ${(16 + Math.sin(a) * radius).toFixed(2)}`
}
const arc = (a: number, b: number) => {
  const [low, high] = a < b ? [a, b] : [b, a]
  return `M ${point(low, 12.5)} A 12.5 12.5 0 ${high - low > 180 ? 1 : 0} 1 ${point(high, 12.5)}`
}
/** The value in words. A double-click, or Enter on its dial, makes room to type another. */
export function DialValue({
  className,
  typing,
  onTyping,
  dial,
  ...props
}: DialProps & { className: string; typing?: boolean; onTyping?: (on: boolean) => void; dial?: RefObject<HTMLElement | null> }) {
  const { label, value, format = String, onChange, disabledReason } = props
  const [own, setOwn] = useState(false)
  const open = (typing ?? own) && disabledReason === undefined
  const show = onTyping ?? setOwn
  const left = useRef(false)
  const finish = (text: string) => {
    if (left.current) return
    left.current = true
    const next = parseEntry(text, { ...props, format })
    if (next !== undefined && text !== format(value) && next !== value) onChange(next)
    show(false)
  }
  return (
    <span
      className={`dial-text ${className}`}
      data-typing={open || undefined}
      onDoubleClick={(event) => {
        event.stopPropagation()
        if (disabledReason !== undefined) return
        left.current = false
        show(true)
      }}
    >
      <span aria-hidden>{format(value)}</span>
      {open && (
        <input
          autoFocus
          aria-label={label}
          defaultValue={format(value)}
          spellCheck={false}
          autoComplete="off"
          onFocus={(event) => {
            left.current = false
            event.currentTarget.select()
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onBlur={(event) => finish(event.currentTarget.value)}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === 'Escape') {
              left.current = true
              show(false)
            } else if (event.key === 'Enter') finish(event.currentTarget.value)
            else return
            dial?.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </span>
  )
}
export function Knob(props: DialProps & { caption?: boolean; colour?: string }) {
  const { label, value, min, max, origin = min, format = String, caption = true, colour, curve, disabledReason } = props
  const { position, handlers } = useDial(props)
  const angle = -SWEEP / 2 + position * SWEEP
  const [typing, setTyping] = useState(false)
  const dial = useRef<HTMLSpanElement>(null)
  const zero = -SWEEP / 2 + clamp(curve ? curve.to(origin) : (origin - min) / (max - min), 0, 1) * SWEEP
  return (
    <span className="knob" data-disabled={disabledReason !== undefined || undefined}>
      <Tooltip content={disabledReason ?? `${label} ${format(value)}`}>
        <span
          ref={dial}
          className="knob-dial"
          {...aria(props)}
          {...handlers}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && caption && disabledReason === undefined) {
              event.preventDefault()
              setTyping(true)
            } else handlers.onKeyDown?.(event)
          }}
          style={colour ? ({ '--dial': colour } as CSSProperties) : undefined}
        >
          <svg viewBox="0 0 32 32" aria-hidden>
            <path className="knob-track" d={arc(-SWEEP / 2, SWEEP / 2)} />
            {Math.abs(angle - zero) > 0.5 && <path className="knob-value" d={arc(zero, angle)} />}
            <path className="knob-hand" d={`M ${point(angle, 4)} L ${point(angle, 8.5)}`} />
          </svg>
          <span className="knob-cap" style={{ rotate: `${angle.toFixed(1)}deg` }} />
        </span>
      </Tooltip>
      {caption && (
        <>
          <span className="knob-label" aria-hidden>
            {label}
          </span>
          <DialValue {...props} className="knob-text" typing={typing} onTyping={setTyping} dial={dial} />
        </>
      )}
    </span>
  )
}

/** A vertical fader on a decibel-like curve, with a meter beside it when given one. */
export function Fader(props: DialProps & { colour?: string }) {
  const { position, handlers } = useDial({ ...props, travel: -9.2 })
  return (
    <span
      className="fader"
      {...aria(props, 'vertical')}
      {...handlers}
      style={{ '--position': position, ...(props.colour ? { '--dial': props.colour } : {}) } as CSSProperties}
    >
      <span className="fader-track" />
      <span className="fader-cap" />
    </span>
  )
}
/** Channel level: unity at three quarters of the travel, as on a desk. */
export const levelCurve = {
  to: (v: number) => (v <= 0 ? 0 : clamp((v / 2) ** (1 / 2.41), 0, 1)),
  from: (p: number) => 2 * p ** 2.41,
}
export const showLevel = (v: number) => (v <= 0.0005 ? '−∞ dB' : `${(20 * Math.log10(v)).toFixed(1).replace('-', '−')} dB`)
export const showPan = (v: number) => (Math.abs(v) < 0.005 ? 'C' : `${v < 0 ? 'L' : 'R'} ${Math.round(Math.abs(v) * 100)}`)
export const showPercent = (v: number) => `${Math.round(v * 100)} %`
