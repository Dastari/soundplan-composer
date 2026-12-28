// An insert rack: slots that open their own editor.
import { Button } from 'glass-ux/button'
import { Menu } from 'glass-ux/menu'
import { Popover } from 'glass-ux/popover'
import { Segmented } from 'glass-ux/segmented'
import type { Insert } from 'soundplan'
import { chosenIn, curveOf, describeInsert, INSERTS, INSERT_TYPES, nameOf, paramsOf, responseOf, showParam, valueIn } from '~/model/inserts'
import { addInsert, chooseInsert, moveInsert, removeInsert, setInsert, type StripDraft } from '~/model/strip'
import { IconArrowDown, IconArrowUp, IconAutomation, IconPlus, IconTrash } from '~/studio/icons'
import { Canvas, type Draw } from './canvas'
import { Knob } from './dial'

export interface ChainProps {
  /** Whose chain this is, for assistive technology. */
  owner: string
  inserts: readonly Insert[] | undefined
  /** Automation keys that are drawn, such as "0.hz". */
  drawn?: readonly string[]
  edit: (label: string, change: (strip: StripDraft) => void, key?: string) => void
  /** Show the lane of a parameter. */
  onAutomate?: (id: string) => void
  colour?: string
}

const FREQUENCIES = Float32Array.from({ length: 160 }, (_, i) => 20 * 1000 ** (i / 159))
/** What an insert does to the sound: its frequency response, or output against input. */
function Response({ inserts, index }: { inserts: readonly Insert[]; index: number }) {
  const insert = inserts[index]!
  const tone = ['eq', 'filter', 'cabinet'].includes(insert.type)
  const shaped = ['compressor', 'saturation', 'amp', 'highGain'].includes(insert.type)
  if (!tone && !shaped) return null
  const draw: Draw = (g, { width, height }, t) => {
    g.fillStyle = t.well
    g.fillRect(0, 0, width, height)
    if (tone) {
      const y = (db: number) => height / 2 - (db / 20) * (height / 2)
      const x = (hz: number) => (Math.log10(hz / 20) / 3) * width
      g.fillStyle = t.wellLine
      for (const hz of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) g.fillRect(x(hz), 0, 1, height)
      for (const db of [-12, 0, 12]) g.fillRect(0, y(db), width, 1)
      g.font = `${t.rem * 0.625}px ${t.sans}`
      g.fillStyle = t.faint
      for (const [hz, label] of [[100, '100'], [1000, '1 k'], [10000, '10 k']] as const) g.fillText(label, x(hz) + 3, height - 4)
      const plot = (chain: readonly Insert[], colour: string, wide: number, fill?: string) => {
        g.beginPath()
        responseOf(chain, FREQUENCIES).forEach((db, i) => g.lineTo((i / 159) * width, y(db)))
        g.strokeStyle = colour
        g.lineWidth = wide
        g.stroke()
        if (!fill) return
        g.lineTo(width, y(0))
        g.lineTo(0, y(0))
        g.fillStyle = fill
        g.fill()
      }
      if (inserts.length > 1) plot(inserts, t.faint, 1)
      plot([insert], t.accent, 1.75, t.accentSoft)
      return
    }
    g.fillStyle = t.wellLine
    for (let i = 1; i < 4; i++) {
      g.fillRect((width * i) / 4, 0, 1, height)
      g.fillRect(0, (height * i) / 4, width, 1)
    }
    g.strokeStyle = t.faint
    g.beginPath()
    g.moveTo(0, height)
    g.lineTo(width, 0)
    g.stroke()
    g.strokeStyle = t.accent
    g.lineWidth = 1.75
    g.beginPath()
    for (let px = 0; px <= width; px += 2) {
      const p = px / width
      let out: number
      if (insert.type === 'compressor') {
        const { threshold, ratio, knee = 30 } = insert
        const db = -60 + p * 60
        const over = db - threshold
        const level = over <= 0 ? db : over >= knee || knee === 0 ? threshold + over / ratio : db + ((1 / ratio - 1) * over ** 2) / (2 * Math.max(1, knee))
        out = (Math.min(level, db) + 60) / 60
      } else if (insert.type === 'highGain') {
        // Two stages that saturate one after the other, the first one softly.
        const first = Math.tanh(p * 10 ** ((insert.input ?? 0) / 20) * 3)
        out = Math.tanh(first * 10 ** (insert.drive / 20)) * 0.92 * Math.min(1, 10 ** ((insert.output ?? 0) / 20))
      } else {
        const { drive } = insert as Extract<Insert, { type: 'saturation' | 'amp' }>
        out = Math.tanh(p * drive * 2) / Math.sqrt(Math.max(1, drive))
      }
      g.lineTo(px, height - Math.max(0, Math.min(1, out)) * height)
    }
    g.stroke()
  }
  return (
    <div className="chain-graph" role="img" aria-label={tone ? 'Frequency response' : 'Output against input'}>
      <Canvas draw={draw} />
    </div>
  )
}

export function InsertEditor({ inserts, index, edit, onAutomate, drawn }: ChainProps & { index: number }) {
  const insert = inserts?.[index]
  if (!insert) return null
  const { choice } = INSERTS[insert.type]
  const name = nameOf(insert)
  const params = paramsOf(insert)
  return (
    <div className="chain-editor">
      <Response inserts={inserts!} index={index} />
      {choice && (
        <Segmented
          {...{ size: 'sm', block: true, value: chosenIn(insert)!.value }}
          aria-label={choice.label}
          options={choice.options.map(({ value, short }) => ({ value, label: short }))}
          onValueChange={(v) => edit(`Change ${name.toLowerCase()}`, (s) => chooseInsert(s, index, choice, v))}
        />
      )}
      <div className="chain-knobs">
        {params.map((p) => {
            const lane = `${index}.${p.key}`
            const set = p.automated && drawn?.includes(lane)
            return (
              <Knob
                key={p.key}
                {...{ label: p.label, value: valueIn(insert, p), min: p.min, max: p.max, step: p.step, reset: p.value }}
                {...{ curve: curveOf(p), format: (v: number) => showParam(v, p.unit) }}
                {...(p.min < 0 && p.max > 0 ? { origin: 0 } : {})}
                {...(set ? { disabledReason: `${p.label} follows its automation` } : {})}
                onChange={(v) => edit(`Change ${name.toLowerCase()}`, (s) => setInsert(s, index, p.key, v), `${index}-${p.key}`)}
              />
            )
          })}
      </div>
      <div className="chain-actions">
        <Button {...{ size: 'sm', variant: 'ghost', icon: <IconArrowUp />, tooltip: 'Move earlier' }} aria-label="Move earlier" {...(index ? {} : { disabledReason: 'Already first' })} onClick={() => edit('Move insert', (s) => moveInsert(s, index, index - 1))} />
        <Button {...{ size: 'sm', variant: 'ghost', icon: <IconArrowDown />, tooltip: 'Move later' }} aria-label="Move later" {...(index < inserts!.length - 1 ? {} : { disabledReason: 'Already last' })} onClick={() => edit('Move insert', (s) => moveInsert(s, index, index + 1))} />
        {onAutomate && (
          <Menu.Root>
            <Menu.Trigger render={<Button {...{ size: 'sm', variant: 'ghost', icon: <IconAutomation />, tooltip: 'Automate' }} aria-label="Automate" />} />
            <Menu.Popup>
              {params
                .filter((p) => p.automated)
                .map((p) => (
                  <Menu.Item key={p.key} onClick={() => onAutomate(`${index}.${p.key}`)}>
                    {p.label}
                  </Menu.Item>
                ))}
            </Menu.Popup>
          </Menu.Root>
        )}
        <Button className="ml-auto" {...{ size: 'sm', variant: 'ghost', icon: <IconTrash /> }} onClick={() => edit('Remove insert', (s) => removeInsert(s, index))}>
          Remove
        </Button>
      </div>
    </div>
  )
}

export function Chain(props: ChainProps) {
  const { owner, inserts, edit, drawn } = props
  return (
    <div className="chain" role="group" aria-label={`Inserts on ${owner}`}>
      {inserts?.map((insert, i) => {
        const { label, value } = describeInsert(insert)
        return (
          <Popover.Root key={i}>
            <Popover.Trigger className="chain-slot" data-drawn={drawn?.some((d) => d.startsWith(`${i}.`)) || undefined}>
              <span>{label}</span>
              <span>{value}</span>
            </Popover.Trigger>
            <Popover.Popup title={label} side="right" align="start">
              <InsertEditor {...props} index={i} />
            </Popover.Popup>
          </Popover.Root>
        )
      })}
      <AddInsert owner={owner} onAdd={(type) => edit(`Add ${INSERTS[type].label.toLowerCase()}`, (s) => addInsert(s, type))} />
    </div>
  )
}
export function AddInsert({ owner, onAdd }: { owner: string; onAdd: (type: Insert['type']) => void }) {
  return (
    <Menu.Root>
      <Menu.Trigger className="chain-slot chain-add" aria-label={`Add an insert to ${owner}`}>
        <IconPlus size="sm" />
      </Menu.Trigger>
      <Menu.Popup>
        {INSERT_TYPES.map((type) => (
          <Menu.Item key={type} detail={INSERTS[type].detail} onClick={() => onAdd(type)}>
            {INSERTS[type].label}
          </Menu.Item>
        ))}
      </Menu.Popup>
    </Menu.Root>
  )
}
