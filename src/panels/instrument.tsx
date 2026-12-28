import { Button } from 'glass-ux/button'
import { EmptyState } from 'glass-ux/empty-state'
import { Select } from 'glass-ux/select'
import { useMemo, useRef, type CSSProperties } from 'react'
import { bankInstruments } from '~/model/files'
import { channelLabel, clamp, soundName, hueOf } from '~/model/song'
import { PATCH_NAMES, soundGroups } from '~/model/sounds'
import { addChannel, editChannel } from '~/studio/commands'
import { IconMusic, IconRotateCcw, IconUpload } from '~/studio/icons'
import { midiOfKey, playKey } from '~/studio/keys'
import { noteDown, noteUp, useLive } from '~/studio/live'
import { useSong, useStudio } from '~/studio/store'
import { Keyboard } from '~/ui/keyboard'
import { partVar } from '~/ui/theme'
import { newInstrument, SamplerEditor } from './sampler'
import { SynthEditor } from './synth'

export function InstrumentPanel() {
  const song = useSong()
  const own = useStudio((s) => s.doc.instruments)
  const index = useStudio((s) => s.channel)
  const channel = song.channels[index]
  const options = useMemo(
    () => [
      { label: 'Synths', options: PATCH_NAMES.map((p) => ({ value: 'synth:' + p, label: soundName(p) })) },
      ...soundGroups(own).map(([label, names]) => ({ label, options: names.map((n) => ({ value: n, label: soundName(n) })) })),
    ],
    [own],
  )
  if (!channel)
    return (
      <div className="studio-panel">
        <EmptyState icon={<IconMusic />} action={<Button size="sm" onClick={() => addChannel({ patch: 'subtractive' })}>Add a synth channel</Button>}>
          Select a channel to shape its sound.
        </EmptyState>
      </div>
    )
  const pick = (value: string | null) => {
    if (!value) return
    editChannel('Change sound', (c) => {
      if (value.startsWith('synth:')) {
        delete c.sample
        const patch = value.slice(6) as typeof c.patch
        // Another patch has other groups, so the old changes would land on the wrong parts.
        if (patch !== c.patch) delete c.instrument
        c.patch = patch
      } else c.sample = value
    })
  }
  return (
    <div
      className="studio-panel"
      onKeyDown={(e) => {
        const midi = midiOfKey(e)
        const target = e.target as HTMLElement
        if (midi === null || e.repeat || target.matches('input,textarea,[contenteditable],[role="combobox"]')) return
        e.preventDefault()
        playKey(e.code, midi)
      }}
    >
      <header className="part-head" style={{ '--part': partVar(hueOf(song, index)) } as CSSProperties}>
        <h2>{channelLabel(channel, index)}</h2>
        <span className="part-pick">
          <Select {...{ size: 'sm', width: 'full', options, value: channel.sample ?? 'synth:' + channel.patch }} aria-label="Sound" onValueChange={pick} />
        </span>
        {channel.sample ? (
          <Button {...{ size: 'sm', variant: 'ghost', icon: <IconUpload />, tooltip: 'New instrument from audio files' }} aria-label="New instrument from audio files" onClick={() => void newInstrument()} />
        ) : (
          <Button
            {...{ size: 'sm', variant: 'ghost', icon: <IconRotateCcw />, tooltip: 'Reset the synth' }}
            aria-label="Reset the synth"
            {...(channel.instrument ? {} : { disabledReason: 'Nothing has been changed' })}
            onClick={() => editChannel('Reset synth', (c) => void delete c.instrument)}
          />
        )}
      </header>
      <div className="studio-scroll">{channel.sample ? <SamplerEditor key={channel.sample} channel={channel} /> : <SynthEditor channel={channel} />}</div>
      <PlayKeys index={index} />
    </div>
  )
}

function PlayKeys({ index }: { index: number }) {
  const channel = useSong().channels[index]!
  const own = useStudio((s) => s.doc.instruments)
  const octave = useStudio((s) => s.octave)
  const box = useRef<HTMLDivElement>(null)
  const held = useLive((s) => s.held)
  const marks = useMemo(() => {
    const entry = channel.sample ? (own[channel.sample] ?? bankInstruments[channel.sample]) : undefined
    const zones = entry?.alias ? (own[entry.alias] ?? bankInstruments[entry.alias])?.zones : entry?.zones
    return new Set(zones?.map((z) => z.root))
  }, [channel.sample, own])
  const roots = [...marks]
  // Show where the instrument has samples, or the octaves the letter keys reach.
  const middle = roots.length && roots.every((r) => Math.abs(r - (octave + 1) * 12 - 12) > 24) ? roots.sort((a, b) => a - b)[roots.length >> 1]! : (octave + 1) * 12 + 12
  const from = clamp(Math.floor(middle / 12) * 12 - 12, 0, 84)
  return (
    <div className="play-keys" ref={box}>
      <Keyboard
        {...{ from, to: from + 36, held, marks, colour: index }}
        onPress={(midi, velocity, finger, stamp) => noteDown('board-' + finger, midi, velocity, stamp)}
        onRelease={(_, finger) => noteUp('board-' + finger)}
      />
    </div>
  )
}
