import { Button } from 'glass-ux/button'
import { SwatchPicker } from 'glass-ux/swatch-picker'
import { Combobox } from 'glass-ux/combobox'
import { EmptyState } from 'glass-ux/empty-state'
import type { RowEffects } from 'soundplan'
import { engine } from '~/audio/engine'
import { FX_CODES } from '~/model/fx-codes'
import { bankInstruments } from '~/model/files'
import {
  barAt, barStart, blockAt, blocksOf, channelLabel, clamp, compile, mapNotes, midiName, placedNotes, positionLabel, round, safeMidi, soundName,
  timingOf, usesOf, type Placed,
  hueOf, lookOf,
} from '~/model/song'
import { changeNotes, editBlock, editChannel, renamePattern, resizePattern, selected, transpose, uniqueBlock } from '~/studio/commands'
import { IconInspector, IconLink, IconPlay, IconTrash } from '~/studio/icons'
import { editSong, studio, useSong, useStudio } from '~/studio/store'
import { showPanel } from '~/studio/ui-state'
import { Group, Num, Prop, PropNum, PropSelect, PropSlide, PropSwitch, PropText } from '~/ui/bits'
import { partVar } from '~/ui/theme'

const shared = <T,>(list: readonly Placed[], read: (n: Placed) => T): T | undefined => {
  const first = read(list[0]!)
  return list.every((n) => read(n) === first) ? first : undefined
}
export const instrumentNames = () => Object.keys({ ...bankInstruments, ...studio().doc.instruments })
const instrumentOptions = () => instrumentNames().map((n) => ({ value: n, label: soundName(n), detail: n }))

function NoteGroup({ notes }: { notes: readonly Placed[] }) {
  const song = useSong()
  const { channel, doc } = useStudio()
  const sampled = song.channels[channel]?.sample !== undefined
  const timing = timingOf(song)
  const first = notes[0]!
  const many = notes.length > 1
  const keys = new Set(notes.map((n) => n.key))
  const picked = useStudio((s) => s.notes.length > 0 || s.range !== null)
  const change: typeof changeNotes = (label, recipe, key) => {
    if (picked) return changeNotes(label, recipe, key)
    editSong(label, (s) => void mapNotes(s, keys, recipe), key && `${key}-${first.key}`)
  }
  const setFx = (key: keyof RowEffects, value: unknown) =>
    change(
      'Change effect',
      (n) => {
        const { [key]: _, ...rest } = n.fx ?? {}
        const next = value === undefined ? rest : { ...rest, [key]: value }
        // Soundplan plays either a curve or a bend, not both on one note.
        if (value !== undefined && (key === 'bendCents' || key === 'slideCents')) delete (next as RowEffects & { pitchCurve?: unknown }).pitchCurve
        return { ...n, fx: next as RowEffects }
      },
      'fx-' + key,
    )
  const midi = shared(notes, (n) => n.midi)
  const problem = compile(song, doc.conditions).error
  return (
    <Group
      title={many ? `${notes.length} notes` : 'Note'}
      end={
        !many && song.channels[channel] ? (
          <Button {...{ size: 'sm', variant: 'ghost', icon: <IconPlay />, tooltip: 'Hear this note' }} aria-label="Hear this note" onClick={() => void engine.tap(song.channels[channel]!, first.midi, first.velocity, 0.8, first.fx)} />
        ) : undefined
      }
    >
      {!many && (
        <Prop label="Starts">
          <span className="prop-text">{positionLabel(timing, first.start)}</span>
        </Prop>
      )}
      <PropText
        {...{ label: 'Pitch', value: midi === undefined ? '' : midiName(midi), placeholder: 'Mixed' }}
        onCommit={(text) => {
          const next = safeMidi(text.trim().replace(/^./, (c) => c.toUpperCase()))
          if (!Number.isNaN(next)) change('Change pitch', (n) => ({ ...n, midi: next }))
        }}
      />
      <PropNum {...{ label: 'Length', value: shared(notes, (n) => n.length), min: 1, max: 65536, unit: 'steps', placeholder: 'Mixed' }} onChange={(v) => v && change('Change length', (n) => ({ ...n, length: v }), 'length')} />
      <PropSlide
        {...{ label: 'Velocity', value: Math.round((shared(notes, (n) => n.velocity) ?? notes.reduce((s, n) => s + n.velocity, 0) / notes.length) * 100), min: 1, max: 100, step: 1 }}
        onChange={(v) => change('Change velocity', (n) => ({ ...n, velocity: v / 100 }), 'velocity')}
      />
      {many && (
        <Prop label="Transpose">
          <span className="prop-steps">
            {[-12, -1, 1, 12].map((n) => (
              <Button key={n} {...{ size: 'sm', variant: 'secondary' }} onClick={() => transpose(n)}>
                {`${n > 0 ? '+' : '−'}${Math.abs(n)}`}
              </Button>
            ))}
          </span>
        </Prop>
      )}
      {FX_CODES.filter((c) => sampled || !c.sampled).map((c) => (
        <PropNum
          key={c.key}
          {...{ label: c.label, min: c.min, max: c.max, step: c.step, unit: c.unit, placeholder: '–' }}
          value={shared(notes, (n) => n.fx?.[c.key] as number | undefined)}
          onChange={(v) => setFx(c.key, c.whole && v !== undefined ? Math.round(v) : v)}
        />
      ))}
      {sampled && (
        <>
          <Prop label="Sound">
            <Combobox
              {...{ size: 'sm', width: 'full', placeholder: 'Same as the channel' }}
              aria-label="Sound for this note"
              options={instrumentOptions()}
              value={shared(notes, (n) => n.fx?.sample) ?? null}
              onValueChange={(v) => setFx('sample', v ?? undefined)}
            />
          </Prop>
          <PropSwitch label="Grace note" checked={shared(notes, (n) => n.fx?.grace) === 1} onChange={(on) => setFx('grace', on ? 1 : undefined)} />
          {(['pitchCurve', 'gainCurve'] as const).map((key) => {
            const points = shared(notes, (n) => n.fx?.[key]?.length)
            const label = key === 'pitchCurve' ? 'Pitch curve' : 'Level curve'
            return (
              <Prop key={key} label={label}>
                <Button size="sm" variant="secondary" onClick={() => showPanel('piano')}>
                  {points ? `${points} ${points === 1 ? 'point' : 'points'}` : 'Draw'}
                </Button>
                {!!points && <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash />, tooltip: `Clear ${label.toLowerCase()}` }} aria-label={`Clear ${label.toLowerCase()}`} onClick={() => setFx(key, undefined)} />}
              </Prop>
            )
          })}
        </>
      )}
      {problem && <p className="prop-error">{problem}</p>}
    </Group>
  )
}

function BlockGroup() {
  const song = useSong()
  const { channel, block, cursor, doc } = useStudio()
  const b = block !== null ? blocksOf(song, channel)[block] : blockAt(song, channel, cursor.step)
  if (!b || (b.name.startsWith('rest-') && !song.patterns[b.name]?.notes.length)) return null
  const timing = timingOf(song)
  const uses = usesOf(song, b.name)
  const bar = barAt(timing, b.start)
  const barSteps = barStart(timing, bar + 1) - barStart(timing, bar)
  const conditions = [...new Set([...song.channels.flatMap((c) => c.patterns.flatMap((p) => (typeof p === 'string' || !p.when ? [] : [p.when]))), ...doc.conditions])]
  return (
    <Group
      title="Pattern"
      end={
        uses > 1 ? (
          <Button {...{ size: 'sm', variant: 'ghost', icon: <IconLink />, tooltip: 'An edit changes every use. Make this one its own pattern.' }} onClick={uniqueBlock}>
            {`${uses} uses`}
          </Button>
        ) : undefined
      }
    >
      <PropText label="Name" value={b.name} onCommit={(name) => renamePattern(b.name, name)} />
      <PropNum {...{ label: 'Length', value: round(b.steps / barSteps, 3), min: 1 / barSteps, max: 256, unit: 'bars' }} onChange={(v) => v && resizePattern(b.name, Math.max(1, Math.round(v * barSteps)))} />
      <PropNum {...{ label: 'Transpose', value: b.transpose, min: -60, max: 60, unit: 'st' }} onChange={(v) => editBlock('Transpose pattern', { transpose: Math.round(v ?? 0) })} />
      <PropSlide {...{ label: 'Velocity', value: Math.round(b.velocity * 100), min: 0, max: 200, step: 1, origin: 100, unit: '%' }} onChange={(v) => editBlock('Change pattern velocity', { velocity: v / 100 })} />
      <PropText {...{ label: 'Only when', value: b.when ?? '', placeholder: conditions[0] ?? 'Always' }} onCommit={(when) => editBlock('Change condition', { when: when.trim() || undefined })} />
    </Group>
  )
}

/** The part colours, in order. */
const HUES = ['Sky', 'Amber', 'Green', 'Pink', 'Yellow', 'Indigo', 'Teal', 'Red', 'Lime', 'Violet', 'Blue', 'Orange']
function ChannelGroup() {
  const song = useSong()
  const { channel: index } = useStudio()
  const channel = song.channels[index]
  if (!channel) return null
  const set = (label: string, recipe: Parameters<typeof editChannel>[1], key?: string) => editChannel(label, recipe, key)
  return (
    <>
      <Group title="Channel">
        <PropText
          label="Name"
          value={lookOf(channel).label ?? ''}
          placeholder={channelLabel({ ...channel, label: undefined } as typeof channel, index)}
          onCommit={(name) =>
            set('Rename channel', (c) => {
              const label = name.trim().slice(0, 40)
              if (label) lookOf(c).label = label
              else delete lookOf(c).label
            })
          }
        />
        <Prop label="Colour">
          <SwatchPicker
            {...{ size: 'sm', collapse: 'menu', value: String(hueOf(song, index) % HUES.length) }}
            aria-label="Colour"
            options={HUES.map((label, i) => ({ value: String(i), label, colour: partVar(i) }))}
            onValueChange={(v) => set('Change channel colour', (c) => void (lookOf(c).hue = Number(v)))}
          />
        </Prop>
      </Group>
      <Group title="Playing">
        <PropSelect
          label="Enters at"
          value={String(channel.layer ?? 0)}
          options={[
            { value: '0', label: 'Always on' },
            { value: '1', label: 'Low intensity' },
            { value: '2', label: 'Medium intensity' },
            { value: '3', label: 'Full intensity' },
          ]}
          onChange={(v) =>
            set('Change intensity layer', (c) => {
              if (v === '0') delete c.layer
              else c.layer = Number(v)
            })
          }
        />
        <PropSelect
          label="Articulation"
          value={channel.articulation ?? 'normal'}
          options={[
            { value: 'normal', label: 'From the instrument' },
            { value: 'short', label: 'Short' },
            { value: 'oneShot', label: 'One shot' },
            { value: 'ring', label: 'Rings out' },
            { value: 'bowed', label: 'Bowed' },
          ]}
          onChange={(v) =>
            set('Change articulation', (c) => {
              if (v === 'normal') delete c.articulation
              else c.articulation = v as 'short'
            })
          }
        />
        <PropNum
          {...{ label: 'Choke group', value: channel.chokeGroup, min: 1, max: 99, placeholder: 'None' }}
          onChange={(v) =>
            set('Change choke group', (c) => {
              if (v === undefined) delete c.chokeGroup
              else c.chokeGroup = Math.round(v)
            })
          }
        />
        <PropNum
          {...{ label: 'Ahead or behind', value: channel.offsetMs, min: -100, max: 100, step: 1, unit: 'ms', placeholder: '0' }}
          onChange={(v) =>
            set(
              'Change timing',
              (c) => {
                if (v) c.offsetMs = round(v, 1)
                else delete c.offsetMs
              },
              'offset',
            )
          }
        />
        <PropSwitch label="Machine-tight" checked={!!channel.locked} onChange={(on) => set('Change timing', (c) => void (on ? (c.locked = true) : delete c.locked))} />
        <PropSwitch label="With recordings" checked={!!channel.alongside} onChange={(on) => set('Play beside recordings', (c) => void (on ? (c.alongside = true) : delete c.alongside))} />
        <PropSwitch label="Optional part" checked={!!channel.optional} onChange={(on) => set('Mark as optional', (c) => void (on ? (c.optional = true) : delete c.optional))} />
      </Group>
      <Group title="Arpeggiator" end={<ArpSwitch />}>
        {channel.arp && (
          <>
            <Prop label="Every">
              <Num {...{ label: 'Steps between notes', value: channel.arp.every, min: 1, max: 4096, unit: 'steps' }} onChange={(v) => v && set('Change arpeggiator', (c) => void (c.arp!.every = Math.round(v)), 'arp-every')} />
            </Prop>
            <PropSlide {...{ label: 'Gate', value: Math.round((channel.arp.gate ?? 1) * 100), min: 5, max: 100, step: 1, unit: '%' }} onChange={(v) => set('Change arpeggiator', (c) => void (c.arp!.gate = v / 100), 'arp-gate')} />
            <PropSelect
              label="Order"
              value={channel.arp.order ?? 'up'}
              options={[
                { value: 'up', label: 'Up' },
                { value: 'down', label: 'Down' },
                { value: 'bounce', label: 'Up and down' },
              ]}
              onChange={(v) => set('Change arpeggiator', (c) => void (c.arp!.order = v as 'up'))}
            />
          </>
        )}
      </Group>
    </>
  )
}
function ArpSwitch() {
  const song = useSong()
  const { channel: index } = useStudio()
  const on = !!song.channels[index]?.arp
  return (
    <Button
      {...{ size: 'sm', variant: on ? 'soft' : 'ghost' }}
      aria-pressed={on}
      onClick={() => editChannel(on ? 'Remove arpeggiator' : 'Add arpeggiator', (c) => void (on ? delete c.arp : (c.arp = { every: Math.max(1, Math.round(song.stepsPerBeat / 4)) })))}
    >
      {on ? 'On' : 'Off'}
    </Button>
  )
}

export function Inspector() {
  const song = useSong()
  const { focus, channel, layer, notes, range, cursor, rowSteps } = useStudio()
  const part = song.channels[channel]
  if (focus === 'layer') {
    const l = song.recording?.[layer]
    return l ? (
      <div className="studio-panel studio-scroll">
        <Head title={l.name} detail={`${l.clips.length} ${l.clips.length === 1 ? 'clip' : 'clips'}`} colour={partVar(song.channels.length + layer)} />
        <LayerGroup />
      </div>
    ) : null
  }
  if (!part)
    return (
      <div className="studio-panel">
        <EmptyState icon={<IconInspector />}>Select a channel, pattern or note.</EmptyState>
      </div>
    )
  const under = () => {
    const row = placedNotes(song, channel).filter((n) => n.start >= cursor.step && n.start < cursor.step + rowSteps)
    const at = row[cursor.column]
    return at ? [at] : []
  }
  const chosen = notes.length || range ? selected() : under()
  return (
    <div className="studio-panel studio-scroll">
      <Head title={channelLabel(part, channel)} detail={part.sample ? 'Sampled' : 'Synth'} colour={partVar(hueOf(song, channel))} onOpen={() => showPanel('instrument')} />
      {chosen.length > 0 && <NoteGroup notes={chosen} />}
      <BlockGroup />
      <ChannelGroup />
    </div>
  )
}
function Head({ title, detail, colour, onOpen }: { title: string; detail: string; colour: string; onOpen?: () => void }) {
  return (
    <header className="part-head" style={{ '--part': colour } as React.CSSProperties}>
      <span className="part-swatch" />
      <h2>{title}</h2>
      <span>{detail}</span>
      {onOpen && (
        <Button size="sm" variant="ghost" onClick={onOpen}>
          Edit sound
        </Button>
      )}
    </header>
  )
}

/** How a recorded layer follows the game. */
export function LayerGroup() {
  const song = useSong()
  const { layer: index } = useStudio()
  const layer = song.recording?.[index]
  if (!layer) return null
  type Draft = NonNullable<import('~/model/song').SongDraft['recording']>[number]
  const set = (label: string, recipe: (l: Draft) => void, key?: string) => editSong(label, (s) => recipe(s.recording![index]!), key && `${key}-${index}`)
  const rename = (name: string) => {
    const to = name.trim()
    if (!to || song.recording!.some((l) => l.name === to)) return
    editSong('Rename layer', (s) => {
      const from = s.recording![index]!.name
      s.recording![index]!.name = to
      for (const section of s.sections ?? []) {
        const release = section.transition?.release
        if (release?.[from]) {
          release[to] = release[from]
          delete release[from]
        }
      }
    })
  }
  const optional = (key: 'threshold' | 'cutoff', v: number | undefined) =>
    set(
      'Change layer',
      (l) => {
        if (v === undefined) delete l[key]
        else l[key] = v
        if (key === 'cutoff' && v === undefined && l.automation) delete l.automation.cutoff
      },
      key,
    )
  return (
    <>
      <Group title="Intensity">
        <PropText label="Name" value={layer.name} onCommit={rename} />
        <PropSlide {...{ label: 'At rest', value: Math.round(layer.floor * 100), min: 0, max: 100, step: 1, unit: '%' }} onChange={(v) => set('Change level at rest', (l) => void (l.floor = v / 100), 'floor')} />
        <PropSlide {...{ label: 'At full', value: Math.round((layer.ceiling ?? 1) * 100), min: 0, max: 100, step: 1, unit: '%' }} onChange={(v) => set('Change level at full intensity', (l) => void (l.ceiling = v / 100), 'ceiling')} />
        <PropSlide {...{ label: 'Starts at', value: Math.round((layer.threshold ?? 0) * 100), min: 0, max: 99, step: 1, unit: '%' }} onChange={(v) => optional('threshold', v ? clamp(v / 100, 0, 0.99) : undefined)} />
        <PropSelect
          label="Changes on"
          value={layer.quantize}
          options={[
            { value: 'beat', label: 'The next beat' },
            { value: 'bar', label: 'The next bar' },
            { value: 'phrase', label: 'The next phrase' },
          ]}
          onChange={(v) => set('Change layer timing', (l) => void (l.quantize = v as 'beat'))}
        />
        <PropNum {...{ label: 'Fades over', value: layer.fadeBeats, min: 0.05, max: 64, step: 0.25, unit: 'beats' }} onChange={(v) => v && set('Change layer fade', (l) => void (l.fadeBeats = v), 'fade')} />
      </Group>
      <Group title="Tone">
        <PropNum {...{ label: 'Cutoff at rest', value: layer.cutoff, min: 40, max: 20000, step: 10, unit: 'Hz', placeholder: 'Open' }} onChange={(v) => optional('cutoff', v)} />
        <PropSwitch label="Half time" checked={!!layer.halfTime} onChange={(on) => set('Change half time', (l) => void (on ? (l.halfTime = true) : delete l.halfTime))} />
      </Group>
    </>
  )
}
