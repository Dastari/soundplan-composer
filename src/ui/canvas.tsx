import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type Ref } from 'react'
import { useTheme, type Theme } from './theme'

type Frame = () => void
const frames = new Set<Frame>()
let running = 0
function loop() {
  for (const frame of frames) frame()
  running = frames.size ? requestAnimationFrame(loop) : 0
}
/** Run on every animation frame while mounted. One loop serves the whole studio. */
export function useFrame(frame: Frame, active = true) {
  const latest = useRef(frame)
  useLayoutEffect(() => {
    latest.current = frame
  })
  useEffect(() => {
    if (!active) return
    const run = () => latest.current()
    frames.add(run)
    if (!running) running = requestAnimationFrame(loop)
    return () => void frames.delete(run)
  }, [active])
}

export interface Size {
  width: number
  height: number
}
export type Draw = (g: CanvasRenderingContext2D, size: Size, theme: Theme) => void

/** A sharp canvas that fills its box. It redraws when `draw` changes, and on every frame while `live`. */
export function Canvas({
  draw,
  live = false,
  className = '',
  ref,
  ...rest
}: { draw: Draw; live?: boolean; ref?: Ref<HTMLCanvasElement> } & Omit<ComponentProps<'canvas'>, 'ref'>) {
  const theme = useTheme()
  const node = useRef<HTMLCanvasElement | null>(null)
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const box = node.current!.parentElement!
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = box
      setSize((old) => (old.width === width && old.height === height ? old : { width, height }))
    }
    // A new object even at the same size. A panel that comes back into view has no refs yet when it first paints here,
    // so it must paint again.
    setSize({ width: box.clientWidth, height: box.clientHeight })
    const observer = new ResizeObserver(measure)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])
  const paint = () => {
    const canvas = node.current
    const g = canvas?.getContext('2d')
    if (!canvas || !g || !size.width || !size.height) return
    const ratio = devicePixelRatio || 1
    const [w, h] = [Math.round(size.width * ratio), Math.round(size.height * ratio)]
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    g.setTransform(ratio, 0, 0, ratio, 0, 0)
    g.clearRect(0, 0, size.width, size.height)
    draw(g, size, theme)
  }
  useLayoutEffect(paint)
  useFrame(paint, live)
  return (
    <canvas
      {...rest}
      ref={(element) => {
        node.current = element
        if (typeof ref === 'function') ref(element)
        else if (ref) ref.current = element
      }}
      className={className}
      style={{ width: size.width, height: size.height, ...rest.style }}
    />
  )
}

/** Light from above on a solid thing of the hardware look: a clip, a note, a key. The flat look has none. */
export function gloss(g: CanvasRenderingContext2D, theme: Theme, top: number, height: number, fill: () => void, strength = 1) {
  if (!theme.relief) return
  const light = g.createLinearGradient(0, top, 0, top + height)
  light.addColorStop(0, `rgb(255 255 255 / ${0.42 * strength})`)
  light.addColorStop(0.14, `rgb(255 255 255 / ${0.16 * strength})`)
  light.addColorStop(0.5, 'rgb(255 255 255 / 0)')
  light.addColorStop(0.5, 'rgb(0 0 0 / 0)')
  light.addColorStop(1, `rgb(0 0 0 / ${0.36 * strength})`)
  g.fillStyle = light
  fill()
}

/** Follow a drag until the pointer lifts, also outside the element. */
export function drag(event: { pointerId: number; currentTarget: Element }, move: (e: PointerEvent) => void, end?: (e: PointerEvent) => void) {
  const target = event.currentTarget as HTMLElement
  const { pointerId } = event
  target.setPointerCapture(pointerId)
  const onMove = (e: PointerEvent) => e.pointerId === pointerId && move(e)
  const onEnd = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return
    target.removeEventListener('pointermove', onMove)
    target.removeEventListener('pointerup', onEnd)
    target.removeEventListener('pointercancel', onEnd)
    end?.(e)
  }
  target.addEventListener('pointermove', onMove)
  target.addEventListener('pointerup', onEnd)
  target.addEventListener('pointercancel', onEnd)
}
