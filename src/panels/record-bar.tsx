// The controls that take a performance down. The piano and the pads share them.
import { Button } from 'glass-ux/button'
import { Select } from 'glass-ux/select'
import { useTransport } from '~/audio/engine'
import { ACTIONS, keysOf } from '~/studio/actions'
import { IconCountIn, IconHistory, IconMetronome, IconRecord } from '~/studio/icons'
import { keepPhrase, useLive } from '~/studio/live'
import { setStudio, useStudio } from '~/studio/store'

const GRIDS: [number, string][] = [[0, 'As played'], [1, '1/4'], [2, '1/8'], [3, '1/8 triplet'], [4, '1/16'], [6, '1/16 triplet'], [8, '1/32']]

export function RecordControls() {
  const { armed, metronome, countIn, recordGrid, recordMode } = useStudio()
  const channels = useStudio((s) => s.doc.song.channels.length)
  const stepsPerBeat = useStudio((s) => s.doc.song.stepsPerBeat)
  const playing = useTransport((s) => s.playing)
  const kept = useLive((s) => s.kept)
  const toggle = (id: string, on: boolean, icon: React.ReactNode) => (
    <Button {...{ size: 'sm', variant: on ? 'soft' : 'ghost', icon, tooltip: ACTIONS[id]!.label }} aria-label={ACTIONS[id]!.label} aria-pressed={on} onClick={() => void ACTIONS[id]!.run()} />
  )
  return (
    <>
      <Button
        {...{ size: 'sm', variant: armed ? 'danger' : 'secondary', icon: <IconRecord />, shortcut: keysOf('play.record')! }}
        {...(channels ? {} : { disabledReason: 'Add a channel first' })}
        tooltip={armed ? 'Stop recording, and let the song run on' : playing ? 'Record from here' : 'Record from the playhead'}
        aria-pressed={armed}
        className="record-button"
        onClick={() => void ACTIONS['play.record']!.run()}
      >
        {armed ? 'Recording' : 'Record'}
      </Button>
      <span className="bar-buttons">
        {toggle('play.count', countIn, <IconCountIn />)}
        {toggle('play.metronome', metronome, <IconMetronome />)}
      </span>
      <Select
        {...{ size: 'sm', width: 'short', value: String(recordGrid) }}
        aria-label="Move recorded notes to"
        options={GRIDS.map(([value, label]) => ({ value: String(value), label, disabled: value > 0 && !Number.isInteger(stepsPerBeat / value) }))}
        onValueChange={(v) => v !== null && setStudio({ recordGrid: Number(v) })}
      />
      <Select
        {...{ size: 'sm', width: 'short', value: recordMode }}
        aria-label="Notes already there"
        options={[
          { value: 'overdub', label: 'Overdub' },
          { value: 'replace', label: 'Replace' },
        ]}
        onValueChange={(v) => v && setStudio({ recordMode: v as 'overdub' | 'replace' })}
      />
      <Button
        {...{ size: 'sm', variant: 'ghost', icon: <IconHistory />, tooltip: 'Keep what was just played', shortcut: keysOf('play.keep')! }}
        {...(kept ? {} : { disabledReason: 'Play something first' })}
        aria-label="Keep what was just played"
        onClick={keepPhrase}
      />
    </>
  )
}
