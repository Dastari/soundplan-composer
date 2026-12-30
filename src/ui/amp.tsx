// A shortcut to the existing insert editors. It writes ordinary Soundplan effects.
import { Button } from 'glass-ux/button'
import { Popover } from 'glass-ux/popover'
import { Select } from 'glass-ux/select'
import { useState } from 'react'
import type { InstrumentMap, SongChannel, Zone } from 'soundplan'
import { engine } from '~/audio/engine'
import { bankInstruments } from '~/model/files'
import { nameOf } from '~/model/inserts'
import { channelLabel, lookOf, slug } from '~/model/song'
import { addDrive, bypassDrive, isDrive, restoreDrive, type AmpStrip } from '~/model/strip'
import { IconPlay } from '~/studio/icons'
import { castDraft, edit, editSong, selectChannel, studio, useStudio } from '~/studio/store'
import { showPanel } from '~/studio/ui-state'
import { InsertEditor } from './chain'

/** A fresh channel, referencing the same audio. Existing notes and kit mappings stay put. */
export function ampChannel(label: string, zones: Zone[], source?: InstrumentMap[string], pad = false) {
  if (!zones.length) return
  const { doc } = studio()
  const stem = slug(label) + '-amp'
  let sample = stem
  for (let i = 2; sample in doc.instruments || sample in bankInstruments; i++) sample = stem + '-' + i
  edit('Add an amp channel', (d) => {
    d.instruments[sample] = castDraft({
      attack: source?.attack ?? 0.003, release: source?.release ?? 0.25,
      ...(source?.ring ? { ring: true } : {}), ...(source?.oneShot ? { oneShot: true } : {}),
      zones: zones.map((zone) => ({ ...zone, min: zones.length === 1 ? 0 : zone.min })),
    })
    const channel = { sample, patch: 'pluck' as const, vol: 0.7, pan: 0, patterns: [], ...(pad ? { articulation: 'oneShot' as const } : {}) }
    addDrive(channel as AmpStrip, 'stack')
    d.song.channels.push(channel)
    d.notation?.staves?.push(null)
  })
  selectChannel(doc.song.channels.length)
  showPanel('instrument')
}

/** Preview the chosen velocity layer and take, including alternating strokes. */
export function hearZone(channel: SongChannel, zone: Zone) {
  const instruments = studio().doc.instruments
  const entry = instruments[channel.sample!] ?? bankInstruments[channel.sample!]
  const def = entry?.alias ? instruments[entry.alias] ?? bankInstruments[entry.alias] : entry
  const takes = def?.zones?.filter((z) => z.root === zone.root && z.min === zone.min)
  const take = Math.max(1, (takes?.indexOf(zone) ?? -1) + 1)
  const next = Math.min(1, ...(def?.zones ?? []).filter((z) => z.root === zone.root && z.min > zone.min).map((z) => z.min))
  return engine.tap(channel, zone.root, (zone.min + next) / 2, 1.2, { take })
}

export function Amp({ index, zone, isolate }: { index: number; zone?: Zone; isolate?: () => void }) {
  const channel = useStudio((s) => s.doc.song.channels[index])!
  const name = channelLabel(channel, index)
  const [chosen, setChosen] = useState('')
  const bypass = !!lookOf(channel).parkedDrive?.length
  const stages = [channel, channel.parallel].flatMap((chain, branch) =>
    (chain?.inserts ?? []).flatMap((fx, at) => isDrive(fx) ? [{ at, branch, chain: chain!, value: branch + '.' + at, label: nameOf(fx) + (branch ? ' (parallel)' : '') }] : []),
  )
  const current = stages.find((s) => s.value === chosen) ?? stages[0]
  const change = (label: string, recipe: (s: AmpStrip) => void, key?: string) =>
    editSong(label, (song) => recipe(song.channels[index]! as AmpStrip), key && 'amp-' + index + '-' + key)
  const add = (preset: 'stack' | 'distortion') => {
    const branch = channel.parallel?.mix === 1 ? 1 : 0
    const target = branch ? channel.parallel : channel
    setChosen(branch + '.' + (target?.inserts?.length ?? 0))
    change(preset === 'stack' ? 'Add high-gain amp and cabinet' : 'Add distortion', (s) => addDrive(s, preset))
  }
  const hear = () => {
    if (zone) return void hearZone(channel, zone)
    const zones = (studio().doc.instruments[channel.sample!] ?? bankInstruments[channel.sample!])?.zones ?? []
    const root = zones.reduce((best, z) => Math.abs(z.root - 60) < Math.abs(best - 60) ? z.root : best, zones[0]?.root ?? 60)
    void engine.tap(channel, root, 0.8, 1.2)
  }
  return (
    <Popover.Root>
      <Popover.Trigger className="amp-trigger" aria-label={`Amp and distortion on ${name}`}>
        <span>{bypass ? 'Amp bypassed' : 'Amp / FX'}</span>
      </Popover.Trigger>
      <Popover.Popup title="Amp and distortion" side="right" align="start">
        <div className="chain-editor">
          <div className="bar-buttons">
            <Button size="sm" variant="soft" icon={<IconPlay />} onClick={hear}>Hear sample</Button>
            {(bypass || current) && <Button size="sm" variant={bypass ? 'soft' : 'ghost'} aria-pressed={bypass}
              onClick={() => change(bypass ? 'Enable drive' : 'Bypass drive', bypass ? restoreDrive : bypassDrive)}>Bypass</Button>}
          </div>
          {!bypass && (
            <div className="bar-buttons">
              <Button size="sm" onClick={() => add('stack')}>Amp + cabinet</Button>
              <Button size="sm" onClick={() => add('distortion')}>Distortion</Button>
            </div>
          )}
          {current && (
            <>
              <Select size="sm" width="full" aria-label="Drive stage" value={current.value}
                options={stages.map(({ label, value }) => ({ label, value }))} onValueChange={(v) => v && setChosen(v)} />
              <InsertEditor owner={name} inserts={current.chain.inserts} index={current.at}
                drawn={current.branch ? [] : Object.keys(channel.automation ?? {})}
                edit={(label, recipe, key) => change(label, (s) => {
                  const strip = current.branch ? s.parallel! : s
                  recipe(strip)
                  if (current.branch) strip.inserts ??= []
                }, key)} />
            </>
          )}
          {isolate && <Button size="sm" variant="ghost" onClick={isolate}>Amp this sample on a new channel</Button>}
        </div>
      </Popover.Popup>
    </Popover.Root>
  )
}
