import { Button } from 'glass-ux/button'
import { ContextMenu } from 'glass-ux/context-menu'
import { EmptyState } from 'glass-ux/empty-state'
import { Segmented } from 'glass-ux/segmented'
import { Select } from 'glass-ux/select'
import { Switch } from 'glass-ux/switch'
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { engine, setLoop } from '~/audio/engine'
import { bendThrough, wayName, WAYS } from '~/model/shapes'
import { barAt, barStart, blocksOf, clamp, firstFrom, placedNotes, positionLabel, round, timingOf, hueOf } from '~/model/song'
import { IconAutomation, IconEdit, IconTrash, IconZoomIn, IconZoomOut } from '~/studio/icons'
import { channelLanes, layerLanes, openLane, songLanes, useLane, valueAt, type Lane, type Point } from '~/studio/lanes'
import { edit, gesture, setStudio, studio, useSong, useStudio } from '~/studio/store'
import { Num, PanelBar } from '~/ui/bits'
import { drag, type Draw } from '~/ui/canvas'
import { Playhead } from '~/ui/playhead'
import { partColour, useTheme } from '~/ui/theme'
import { drawGrid, drawRuler, type Axis } from '~/ui/timeline'
import { ScrollCanvas } from './tracker'

type Tool = 'point' | 'draw'
const shaped = (step: number, value: number, way?: Point[2]): Point => (way === undefined ? [step, value] : [step, value, way])
const sorted = (points: readonly Point[]) => {
  const byStep = new Map<number, Point>()
  for (const p of points) byStep.set(p[0], p)
  return [...byStep.values()].sort((a, b) => a[0] - b[0])
}

export function Automation() {
  const song = useSong()
  const { focus, channel, layer, zoom, loop, loopOn, snap } = useStudio()
  const { scope, id } = useLane()
  const theme = useTheme()
  const timing = timingOf(song)
  const scroller = useRef<HTMLDivElement>(null)
  const [tool, setTool] = useState<Tool>('point')
  const [chosen, setChosen] = useState<number | null>(null)
  const [hover, setHover] = useState<{ step: number; value: number } | null>(null)
  const { rem } = theme

  const general = songLanes(song)
  const own = focus === 'channel' ? channelLanes(song, channel) : layerLanes(song, layer)
  const lane: Lane | undefined = (scope === 'song' ? general : own).find((l) => l.id === id) ?? own[0] ?? general[0]
  const whole = !!lane && general.includes(lane)
  const selected = scope === 'song' && whole ? 'song' : 'part'

  const ruler = Math.round(rem * 1.5)
  const scale = Math.round(rem * 3.75)
  const perStep = (zoom * (rem / 16)) / song.stepsPerBeat
  const width = scale + timing.lengthSteps * perStep + rem * 4
  const x = (step: number) => scale + step * perStep - (scroller.current?.scrollLeft ?? 0)
  const pad = Math.round(rem * 0.75)
  const yOf = (value: number, height: number) => ruler + pad + (1 - clamp(lane!.curve.to(value), 0, 1)) * (height - ruler - pad * 2)
  const valueOf = (py: number, height: number) => {
    const p = clamp(1 - (py - ruler - pad) / (height - ruler - pad * 2), 0, 1)
    const { min, max, step, curve } = lane!
    return clamp(round(Math.round(curve.from(p) / step) * step, 5), min, max)
  }

  useLayoutEffect(() => setChosen(null), [lane?.id, lane?.group])
  useLayoutEffect(() => {
    const box = scroller.current
    if (!box) return
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      zoomTo(studio().zoom * Math.exp(-e.deltaY * 0.004), e.clientX - box.getBoundingClientRect().left - scale)
    }
    box.addEventListener('wheel', wheel, { passive: false })
    return () => box.removeEventListener('wheel', wheel)
  })
  const zoomTo = (next: number, anchor?: number) => {
    const box = scroller.current
    if (!box) return
    const value = clamp(next, 0.75, 160)
    const at = anchor ?? (box.clientWidth - scale) / 2
    const step = (box.scrollLeft + at) / perStep
    setStudio({ zoom: value })
    requestAnimationFrame(() => (box.scrollLeft = step * ((value * (rem / 16)) / song.stepsPerBeat) - at))
  }

  if (!lane)
    return (
      <div className="studio-panel">
        <EmptyState icon={<IconAutomation />}>Select a channel or layer.</EmptyState>
      </div>
    )

  /** The middle of every line that can be bent, where a handle fits. */
  const handles = (height: number) =>
    lane.shape !== 'bent'
      ? []
      : lane.points.flatMap(([step, value, way], i) => {
          const next = lane.points[i + 1]
          if (!next || way === 'hold') return []
          const middle = (step + next[0]) / 2
          const [px, py] = [x(middle), yOf(valueAt(lane, song, middle), height)]
          return x(next[0]) - x(step) < 34 || Math.abs(yOf(value, height) - yOf(next[1], height)) < 14 ? [] : [{ i, px, py }]
        })
  const write = (points: readonly Point[], label: string) => edit(label, (doc) => lane.write(doc.song, sorted(points)))
  const draw: Draw = (g, view, t) => {
    const box = scroller.current
    if (!box) return
    const axis: Axis = { timing, x, perStep, from: box.scrollLeft / perStep, to: (box.scrollLeft + view.width - scale) / perStep }
    const y = (v: number) => yOf(v, view.height)
    drawGrid(g, axis, ruler, view.height, t, snap)
    // The part itself, faintly, so a curve can be placed against its notes.
    if (!whole && focus === 'channel') {
      const notes = placedNotes(song, channel)
      const pitches = notes.map((n) => n.midi)
      const [low, high] = [Math.min(...pitches), Math.max(...pitches)]
      g.fillStyle = partColour(t, hueOf(song, channel))
      g.globalAlpha = 0.22
      const room = view.height - ruler - pad * 4
      for (let i = firstFrom(notes, axis.from - 400); i < notes.length && notes[i]!.start < axis.to; i++) {
        const n = notes[i]!
        g.fillRect(x(n.start), ruler + pad * 2 + (1 - (n.midi - low) / Math.max(12, high - low)) * room, Math.max(1.5, n.length * perStep - 1), 3)
      }
      g.globalAlpha = 1
      for (const b of blocksOf(song, channel)) {
        g.fillStyle = t.lineStrong
        g.fillRect(Math.round(x(b.start)), ruler, 1, view.height)
      }
    }
    g.font = `${Math.round(rem * 0.6875)}px ${t.sans}`
    g.textBaseline = 'middle'
    const marks = lane.choices?.map((c) => c.value) ?? [0, 0.25, 0.5, 0.75, 1].map(lane.curve.from)
    for (const v of marks) {
      g.fillStyle = t.wellLine
      g.fillRect(scale, Math.round(y(v)), view.width, 1)
    }
    const colour = whole ? t.accent : partColour(t, focus === 'channel' ? hueOf(song, channel) : song.channels.length + layer)
    const end = Math.min(view.width, x(timing.lengthSteps))
    // The curve, sampled, so tempo maps and ramps in seconds draw as they sound.
    g.save()
    g.beginPath()
    g.rect(scale, ruler, view.width, view.height)
    g.clip()
    const drawn = lane.points.length > 0
    g.beginPath()
    for (let px = scale; px <= end; px += 1.5) g.lineTo(px, y(valueAt(lane, song, axis.from + (px - scale) / perStep)))
    g.strokeStyle = drawn ? colour : t.faint
    g.lineWidth = 1.75
    if (!drawn) g.setLineDash([5, 4])
    g.stroke()
    g.setLineDash([])
    if (drawn) {
      const zero = y(lane.min < 0 && lane.max > 0 && !lane.choices ? 0 : lane.min)
      g.lineTo(end, zero)
      g.lineTo(scale, zero)
      g.fillStyle = colour
      g.globalAlpha = 0.14
      g.fill()
      g.globalAlpha = 1
    }
    for (const { px, py } of handles(view.height)) {
      g.beginPath()
      g.moveTo(px, py - 4)
      g.lineTo(px + 4, py)
      g.lineTo(px, py + 4)
      g.lineTo(px - 4, py)
      g.closePath()
      g.fillStyle = t.well
      g.fill()
      g.strokeStyle = colour
      g.lineWidth = 1.25
      g.stroke()
    }
    lane.points.forEach(([step, value], i) => {
      const [px, py] = [x(step), y(value)]
      if (px < scale - 8 || px > view.width + 8) return
      const on = chosen === i
      g.beginPath()
      g.arc(px, py, on ? 5.5 : 4.25, 0, 7)
      g.fillStyle = on ? t.text : t.well
      g.fill()
      g.strokeStyle = colour
      g.lineWidth = 2
      g.stroke()
    })
    g.restore()
    if (end < view.width) {
      g.fillStyle = t.canvas
      g.globalAlpha = 0.7
      g.fillRect(end, ruler, view.width, view.height)
      g.globalAlpha = 1
    }
    if (hover) {
      const text = `${positionLabel(timing, hover.step)}   ${lane.show(hover.value)}`
      const w = g.measureText(text).width + 12
      const px = clamp(x(hover.step) + 10, scale, view.width - w - 4)
      const py = clamp(y(hover.value) - 16, ruler + 10, view.height - 14)
      g.fillStyle = t.raised
      g.strokeStyle = t.lineStrong
      g.lineWidth = 1
      g.beginPath()
      g.roundRect(px, py - 10, w, 20, 4)
      g.fill()
      g.stroke()
      g.fillStyle = t.text
      g.fillText(text, px + 6, py + 0.5)
    }
    g.fillStyle = t.surface
    g.fillRect(0, 0, scale, view.height)
    g.fillStyle = t.muted
    g.textAlign = 'right'
    for (const v of marks) g.fillText(lane.show(v), scale - 6, clamp(y(v), ruler + 8, view.height - 8))
    g.textAlign = 'left'
    drawRuler(g, axis, scale, ruler, view.width, t, loop, loopOn)
    g.fillStyle = t.surface
    g.fillRect(0, 0, scale, ruler)
    g.fillStyle = t.lineStrong
    g.fillRect(scale - 1, 0, 1, view.height)
    g.fillRect(0, ruler - 1, scale, 1)
  }

  // ---- Pointing ----------------------------------------------------------------------------------
  const onGrid = (raw: number, free = false) => {
    const inside = Math.min(raw, timing.lengthSteps - 1e-6)
    const from = barStart(timing, barAt(timing, inside))
    const beat = timing.beatAt(inside)
    const grid = lane.onBeat ? beat : free ? 1 : snap * perStep >= 6 ? snap : beat
    return clamp(from + Math.round((raw - from) / grid) * grid, 0, timing.lengthSteps - (lane.onBeat ? 1 : 0))
  }
  const locate = (e: { clientX: number; clientY: number }, free = false) => {
    const box = scroller.current!
    const rect = box.getBoundingClientRect()
    const [px, py] = [e.clientX - rect.left, e.clientY - rect.top]
    const raw = clamp((px - scale + box.scrollLeft) / perStep, 0, timing.lengthSteps)
    const step = onGrid(raw, free)
    const near = lane.points.findIndex(([s, v]) => Math.hypot(x(s) - px, yOf(v, box.clientHeight) - py) < 9)
    const handle = near < 0 ? handles(box.clientHeight).find((h) => Math.hypot(h.px - px, h.py - py) < 8)?.i : undefined
    return { px, py, raw, step, value: valueOf(py, box.clientHeight), near: near < 0 ? null : near, handle, height: box.clientHeight, width: box.clientWidth }
  }
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const at = locate(event)
    if (at.px > at.width || at.py > at.height || at.px < scale) return
    if (at.py < ruler) {
      const anchor = barAt(timing, Math.min(at.raw, timing.lengthSteps - 1e-6))
      let moved = false
      drag(
        event,
        (e) => {
          const bar = barAt(timing, Math.min(locate(e).raw, timing.lengthSteps - 1e-6))
          moved ||= bar !== anchor
          if (moved) setLoop({ from: barStart(timing, Math.min(anchor, bar)), to: barStart(timing, Math.max(anchor, bar) + 1) })
        },
        () => !moved && engine.seek(at.step),
      )
      return
    }
    if (tool === 'draw') {
      const g = gesture('Draw ' + lane.label.toLowerCase())
      let points = [...lane.points]
      let last = at
      const put = (to: typeof at) => {
        const [a, b] = [Math.min(last.step, to.step), Math.max(last.step, to.step)]
        points = sorted([...points.filter(([s]) => s < a || s > b || s === last.step), [to.step, to.value]])
        last = to
        g.update((doc) => lane.write(doc.song, points))
        setHover({ step: to.step, value: to.value })
      }
      put(at)
      drag(event, (e) => put(locate(e, e.shiftKey)), () => (g.end(), setHover(null)))
      return
    }
    if (at.handle !== undefined) {
      const { handle } = at
      const [[, from], [, to]] = [lane.points[handle]!, lane.points[handle + 1]!]
      const g = gesture('Bend line')
      setChosen(handle)
      drag(
        event,
        (e) => {
          const way = bendThrough((locate(e).value - from) / (to - from))
          g.update((doc) => lane.write(doc.song, lane.points.map((p, i) => (i === handle ? shaped(p[0], p[1], way) : p))))
        },
        () => g.end(),
      )
      return
    }
    const g = gesture(at.near === null ? 'Add point' : 'Move point')
    const added = at.near === null
    const base = added ? sorted([...lane.points, [at.step, at.value]]) : [...lane.points]
    const index = added ? base.findIndex(([s]) => s === at.step) : at.near!
    const [originStep, originValue, way] = base[index]!
    setChosen(index)
    if (added) g.update((doc) => lane.write(doc.song, base))
    setHover({ step: originStep, value: originValue })
    drag(
      event,
      (e) => {
        const to = locate(e, e.shiftKey)
        if (!added && Math.hypot(to.px - at.px, to.py - at.py) < 3) return
        const fixed = lane.fromStart && index === 0 && originStep === 0
        // A point stays between its neighbours.
        const step = fixed ? 0 : clamp(to.step, (base[index - 1]?.[0] ?? -1) + 1, (base[index + 1]?.[0] ?? timing.lengthSteps + 1) - 1)
        const moved = shaped(step, to.value, way)
        g.update((doc) => lane.write(doc.song, base.map((p, i) => (i === index ? moved : p))))
        setHover({ step, value: to.value })
      },
      () => {
        g.end()
        setHover(null)
      },
    )
  }
  const remove = (index: number | null) => {
    if (index === null) return
    write(lane.points.filter((_, i) => i !== index), 'Delete point')
    setChosen(null)
  }
  const change = (index: number, step: number, value: number, way?: Point[2]) => {
    const next = shaped(step, clamp(value, lane.min, lane.max), way)
    const points = sorted(lane.points.map((p, i) => (i === index ? next : p)))
    edit('Change point', (doc) => lane.write(doc.song, points), `point-${lane.group}-${lane.id}-${index}`)
    setChosen(points.findIndex(([s]) => s === step))
  }
  const point = chosen === null ? undefined : lane.points[chosen]
  const ramped = point?.[2] !== undefined
  const canRamp = !!point && (lane.shape === 'ramp' ? chosen !== 0 : chosen !== lane.points.length - 1)
  const setRamp = (on: boolean) => point && change(chosen!, point[0], point[1], on ? (lane.shape === 'ramp' ? true : 0) : undefined)
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const take = (run: () => void) => {
      e.preventDefault()
      e.stopPropagation()
      run()
    }
    const big = e.shiftKey ? 10 : 1
    const grid = lane.onBeat ? song.stepsPerBeat : e.shiftKey ? 1 : snap
    if (e.key === ',' || e.key === '.') take(() => lane.points.length && setChosen(((chosen ?? (e.key === '.' ? -1 : 0)) + (e.key === '.' ? 1 : -1) + lane.points.length) % lane.points.length))
    else if (e.key === 'Enter' && !point) take(() => write([...lane.points, [studio().cursor.step, valueAt(lane, song, studio().cursor.step)]], 'Add point'))
    else if (!point) return
    else if (e.key === 'Delete' || e.key === 'Backspace') take(() => remove(chosen))
    else if ((e.key === '[' || e.key === ']') && lane.shape === 'bent')
      take(() => change(chosen!, point[0], point[1], round(clamp((typeof point[2] === 'number' ? point[2] : 0) + (e.key === ']' ? 0.1 : -0.1), -1, 1), 2) || undefined))
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const by = lane.choices ? 1 / 1 : (0.01 * big)
      const up = e.key === 'ArrowUp' ? 1 : -1
      take(() => change(chosen!, point[0], lane.choices ? point[1] + up : round(lane.curve.from(clamp(lane.curve.to(point[1]) + up * by, 0, 1)), 4), point[2]))
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      take(() => {
        const step = point[0] + (e.key === 'ArrowRight' ? grid : -grid)
        const free = !lane.points.some(([s], i) => i !== chosen && s === step)
        if (free && step >= 0 && step <= timing.lengthSteps && !(lane.fromStart && chosen === 0)) change(chosen!, step, point[1], point[2])
      })
  }

  const item = (l: Lane, into: 'song' | 'part') => (
    <button key={l.id} type="button" className="lane-item" aria-pressed={selected === into && l.id === lane.id && l.group === lane.group} data-drawn={l.points.length > 0 || undefined} onClick={() => openLane(into, l.id)}>
      <span>{l.label}</span>
      {l.points.length > 0 && <span aria-label={`${l.points.length} points`}>{l.points.length}</span>}
    </button>
  )
  return (
    <div className="studio-panel">
      <PanelBar
        label="Automation tools"
        end={
          <span className="bar-buttons">
            <Button {...{ size: 'sm', variant: 'ghost', icon: <IconZoomOut />, tooltip: 'Zoom out' }} aria-label="Zoom out" onClick={() => zoomTo(zoom / 1.4)} />
            <Button {...{ size: 'sm', variant: 'ghost', icon: <IconZoomIn />, tooltip: 'Zoom in' }} aria-label="Zoom in" onClick={() => zoomTo(zoom * 1.4)} />
          </span>
        }
      >
        <Segmented
          size="sm"
          aria-label="Tool"
          options={[
            { value: 'point', label: 'Points', icon: <IconAutomation /> },
            { value: 'draw', label: 'Draw', icon: <IconEdit /> },
          ]}
          value={tool}
          onValueChange={(v) => setTool(v as Tool)}
        />
        <span className="bar-field" data-off={!point || undefined}>
          <span>Point</span>
          <span className="lane-place">{point ? positionLabel(timing, point[0]) : '–'}</span>
          <Num
            {...{ label: 'Value of the selected point', value: point && round(point[1], 3), min: lane.min, max: lane.max, step: lane.step, placeholder: '–' }}
            onChange={(v) => v !== undefined && point && change(chosen!, point[0], v, point[2])}
          />
        </span>
        {lane.shape === 'bent' && (
          <Select
            {...{ size: 'sm', width: 'short', value: point ? wayName(point[2]) : null, placeholder: 'Line' }}
            aria-label="Line after the selected point"
            disabled={!point || chosen === lane.points.length - 1}
            options={WAYS.map(({ value, label }) => ({ value, label }))}
            onValueChange={(v) => v && point && change(chosen!, point[0], point[1], WAYS.find((w) => w.value === v)!.way || undefined)}
          />
        )}
        {(lane.shape === 'ramp' || lane.shape === 'steps') && (
          <span className="bar-field">
            <span>{lane.shape === 'ramp' ? 'Ramp to it' : 'Ramp from it'}</span>
            <Switch size="sm" aria-label={lane.shape === 'ramp' ? 'Ramp to this point' : 'Ramp from this point'} checked={ramped} disabled={!canRamp} onCheckedChange={setRamp} />
          </span>
        )}
        <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash /> }} {...(lane.points.length ? {} : { disabledReason: 'Nothing is drawn' })} onClick={() => (write([], 'Clear ' + lane.label.toLowerCase()), setChosen(null))}>
          Clear
        </Button>
      </PanelBar>
      <div className="automation">
        <nav className="lane-list" aria-label="Lanes">
          {own.length > 0 && <h3>{own[0]!.group}</h3>}
          {own.map((l) => item(l, 'part'))}
          <h3>Song</h3>
          {general.filter((l) => l.group === 'Song').map((l) => item(l, 'song'))}
          <h3>Master</h3>
          {general.filter((l) => l.group === 'Master').map((l) => item(l, 'song'))}
        </nav>
        <ContextMenu.Root>
          <ContextMenu.Trigger
            render={
              <div
                {...{ ref: scroller, className: 'lanes', tabIndex: 0, role: 'application', onKeyDown, onPointerDown }}
                aria-label={`${lane.group}, ${lane.label}`}
                aria-description="Comma and full stop move between points. Arrow keys move a point, square brackets bend the line after it, Delete removes it and Enter adds one at the cursor."
                onDoubleClick={(e) => remove(locate(e).near)}
                onContextMenu={(e) => setChosen(locate(e).near)}
                onPointerMove={(e) => {
                  if (e.buttons) return
                  const at = locate(e)
                  e.currentTarget.style.cursor = at.py < ruler ? 'pointer' : at.near !== null ? 'grab' : at.handle !== undefined ? 'ns-resize' : 'crosshair'
                }}
              />
            }
          >
            <div style={{ width, height: '100%', position: 'relative' }}>
              <div className="sticky-view">
                <ScrollCanvas draw={draw} live={false} scroller={scroller} />
                <Playhead {...{ scroller, perStep }} left={scale} snap={onGrid} />
              </div>
            </div>
          </ContextMenu.Trigger>
          <ContextMenu.Popup>
            <ContextMenu.Item icon={<IconTrash />} disabledReason={point ? null : 'Point at a point first'} onClick={() => remove(chosen)}>
              Delete point
            </ContextMenu.Item>
            {lane.choices?.map((c) => (
              <ContextMenu.CheckboxItem key={c.value} checked={point?.[1] === c.value} disabledReason={point ? null : 'Point at a point first'} onCheckedChange={() => point && change(chosen!, point[0], c.value, point[2])}>
                {c.label}
              </ContextMenu.CheckboxItem>
            ))}
            {(lane.shape === 'ramp' || lane.shape === 'steps') && (
              <ContextMenu.CheckboxItem checked={ramped} disabledReason={canRamp ? null : lane.shape === 'ramp' ? 'Point at a later point first' : 'Point at an earlier point first'} onCheckedChange={setRamp}>
                {lane.shape === 'ramp' ? 'Ramp to it' : 'Ramp from it'}
              </ContextMenu.CheckboxItem>
            )}
            {lane.shape === 'bent' &&
              WAYS.map(({ value, label, way }) => (
                <ContextMenu.CheckboxItem
                  key={value}
                  checked={!!point && wayName(point[2]) === value}
                  disabledReason={point && chosen !== lane.points.length - 1 ? null : 'Point at a point with a line after it first'}
                  onCheckedChange={() => point && change(chosen!, point[0], point[1], way || undefined)}
                >
                  {label}
                </ContextMenu.CheckboxItem>
              ))}
          </ContextMenu.Popup>
        </ContextMenu.Root>
      </div>
      <span className="sr-only" aria-live="polite">
        {point ? `Point ${chosen! + 1} of ${lane.points.length}, ${positionLabel(timing, point[0])}, ${lane.show(point[1])}` : ''}
      </span>
    </div>
  )
}
