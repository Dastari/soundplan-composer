// A sampled instrument: which recording plays for which key and velocity, and how each one is trimmed, tuned and looped.
import { confirm } from 'glass-ux/alert-dialog'
import { Button } from 'glass-ux/button'
import { EmptyState } from 'glass-ux/empty-state'
import { Select } from 'glass-ux/select'
import { toast } from 'glass-ux/toast'
import type { Draft } from 'immer'
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import type { InstrumentMap, SongChannel, Zone } from 'soundplan'
import { detectPitch, pitchInName, smoothLoop } from '~/audio/analyse'
import { engine } from '~/audio/engine'
import { assetOf, bankInstruments } from '~/model/files'
import { clamp, midiName, replaceSound, round, slug, soundName } from '~/model/song'
import { pickFiles } from '~/studio/actions'
import { addChannel, changeSample } from '~/studio/commands'
import { IconCopy, IconFileAudio, IconPlay, IconTrash, IconUpload } from '~/studio/icons'
import { importAudio } from '~/studio/session'
import { edit, studio, useStudio } from '~/studio/store'
import { Amp, ampChannel, hearZone } from '~/ui/amp'
import { Num, Prop, PropNum, PropSwitch, PropText } from '~/ui/bits'
import { Canvas, drag } from '~/ui/canvas'
import { showPan } from '~/ui/dial'
import { Device } from './synth'

type Instrument = InstrumentMap[string]
const freeName = (base: string, taken: InstrumentMap) => {
  const stem = slug(base)
  if (!(stem in taken)) return stem
  for (let n = 2; ; n++) if (!(`${stem}-${n}` in taken)) return `${stem}-${n}`
}
const known = () => ({ ...bankInstruments, ...studio().doc.instruments })

/** A project instrument from audio files, one zone each. Names give the pitch, else the sound itself does. */
export async function instrumentFrom(files: readonly File[], into?: string): Promise<string | null> {
  const zones: Zone[] = []
  let unsure = 0
  for (const file of files)
    try {
      const asset = await importAudio(file)
      const heard = detectPitch(await engine.decode(asset.file))
      const named = pitchInName(file.name)
      if (named === null && !heard) unsure++
      const root = named ?? heard?.midi ?? 60
      const cents = heard && Math.abs(heard.midi - root) <= 1 ? heard.cents + (root - heard.midi) * 100 : 0
      zones.push({ file: asset.file, root, min: 0, ...(Math.abs(cents) > 2 && Math.abs(cents) <= 60 ? { cents } : {}) })
    } catch (error) {
      toast.danger(`${file.name} was not imported.`, { description: error instanceof Error ? error.message : String(error) })
    }
  if (!zones.length) return null
  const name = into ?? freeName(files[0]!.name.replace(/\.[^.]+$/, '').replace(/[-_ ]*([a-g][#sb]?-?\d|\d+)$/i, '') || 'instrument', known())
  edit(into ? 'Add samples' : 'Add instrument', (doc) => {
    const target = (doc.instruments[name] ??= { attack: 0.003, release: 0.25, zones: [] })
    target.zones = [...(target.zones ?? []), ...zones].sort((a, b) => a.root - b.root || a.min - b.min)
  })
  if (unsure) toast.warning(`${unsure} ${unsure === 1 ? 'sample has' : 'samples have'} no clear pitch.`, { description: 'Set the root key of each one.' })
  return name
}
/** Pick files for a new instrument and play it on a new channel. */
export async function newInstrument() {
  const files = await pickFiles('audio/*')
  const name = files.length ? await instrumentFrom(files) : null
  if (name) addChannel({ sample: name })
}

export function SamplerEditor({ channel }: { channel: SongChannel }) {
  const name = channel.sample!
  const own = useStudio((s) => s.doc.instruments)
  const entry = own[name] ?? bankInstruments[name]
  const source = entry?.alias ? (own[entry.alias] ?? bankInstruments[entry.alias]) : entry
  const zones = source?.zones ?? []
  const mine = name in own && !entry?.alias
  // Open on the sample nearest middle C, the one people try first.
  const [picked, setPicked] = useState(() => zones.reduce((best, z, i) => (Math.abs(z.root - 60) < Math.abs(zones[best]!.root - 60) ? i : best), 0))
  const at = clamp(picked, 0, Math.max(0, zones.length - 1))
  const zone = zones[at]
  const index = useStudio((s) => s.channel)
  const change = (label: string, recipe: (i: Draft<Instrument>) => void, key?: string) => edit(label, (doc) => recipe(doc.instruments[name]!), key && `inst-${name}-${key}`)
  const copy = () => {
    const next = freeName(name + '-edit', known())
    edit('Copy instrument', (doc) => {
      doc.instruments[next] = structuredClone({ ...source!, attack: entry!.attack, release: entry!.release, ...(entry!.oneShot ? { oneShot: true } : {}), ...(entry!.ring ? { ring: true } : {}) }) as Draft<Instrument>
      replaceSound(doc.song, studio().channel, { sample: next, copy: true })
    })
  }
  const rename = (to: string) => {
    const next = slug(to)
    if (next === name || next in known()) return
    edit('Rename instrument', (doc) => {
      doc.instruments[next] = doc.instruments[name]!
      delete doc.instruments[name]
      for (const c of doc.song.channels) if (c.sample === name) c.sample = next
      for (const p of Object.values(doc.song.patterns)) for (const n of p.notes) if (n[4]?.sample === name) n[4].sample = next
      for (const i of Object.values(doc.instruments)) for (const z of i.zones ?? []) if (z.releaseSample?.instrument === name) z.releaseSample.instrument = next
    })
  }
  const remove = async () => {
    const users = studio().doc.song.channels.filter((c) => c.sample === name).length
    if (!(await confirm({ title: `Delete ${soundName(name)}?`, description: `${users} ${users === 1 ? 'channel plays' : 'channels play'} it and will fall silent. Undo brings it back.`, confirmLabel: 'Delete instrument', tone: 'danger' }))) return
    edit('Delete instrument', (doc) => void delete doc.instruments[name])
  }
  const add = async () => void instrumentFrom(await pickFiles('audio/*'), name)
  if (!source)
    return (
      <EmptyState icon={<IconFileAudio />} action={<Button size="sm" onClick={() => changeSample('grand')}>Use the grand piano</Button>}>
        {`This project has no instrument named ${name}.`}
      </EmptyState>
    )
  return (
    <div className="devices">
      <Device
        wide
        title="Samples"
        end={
          mine ? (
            <span className="bar-buttons">
              <Button {...{ size: 'sm', variant: 'ghost', icon: <IconUpload /> }} onClick={() => void add()}>
                Add samples
              </Button>
              <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash />, tooltip: 'Delete instrument' }} aria-label="Delete instrument" onClick={() => void remove()} />
            </span>
          ) : (
            <Button {...{ size: 'sm', variant: 'ghost', icon: <IconCopy /> }} onClick={copy}>
              Edit a copy
            </Button>
          )
        }
      >
        {zone && <Amp index={index} zone={zone} isolate={() => ampChannel(name + '-' + midiName(zone.root), [zone], entry)} />}
        <ZoneMap zones={zones} picked={at} onPick={(i, play) => {
            setPicked(i)
            const z = zones[i]!
            if (play) void hearZone(channel, z)
          }}
        />
        {zones.length > 0 && (
          <Select
            {...{ size: 'sm', width: 'full', value: String(at) }}
            aria-label="Sample"
            options={zones.map((z, i) => ({ value: String(i), label: `${midiName(z.root)} from ${Math.round(z.min * 100)} %`, detail: assetOf(z.file)?.name ?? z.file }))}
            onValueChange={(v) => v !== null && setPicked(Number(v))}
          />
        )}
      </Device>
      {zone && <ZoneEditor key={zone.file + at} {...{ zone, channel, rings: !!(source.ring ?? entry?.ring) }} edit={mine ? (label, recipe, key) => change(label, (i) => recipe(i.zones![at]!), key && `${at}-${key}`) : undefined} onRemove={mine ? () => change('Remove sample', (i) => void i.zones!.splice(at, 1)) : undefined} />}
      {mine && (
        <Device title="Instrument">
          <PropText label="Name" value={name} onCommit={rename} />
          <PropNum {...{ label: 'Attack', value: Math.round(source.attack * 1000), min: 0, max: 5000, unit: 'ms' }} onChange={(v) => change('Change attack', (i) => void (i.attack = (v ?? 0) / 1000), 'attack')} />
          <PropNum {...{ label: 'Release', value: Math.round(source.release * 1000), min: 0, max: 10000, unit: 'ms' }} onChange={(v) => change('Change release', (i) => void (i.release = (v ?? 0) / 1000), 'release')} />
          <PropSwitch label="Ring out" checked={!!source.ring} onChange={(on) => change('Change ring out', (i) => setRing(i, on))} />
        </Device>
      )}
    </div>
  )
}

/** Keys across, velocity up. Zones that share a cell are takes that alternate. */
function ZoneMap({ zones, picked, onPick }: { zones: readonly Zone[]; picked: number; onPick: (index: number, play: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const cells = useMemo(() => {
    const roots = [...new Set(zones.map((z) => z.root))].sort((a, b) => a - b)
    const low = Math.min(roots[0] ?? 60, 48) - 3
    const high = Math.max(roots.at(-1) ?? 60, 72) + 3
    const list = zones.map((zone, index) => {
      const r = roots.indexOf(zone.root)
      const from = r ? (roots[r - 1]! + zone.root) / 2 : low - 0.5
      const to = r < roots.length - 1 ? (zone.root + roots[r + 1]!) / 2 : high + 0.5
      const levels = [...new Set(zones.filter((z) => z.root === zone.root).map((z) => z.min))].sort((a, b) => a - b)
      const top = levels[levels.indexOf(zone.min) + 1] ?? 1
      const takes = zones.flatMap((z, i) => (z.root === zone.root && z.min === zone.min ? [i] : []))
      return { index, from, to, bottom: levels[0] === zone.min ? 0 : zone.min, top, take: takes.indexOf(index), takes }
    })
    return { low, high, list }
  }, [zones])
  const { low, high, list } = cells
  const x = (key: number, width: number) => ((key - low + 0.5) / (high - low + 1)) * width
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const rect = box.current!.getBoundingClientRect()
    const key = ((e.clientX - rect.left) / rect.width) * (high - low + 1) + low - 0.5
    const velocity = 1 - (e.clientY - rect.top) / rect.height
    const cell = list.find((c) => key >= c.from && key < c.to && velocity >= c.bottom && velocity <= c.top)
    if (!cell) return
    // A second click on a cell moves to its next take.
    const now = cell.takes.indexOf(picked)
    onPick(cell.takes[(now + 1) % cell.takes.length]!, true)
  }
  return (
    <div className="device-graph zone-map" ref={box} onPointerDown={down}>
      <Canvas
        role="img"
        aria-label={`${zones.length} samples from ${midiName(clamp(Math.min(...zones.map((z) => z.root)), 0, 127))} to ${midiName(clamp(Math.max(...zones.map((z) => z.root)), 0, 127))}`}
        draw={(g, { width, height }, t) => {
          for (let key = Math.ceil(low / 12) * 12; key <= high; key += 12) {
            g.fillStyle = t.line
            g.fillRect(Math.round(x(key - 0.5, width)), 0, 1, height)
          }
          for (const c of list) {
            if (c.take > 0 && c.index !== picked) continue
            const [a, b] = [x(c.from, width), x(c.to, width)]
            const [top, bottom] = [(1 - c.top) * height, (1 - c.bottom) * height]
            const on = c.index === picked
            g.globalAlpha = on ? 1 : 0.28 + 0.3 * c.bottom
            g.fillStyle = t.accent
            g.fillRect(a + 0.5, top + 0.5, Math.max(1, b - a - 1), bottom - top - 1)
            g.globalAlpha = 1
            if (c.takes.length > 1 && b - a > 14) {
              g.fillStyle = on ? t.onAccent : t.text
              g.font = `500 ${Math.round(t.rem * 0.625)}px ${t.sans}`
              g.fillText(on ? `${c.take + 1}/${c.takes.length}` : `${c.takes.length}`, a + 3, bottom - 5)
            }
          }
          g.fillStyle = t.faint
          g.font = `500 ${Math.round(t.rem * 0.625)}px ${t.sans}`
          for (let key = Math.ceil(low / 12) * 12; key <= high; key += 12) g.fillText(midiName(key), x(key - 0.5, width) + 3, t.rem * 0.7)
        }}
      />
    </div>
  )
}

/** A recording that rings plays to its end. It may also be shorter than its note, which Soundplan checks unless told. */
function setRing(sound: { ring?: boolean; oneShot?: boolean }, on: boolean) {
  if (on) Object.assign(sound, { ring: true, oneShot: true })
  else {
    delete sound.ring
    delete sound.oneShot
  }
}

type Change = (label: string, recipe: (z: Draft<Zone>) => void, key?: string) => void
function ZoneEditor({ zone, channel, rings, edit: change, onRemove }: { zone: Zone; channel: SongChannel; rings: boolean; edit: Change | undefined; onRemove: (() => void) | undefined }) {
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    engine.decode(zone.file).then(
      (b) => live && setBuffer(b),
      () => live && setFailed(true),
    )
    return () => void (live = false)
  }, [zone.file])
  const optional = (key: 'offset' | 'cents' | 'attack' | 'release' | 'gain' | 'pan' | 'chokeGroup', label: string, value: number | undefined) =>
    change?.(label, (z) => void (value === undefined ? delete z[key] : (z[key] = value)), key)
  const instruments = Object.keys(known())
  return (
    <Device
      wide
      title={`${midiName(zone.root)}, ${assetOf(zone.file)?.name ?? zone.file}`}
      end={
        <span className="bar-buttons">
          <Button {...{ size: 'sm', variant: 'ghost', icon: <IconPlay />, tooltip: 'Hear it' }} aria-label="Hear this sample" onClick={() => void hearZone(channel, zone)} />
          {onRemove && <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash />, tooltip: 'Remove from the instrument' }} aria-label="Remove from the instrument" onClick={onRemove} />}
        </span>
      }
    >
      <SampleWave zone={zone} buffer={buffer} failed={failed} edit={change} />
      {change ? (
        <div className="device-props">
          <PropNum {...{ label: 'Root key', value: zone.root, min: 0, max: 127, unit: midiName(zone.root) }} onChange={(v) => v !== undefined && change('Change root key', (z) => void (z.root = Math.round(v)), 'root')} />
          <PropNum {...{ label: 'Velocity', value: Math.round(zone.min * 100), min: 0, max: 100, unit: '%' }} onChange={(v) => change('Change velocity layer', (z) => void (z.min = (v ?? 0) / 100), 'min')} />
          <PropNum {...{ label: 'Tune', value: zone.cents, min: -1200, max: 1200, unit: 'cents', placeholder: '0' }} onChange={(v) => optional('cents', 'Tune sample', v)} />
          <PropNum {...{ label: 'Level', value: zone.gain === undefined ? undefined : Math.round(zone.gain * 100), min: 0, max: 400, unit: '%', placeholder: '100' }} onChange={(v) => optional('gain', 'Change sample level', v === undefined || v === 100 ? undefined : v / 100)} />
          <PropNum {...{ label: 'Pan', value: zone.pan, min: -1, max: 1, step: 0.05, placeholder: '0' }} onChange={(v) => optional('pan', 'Change sample pan', v || undefined)} />
          <PropNum {...{ label: 'Choke group', value: zone.chokeGroup, min: 1, max: 99, placeholder: 'None' }} onChange={(v) => optional('chokeGroup', 'Change choke group', v === undefined ? undefined : Math.round(v))} />
          <PropNum {...{ label: 'Starts at', value: zone.offset, min: 0, max: buffer?.duration ?? 600, step: 0.001, digits: 4, unit: 's', placeholder: '0' }} onChange={(v) => optional('offset', 'Trim sample', v)} />
          <PropNum {...{ label: 'Attack', value: zone.attack, min: 0, max: 10, step: 0.001, unit: 's', placeholder: 'Same' }} onChange={(v) => optional('attack', 'Change attack', v)} />
          <PropNum {...{ label: 'Release', value: zone.release, min: 0, max: 20, step: 0.01, unit: 's', placeholder: 'Same' }} onChange={(v) => optional('release', 'Change release', v)} />
          <PropSwitch label="Ring out" checked={!!(zone.ring ?? rings)} onChange={(on) => change('Change ring out', (z) => (setRing(z, on), on || !rings || (z.ring = false)))} />
          <Prop label="At key-up">
            <Select
              {...{ size: 'sm', width: 'full', value: zone.releaseSample?.instrument ?? '' }}
              aria-label="Release sound"
              options={[{ value: '', label: 'None' }, ...instruments.map((n) => ({ value: n, label: soundName(n) }))]}
              onValueChange={(v) => change('Change release sound', (z) => void (v ? (z.releaseSample = { instrument: v, gain: z.releaseSample?.gain ?? 0.3 }) : delete z.releaseSample))}
            />
          </Prop>
          {zone.releaseSample && <PropNum {...{ label: 'Its level', value: Math.round(zone.releaseSample.gain * 100), min: 0, max: 200, unit: '%' }} onChange={(v) => change('Change release sound', (z) => void (z.releaseSample!.gain = (v ?? 0) / 100), 'rgain')} />}
          <PropSwitch
            label="Loop"
            checked={!!zone.loop}
            onChange={(on) =>
              change('Change loop', (z) => {
                if (!on) return void delete z.loop
                const length = buffer?.duration ?? 1
                z.loop = buffer ? smoothLoop(buffer, [round(length * 0.4), round(length * 0.8)]) : [round(length * 0.4), round(length * 0.8)]
              })
            }
          />
          {zone.loop && (
            <Prop label="Loop from, to">
              {[0, 1].map((k) => (
                <Num
                  key={k}
                  {...{ label: k ? 'Loop end' : 'Loop start', value: zone.loop![k]!, min: k ? zone.loop![0] + 0.005 : 0, max: k ? (buffer?.duration ?? 600) : zone.loop![1] - 0.005, step: 0.001, digits: 4 }}
                  onChange={(v) => v !== undefined && change('Change loop', (z) => void (z.loop![k] = v), 'loop' + k)}
                />
              ))}
            </Prop>
          )}
          <div className="device-actions">
            <Button
              size="sm"
              {...(buffer ? {} : { disabledReason: 'Loading the sample' })}
              onClick={() => {
                const heard = detectPitch(buffer!)
                if (!heard) return toast.info('This sample has no clear pitch.')
                change('Tune by ear', (z) => {
                  z.root = heard.midi
                  if (heard.cents) z.cents = heard.cents
                  else delete z.cents
                })
              }}
            >
              Detect pitch
            </Button>
            {zone.loop && (
              <Button size="sm" {...(buffer ? {} : { disabledReason: 'Loading the sample' })} onClick={() => change('Smooth loop', (z) => void (z.loop = smoothLoop(buffer!, z.loop!)))}>
                Smooth the loop
              </Button>
            )}
          </div>
        </div>
      ) : (
        <p className="device-note">
          {[
            zone.cents ? `Tuned ${zone.cents > 0 ? '+' : '−'}${Math.abs(zone.cents)} cents` : 'In tune as recorded',
            zone.offset ? `starts at ${zone.offset.toFixed(3)} s` : '',
            zone.loop ? `loops ${zone.loop[0].toFixed(2)}–${zone.loop[1].toFixed(2)} s` : '',
            zone.gain !== undefined && zone.gain !== 1 ? `at ${Math.round(zone.gain * 100)} %` : '',
            zone.pan ? `panned ${showPan(zone.pan)}` : '',
            (zone.ring ?? rings) ? 'rings out' : '',
            zone.chokeGroup ? `choke group ${zone.chokeGroup}` : '',
          ]
            .filter(Boolean)
            .join(', ')}
        </p>
      )}
    </Device>
  )
}

/** The recording itself. Its start and loop points drag. The number fields beside it do the same. */
function SampleWave({ zone, buffer, failed, edit: change }: { zone: Zone; buffer: AudioBuffer | null; failed: boolean; edit: Change | undefined }) {
  const box = useRef<HTMLDivElement>(null)
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !buffer || !change) return
    const rect = box.current!.getBoundingClientRect()
    const at = (clientX: number) => clamp((clientX - rect.left) / rect.width, 0, 1) * buffer.duration
    const slack = (8 / rect.width) * buffer.duration
    const near = [
      { key: 'offset' as const, at: zone.offset ?? 0 },
      ...(zone.loop ? [{ key: 'a' as const, at: zone.loop[0] }, { key: 'b' as const, at: zone.loop[1] }] : []),
    ].sort((a, b) => Math.abs(a.at - at(e.clientX)) - Math.abs(b.at - at(e.clientX)))[0]!
    if (Math.abs(near.at - at(e.clientX)) > slack) return
    drag(e, (m) => {
      const t = round(at(m.clientX), 4)
      change(
        near.key === 'offset' ? 'Trim sample' : 'Change loop',
        (z) => {
          if (near.key === 'offset') {
            if (t < 0.0005) delete z.offset
            else z.offset = Math.min(t, z.loop ? z.loop[0] : buffer.duration - 0.01)
          } else if (near.key === 'a') z.loop![0] = clamp(t, z.offset ?? 0, z.loop![1] - 0.005)
          else z.loop![1] = clamp(t, z.loop![0] + 0.005, buffer.duration)
        },
        'wave-' + near.key,
      )
    })
  }
  return (
    <div className="device-graph sample-wave" ref={box} onPointerDown={down} data-drag={!!change || undefined}>
      <Canvas
        role="img"
        aria-label={buffer ? `Waveform, ${buffer.duration.toFixed(2)} seconds` : 'Waveform'}
        draw={(g, { width, height }, t) => {
          if (!buffer) {
            g.fillStyle = t.faint
            g.font = `${Math.round(t.rem * 0.75)}px ${t.sans}`
            g.textAlign = 'center'
            if (failed) g.fillText('This audio is not in this browser', width / 2, height / 2)
            g.textAlign = 'left'
            return
          }
          const x = (seconds: number) => (seconds / buffer.duration) * width
          if (zone.loop) {
            g.fillStyle = t.accentSoft
            g.fillRect(x(zone.loop[0]), 0, x(zone.loop[1]) - x(zone.loop[0]), height)
          }
          const rows = Math.min(2, buffer.numberOfChannels)
          // Show a quiet recording at a readable height.
          let loudest = 0.05
          for (let c = 0; c < rows; c++) for (const v of buffer.getChannelData(c)) loudest = Math.max(loudest, Math.abs(v))
          const scale = Math.max(1, 0.92 / loudest)
          for (let c = 0; c < rows; c++) {
            const data = buffer.getChannelData(c)
            const middle = (height / rows) * (c + 0.5)
            const half = (height / rows / 2 - 2) * scale
            const per = data.length / width
            g.fillStyle = t.accent
            for (let px = 0; px < width; px++) {
              let [min, max] = [0, 0]
              // A long file needs only a sample of each pixel's span.
              const jump = Math.max(1, Math.floor(per / 120))
              for (let i = Math.floor(px * per); i < (px + 1) * per; i += jump) {
                const v = data[i] ?? 0
                if (v < min) min = v
                if (v > max) max = v
              }
              g.globalAlpha = px < x(zone.offset ?? 0) ? 0.3 : 1
              g.fillRect(px, middle - max * half, 1, Math.max(1, (max - min) * half))
            }
          }
          g.globalAlpha = 1
          const mark = (seconds: number, colour: string, flip: boolean) => {
            const at = Math.round(x(seconds))
            g.fillStyle = colour
            g.fillRect(clamp(at, 0, width - 1), 0, 1, height)
            g.fillRect(flip ? at - 6 : at, 0, 7, 7)
          }
          if (change || zone.offset) mark(zone.offset ?? 0, t.text, false)
          if (zone.loop) {
            mark(zone.loop[0], t.accentText, false)
            mark(zone.loop[1], t.accentText, true)
          }
        }}
      />
    </div>
  )
}
