// Soundplan's encounter planner: a calm score, a drum fill, combat layers and a tempo that rises and returns.
import { Button } from 'glass-ux/button'
import { Dialog } from 'glass-ux/dialog'
import { Select } from 'glass-ux/select'
import { toast } from 'glass-ux/toast'
import type { Draft } from 'immer'
import { useMemo, useState } from 'react'
import { arrangeEncounter, type EncounterPart, type SongNote, type SongSource } from 'soundplan'
import { barAt, barStart, channelLabel, clockLabel, compile, midiName, placedNotes, timingOf } from '~/model/song'
import { edit, useSong } from '~/studio/store'
import { Prop, PropNum, PropSwitch } from '~/ui/bits'
import { engine } from '~/audio/engine'

type Role = 'calm' | 'fill' | 'combat'
const drums = (steps: number, beats: number): { fill: EncounterPart[]; layers: EncounterPart[] } => {
  const part = (sample: string, vol: number, rows: [beat: number, velocity: number][]): EncounterPart => ({
    channel: { sample, patch: 'pluck', vol, pan: 0, articulation: 'oneShot', sends: { reverb: 0.12, chorus: 0, delay: 0 } },
    notes: rows.map(([beat, velocity]): SongNote => [Math.round(beat * steps), 'C3', Math.max(1, Math.round(steps / 4)), velocity]),
  })
  const every = (by: number, velocity: (i: number) => number) => Array.from({ length: Math.round(beats / by) }, (_, i): [number, number] => [i * by, velocity(i)])
  return {
    fill: [part('crash', 0.5, [[0, 0.8]]), part('snare', 0.55, every(0.5, (i) => 0.4 + (0.5 * i) / (beats * 2)))],
    layers: [
      part('kick', 0.8, every(1, (i) => (i % 2 ? 0.7 : 0.9))),
      part('snare', 0.6, Array.from({ length: Math.floor(beats / 2) }, (_, i) => [i * 2 + 1, 0.85])),
      part('hat', 0.3, every(0.5, (i) => (i % 2 ? 0.4 : 0.65))),
    ],
  }
}

export function EncounterDialog({ onClose }: { onClose: () => void }) {
  const song = useSong()
  const timing = timingOf(song)
  const length = timing.lengthSeconds
  const [engageAt, setEngage] = useState(() => Math.round(length * 0.3))
  const [clearAt, setClear] = useState(() => Math.round(length * 0.65))
  const [combatBpm, setBpm] = useState(() => Math.min(400, Math.round(song.bpm * 1.15)))
  const [kit, setKit] = useState(true)
  const [bar, setBar] = useState(1)
  const [roles, setRoles] = useState<Record<number, Role>>({})

  const plan = useMemo((): { song: SongSource | null; error: string | null; engage?: number; clear?: number } => {
    try {
      const base = { ...song }
      delete (base as Partial<Draft<SongSource>>).intensity
      const steps = song.stepsPerBeat * song.beatsPerBar
      const from = barStart(timing, bar - 1)
      const take = (role: Role) =>
        song.channels.flatMap((c, i): EncounterPart[] => {
          if (roles[i] !== role) return []
          const { patterns: _, layer: __, ...channel } = c
          const notes = placedNotes(song, i)
            .filter((n) => n.start >= from && n.start < from + steps)
            .map((n): SongNote => [n.start - from, midiName(n.midi), Math.min(n.length, from + steps - n.start), n.velocity, ...(n.note[4] ? [n.note[4]] : [])] as unknown as SongNote)
          return notes.length ? [{ channel, notes }] : []
        })
      const extra = kit ? drums(song.stepsPerBeat, song.beatsPerBar) : { fill: [], layers: [] }
      const calm = { ...base, channels: song.channels.filter((_, i) => (roles[i] ?? 'calm') === 'calm') }
      const result = arrangeEncounter(calm, { engageAt, clearAt, combatBpm, fill: [...take('fill'), ...extra.fill], layers: [...take('combat'), ...extra.layers] })
      const compiled = compile(result)
      if (compiled.error) return { song: null, error: compiled.error }
      return { song: result, error: null, engage: result.tempo![0]![0], clear: result.intensity!.at(-1)![0] }
    } catch (e) {
      return { song: null, error: e instanceof Error ? e.message : String(e) }
    }
  }, [song, timing, engageAt, clearAt, combatBpm, kit, bar, roles])

  const apply = () => {
    if (!plan.song) return
    edit('Plan encounter', (d) => void (d.song = plan.song as Draft<SongSource>))
    engine.setConductor(true)
    toast.success('The encounter is in the score.', { description: 'Undo removes it.' })
    onClose()
  }
  return (
    <Dialog.Popup size="md">
      <Dialog.Header title="Plan an encounter" />
      <Dialog.Body>
        <PropNum {...{ label: 'Attack after', value: engageAt, min: 0, max: length, unit: 's' }} onChange={(v) => setEngage(v ?? 0)} />
        <PropNum {...{ label: 'All clear after', value: clearAt, min: 0, max: length * 2, unit: 's' }} onChange={(v) => setClear(v ?? 0)} />
        <PropNum {...{ label: 'Combat tempo', value: combatBpm, min: 20, max: 400, unit: 'BPM' }} onChange={(v) => v && setBpm(v)} />
        <PropSwitch label="Add a drum kit" checked={kit} onChange={setKit} />
        <PropNum {...{ label: 'Take parts from bar', value: bar, min: 1, max: song.loopBars }} onChange={(v) => v && setBar(Math.round(v))} />
        {song.channels.map((c, i) => (
          <Prop key={i} label={channelLabel(c, i)}>
            <Select
              {...{ size: 'sm', width: 'full', value: roles[i] ?? 'calm' }}
              aria-label={`${channelLabel(c, i)} plays`}
              options={[
                { value: 'calm', label: 'Through the whole song' },
                { value: 'fill', label: 'The opening fill' },
                { value: 'combat', label: 'Every combat bar' },
              ]}
              onValueChange={(v) => v && setRoles((r) => ({ ...r, [i]: v as Role }))}
            />
          </Prop>
        ))}
        <p className="device-note" role="status">
          {plan.error ??
            `Combat from bar ${barAt(timing, plan.engage!) + 1} to bar ${barAt(timing, plan.clear!) + 1}, ${clockLabel(timingOf(plan.song!).secondsAt(plan.clear!) - timingOf(plan.song!).secondsAt(plan.engage!))}`}
        </p>
      </Dialog.Body>
      <Dialog.Footer>
        <Dialog.Close render={<Button>Cancel</Button>} />
        <Button variant="primary" {...(plan.error ? { disabledReason: plan.error } : {})} onClick={apply}>
          Write encounter
        </Button>
      </Dialog.Footer>
    </Dialog.Popup>
  )
}
