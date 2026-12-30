import { Button } from 'glass-ux/button'
import { Dialog } from 'glass-ux/dialog'
import { Input } from 'glass-ux/input'
import { toast } from 'glass-ux/toast'
import { useEffect, useRef, useState } from 'react'
import type { Zone } from 'soundplan'
import { encodeWav } from '~/audio/render'
import { bankInstruments } from '~/model/files'
import { TUNINGS, tuningOf } from '~/model/frets'
import { kitOf } from '~/model/kit'
import { defaults, dryTake, preparePerformance, TAKE_RATE, type Performance } from '~/model/metal'
import { channelLabel, midiName, positionLabel, timingOf } from '~/model/song'
import { importAudio, removeAsset } from '~/studio/session'
import { edit, setStudio, studio, useStudio } from '~/studio/store'
import { showDialog } from '~/studio/ui-state'
import { Group, Prop, PropNum, PropSelect, PropSlide, PropSwitch } from '~/ui/bits'

const tunings = TUNINGS.filter((t) => t.group === 'Guitar').map(({ id, label }) => ({ value: id, label }))
const sounds = [
  { value: 'guitar', label: 'Guitar stroke' }, { value: 'lead', label: 'Sustained lead' },
  { value: 'bass', label: 'Picked bass' }, { value: 'kick', label: 'Kick drum' },
] as const
const rigs = [
  { value: 'left', label: 'Rhythm A' }, { value: 'right', label: 'Rhythm B' },
  { value: 'lead', label: 'Lead' }, { value: 'dry', label: 'Direct, no amp' },
] as const

export function MetalDialog() {
  const { doc, cursor, channel } = useStudio()
  const { song } = doc
  const timing = timingOf(song)
  const beat = song.stepsPerBeat
  const [p, set] = useState(() => defaults('guitar', beat))
  const [here, setHere] = useState(false)
  const [busy, setBusy] = useState(false)
  const cancelled = useRef(false)
  useEffect(() => {
    cancelled.current = false
    return () => { cancelled.current = true }
  }, [])
  const stroke = p.sound === 'guitar'
  const guitar = stroke || p.sound === 'lead'
  const sample = song.channels[channel]?.sample
  const reuse = p.sound !== 'kick' && sample && !kitOf(doc, sample)
  const current = here && reuse ? channel : undefined
  const at = cursor.step
  let plan: ReturnType<typeof preparePerformance> | undefined
  let error: string | undefined
  try {
    plan = preparePerformance(doc, p, at, current)
  } catch (e) {
    error = (e as Error).message
  }
  const write = async () => {
    if (!plan || busy) return
    setBusy(true)
    const zones: Zone[] = []
    let committed = false
    try {
      const base = stroke ? p.direction + '-pick' : p.sound
      let name = base
      for (let i = 2; doc.instruments[name] || bankInstruments[name]; i++) name = base + '-' + i
      for (const root of plan.roots) {
        const wav = encodeWav([dryTake(p, root, plan.seconds)], 'pcm24', TAKE_RATE)
        const { file } = await importAudio(wav, name + '-' + midiName(root) + '.wav')
        zones.push({ root, min: 0, file })
        if (cancelled.current) return
      }
      if (studio().doc !== doc) throw Error('The song changed. Check the cursor and try again.')
      let notes: string[] = []
      edit('Add ' + base, (draft) => void (notes = plan.write(draft, name, zones)))
      committed = true
      setStudio({ channel: plan.channel, block: null, focus: 'channel', range: null, notes })
      showDialog(null)
    } catch (e) {
      if (!cancelled.current) toast.danger('Could not add the notes.', { description: (e as Error).message })
    } finally {
      if (!committed) await Promise.all(zones.map(({ file }) => removeAsset(file)))
      if (!cancelled.current) setBusy(false)
    }
  }
  const percent = (label: string, key: 'velocity' | 'mute' | 'rattle' | 'contact') => (
    <PropSlide {...{ label, value: Math.round(100 * p[key]), min: key === 'velocity' ? 1 : 0, max: 100, step: 1, unit: '%' }} onChange={(v) => set({ ...p, [key]: v / 100 })} />
  )
  return (
    <Dialog.Popup size="lg">
      <Dialog.Header title="Add guitar, bass or kick" />
      <Dialog.Body>
        <fieldset className="export-fields" disabled={busy}>
          <div className="settings-columns">
            <Group title={'At ' + positionLabel(timing, at)}>
              <PropSelect<Performance['sound']> label="Sound" value={p.sound} options={[...sounds]} onChange={(v) => { set(defaults(v, beat)); setHere(false) }} />
              {stroke ? (
                <>
                  <PropSelect label="Tuning" value={p.tuning} options={tunings} onChange={(v) => set({ ...p, tuning: v })} />
                  <Prop label="Frets">
                    <Input size="sm" width="full" aria-label="Frets" spellCheck={false} value={p.frets} onValueChange={(frets) => set({ ...p, frets })} />
                  </Prop>
                  <p className="device-note">Low to high · {[...tuningOf(p.tuning).strings].reverse().map(midiName).join(' ')}. Use x to skip a string. Omit unused high strings.</p>
                </>
              ) : guitar || p.sound === 'bass' ? (
                <PropSelect
                  label="Note" value={String(p.root)}
                  options={Array.from({ length: guitar ? 49 : 45 }, (_, i) => i + (guitar ? 40 : 23)).map((m) => ({ value: String(m), label: midiName(m) }))}
                  onChange={(v) => set({ ...p, root: Number(v) })}
                />
              ) : <PropNum label="Head tuning" value={p.fundamental} min={30} max={110} unit="Hz" onChange={(v) => v && set({ ...p, fundamental: v })} />}
              <PropNum label="Length" value={p.length} min={1} max={timing.lengthSteps} unit="steps" onChange={(v) => v && set({ ...p, length: Math.round(v) })} />
              {percent('Velocity', 'velocity')}
              {reuse && <PropSwitch label="Use current channel" checked={here} onChange={setHere} />}
            </Group>
            <Group title="Playing style">
              {stroke && (
                <>
                  <PropSelect<Performance['direction']> label="Pick" value={p.direction} options={[{ value: 'down', label: 'Downstroke' }, { value: 'up', label: 'Upstroke' }]} onChange={(direction) => set({ ...p, direction })} />
                  <PropNum label="Rake" value={p.rake} min={0} max={beat} unit="steps" onChange={(v) => v !== undefined && set({ ...p, rake: Math.round(v) })} />
                  {percent('Pick contact', 'contact')}
                </>
              )}
              {p.sound === 'lead' ? (
                <>
                  <PropNum label="Harmonic" value={p.harmonic} min={1} max={6} onChange={(v) => v && set({ ...p, harmonic: Math.round(v) })} />
                  <PropNum label="Rise" value={p.rise} min={0.01} max={15} step={0.01} unit="s" onChange={(v) => v && set({ ...p, rise: v })} />
                  {percent('Fret rattle', 'rattle')}
                </>
              ) : <PropNum label="Variation" value={p.variation} min={1} max={65535} onChange={(v) => v && set({ ...p, variation: Math.round(v) })} />}
              {(stroke || p.sound === 'bass') && percent('Palm mute', 'mute')}
              {guitar && current === undefined && <PropSelect<Performance['rig']> label="Rig" value={p.rig} options={[...rigs]} onChange={(rig) => set({ ...p, rig })} />}
              <p className="device-note">{current === undefined ? 'Adds a new channel with editable notes and samples.' : 'Keeps the sound and inserts on ' + channelLabel(song.channels[current], current) + '. Only the new notes use the new samples.'}</p>
            </Group>
          </div>
        </fieldset>
        <p className="device-note" aria-live="polite">{error ?? plan?.rows.map(([start, pitch]) => pitch + (start ? ' +' + start : '')).join(' · ')}{plan && ' · ' + beat + ' steps per beat'}</p>
      </Dialog.Body>
      <Dialog.Footer>
        <Dialog.Close render={<Button>Cancel</Button>} />
        <Button variant="primary" disabled={!plan || busy} onClick={() => void write()}>{busy ? 'Making samples…' : 'Add notes'}</Button>
      </Dialog.Footer>
    </Dialog.Popup>
  )
}
