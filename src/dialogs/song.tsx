import { Button } from 'glass-ux/button'
import { Dialog } from 'glass-ux/dialog'
import { Select } from 'glass-ux/select'
import { toast } from 'glass-ux/toast'
import { produce, type Draft } from 'immer'
import type { SongSource } from 'soundplan'
import { compile, keyIn, keyName, pitchClass, rescaleSteps, slug, type SongDraft } from '~/model/song'
import { setBars } from '~/studio/commands'
import { IconPlus, IconTrash } from '~/studio/icons'
import { edit, editSong, studio, useStudio } from '~/studio/store'
import { Group, Num, Prop, PropNum, PropSelect, PropSlide, PropSwitch, PropText } from '~/ui/bits'

/** Change a setting that can contradict the notes. Nothing changes when the score would no longer play. */
function change(label: string, recipe: (song: SongDraft) => void, key?: string) {
  const { doc } = studio()
  const before = compile(doc.song, doc.conditions).error
  const after = compile(produce(doc.song, recipe as (s: Draft<SongSource>) => void), doc.conditions).error
  if (after && after !== before) return void toast.danger('The score does not fit that setting.', { description: after })
  editSong(label, recipe, key)
}
const NONE = 'none'
type Optional = 'kind' | 'character' | 'articulation'
const UNITS = [2, 4, 8, 16]
const GRIDS = [4, 8, 12, 16, 24, 48]

export function SongDialog() {
  const { doc } = useStudio()
  const { song } = doc
  const meters = song.meter?.length ? song.meter : [[0, song.beatsPerBar, 4] as const]
  const setMeters = (rows: (readonly [number, number, number])[]) =>
    change('Change time signature', (s) => {
      const sorted = [...rows].sort((a, b) => a[0] - b[0])
      s.beatsPerBar = sorted[0]![1]
      if (sorted.length === 1 && sorted[0]![2] === 4) delete s.meter
      else s.meter = sorted.map((r) => [...r])
    })
  // The song's own key is where it opens. Every change after it has a bar.
  const opening = keyIn(song, 0)
  const keys = (song.keys ?? []).filter(([bar]) => bar > 0)
  const setKeys = (rows: (readonly [number, number, boolean])[]) =>
    change('Change key', (s) => {
      const first = (s.keys ?? []).filter(([bar]) => bar === 0)
      const sorted = [...rows].sort((a, b) => a[0] - b[0])
      const next = [...first, ...sorted.filter((r, i) => sorted[i + 1]?.[0] !== r[0]).map((r) => [...r] as [number, number, boolean])]
      if (next.length) s.keys = next
      else delete s.keys
    })
  /** The key the song opens in lives with its cues, or as a change at the first bar in an imported score. */
  const setOpening = (label: string, key: Partial<{ tonic: number; minor: boolean }> | null) =>
    change(label, (s) => {
      s.keys = (s.keys ?? []).filter(([bar]) => bar > 0)
      if (!s.keys.length) delete s.keys
      if (!key) return void delete s.markers
      const { tonic, minor } = { tonic: 0, minor: false, ...opening, ...key }
      s.markers = { entryBar: 0, phraseBars: 4, exit: 'calm', ...s.markers, tonic, minor }
    })
  const tonics = Array.from({ length: 12 }, (_, i) => ({ value: String(i), label: pitchClass(i) }))
  const modes = [
    { value: 'major', label: 'Major' },
    { value: 'minor', label: 'Minor' },
  ]
  const allKeys = [false, true].flatMap((minor) => tonics.map((_, tonic) => ({ value: `${tonic} ${minor}`, label: keyName({ tonic, minor }) })))
  const optional = (key: Optional, label: string, options: [string, string][]) => (
    <PropSelect
      label={label}
      value={song[key] ?? NONE}
      options={[{ value: NONE, label: 'Not set' }, ...options.map(([value, text]) => ({ value, label: text }))]}
      onChange={(v) => change(`Change ${label.toLowerCase()}`, (s) => void (v === NONE ? delete s[key] : ((s as Record<string, unknown>)[key] = v)))}
    />
  )
  const { markers, fragment } = song
  const mark = (label: string, recipe: (m: NonNullable<SongDraft['markers']>) => void) =>
    change(label, (s) => recipe((s.markers ??= { tonic: 0, minor: false, entryBar: 0, phraseBars: 4, exit: 'calm' })))
  return (
    <Dialog.Popup size="lg" className="song-settings">
      <Dialog.Header title="Song settings" />
      <Dialog.Body>
        <div className="settings-columns">
          <div>
            <Group title="Song">
              <PropText label="Title" value={doc.title} onCommit={(v) => v.trim() && edit('Rename song', (d) => void (d.title = v.trim()))} />
              <PropText label="Score name" value={song.name} onCommit={(v) => change('Rename score', (s) => void (s.name = slug(v)))} />
              <PropNum {...{ label: 'Length', value: song.loopBars, min: 1, max: 4096, unit: 'bars' }} onChange={(v) => v && setBars(Math.round(v))} />
              <PropSwitch label="Loops" checked={!!song.loop} onChange={(on) => change('Change loop', (s) => void (on ? (s.loop = true) : delete s.loop))} />
            </Group>
            <Group title="Time">
              <PropNum
                {...{ label: 'Tempo', value: song.bpm, min: 20, max: 400, digits: 2, unit: 'BPM' }}
                onChange={(v) =>
                  v &&
                  change(
                    'Change tempo',
                    (s) => {
                      for (const t of s.tempo ?? []) t[1] = Math.min(400, Math.max(20, (t[1] * v) / s.bpm))
                      s.bpm = v
                    },
                    'song-bpm',
                  )
                }
              />
              {meters.map(([bar, beats, unit], i) => (
                <Prop key={i} label={i ? 'From bar' : 'Time signature'}>
                  {i > 0 && <Num {...{ label: 'Bar of the change', value: bar + 1, min: 2, max: song.loopBars }} onChange={(v) => v && setMeters(meters.map((m, k) => (k === i ? [Math.round(v) - 1, m[1], m[2]] : m)))} />}
                  <Num {...{ label: 'Beats in a bar', value: beats, min: 1, max: 32 }} onChange={(v) => v && setMeters(meters.map((m, k) => (k === i ? [m[0], Math.round(v), m[2]] : m)))} />
                  <Select {...{ size: 'sm', width: 'full', value: String(unit) }} aria-label="Beat unit" options={UNITS.map((u) => ({ value: String(u), label: '/ ' + u }))} onValueChange={(v) => v && setMeters(meters.map((m, k) => (k === i ? [m[0], m[1], Number(v)] : m)))} />
                  {i > 0 && <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash /> }} aria-label={`Remove the change at bar ${bar + 1}`} onClick={() => setMeters(meters.filter((_, k) => k !== i))} />}
                </Prop>
              ))}
              <Prop label="">
                <Button {...{ size: 'sm', variant: 'ghost', icon: <IconPlus /> }} onClick={() => setMeters([...meters, [Math.min(song.loopBars - 1, meters.at(-1)![0] + 4), 3, 4]])}>
                  Time signature change
                </Button>
              </Prop>
              <PropSelect
                label="Steps in a beat"
                value={String(song.stepsPerBeat)}
                options={[...new Set([...GRIDS, song.stepsPerBeat])].sort((a, b) => a - b).map((g) => ({ value: String(g), label: String(g) }))}
                onChange={(v) => {
                  let fits = true
                  const next = produce(studio().doc.song, (s) => void (fits = rescaleSteps(s as SongDraft, Number(v))))
                  if (!fits) return void toast.danger('Some notes would fall between the steps of that grid.')
                  edit('Change grid', (d) => void (d.song = next as Draft<SongSource>))
                }}
              />
              <PropSlide {...{ label: 'Swing', value: Math.round(song.swing * 100), min: 0, max: 75, step: 1, unit: '%' }} onChange={(v) => change('Change swing', (s) => void (s.swing = v / 100), 'swing')} />
              <PropSlide {...{ label: 'Human feel', value: Math.round((song.humanize ?? 1) * 100), min: 0, max: 200, step: 5, unit: '%' }} onChange={(v) => change('Change human feel', (s) => void (v === 100 ? delete s.humanize : (s.humanize = v / 100)), 'humanise')} />
              <PropSwitch label="Shared pulse" checked={!!song.sharedPulse} onChange={(on) => change('Change shared pulse', (s) => void (on ? (s.sharedPulse = true) : delete s.sharedPulse))} />
            </Group>
          </div>
          <div>
            <Group title="Key and cues">
              <Prop label="Key">
                <Select
                  {...{ size: 'sm', width: 'full', value: opening ? String(opening.tonic) : NONE }}
                  aria-label="Tonic"
                  options={[{ value: NONE, label: 'Not set' }, ...tonics]}
                  onValueChange={(v) => (v === NONE ? setOpening('Clear key', null) : setOpening('Change key', { tonic: Number(v) }))}
                />
                {opening && (
                  <Select
                    {...{ size: 'sm', width: 'full', value: opening.minor ? 'minor' : 'major', options: modes }}
                    aria-label="Mode"
                    onValueChange={(v) => setOpening('Change mode', { minor: v === 'minor' })}
                  />
                )}
              </Prop>
              {keys.map(([bar, tonic, minor], i) => (
                <Prop key={i} label="From bar">
                  <Num {...{ label: 'Bar of the key change', value: bar + 1, min: 2, max: song.loopBars }} onChange={(v) => v && setKeys(keys.map((k, n) => (n === i ? [Math.round(v) - 1, k[1], k[2]] : k)))} />
                  <Select
                    {...{ size: 'sm', width: 'full', className: 'key-change', value: `${tonic} ${minor}`, options: allKeys }}
                    aria-label={`Key from bar ${bar + 1}`}
                    onValueChange={(v) => v && setKeys(keys.map((k, n) => (n === i ? [k[0], Number(v.split(' ')[0]), v.endsWith('true')] : k)))}
                  />
                  <Button {...{ size: 'sm', variant: 'ghost', icon: <IconTrash /> }} aria-label={`Remove the key change at bar ${bar + 1}`} onClick={() => setKeys(keys.filter((_, n) => n !== i))} />
                </Prop>
              ))}
              <Prop label="">
                <Button
                  {...{ size: 'sm', variant: 'ghost', icon: <IconPlus /> }}
                  {...((keys.at(-1)?.[0] ?? 0) + 1 < song.loopBars ? {} : { disabledReason: 'The last bar already changes key' })}
                  onClick={() => {
                    const last = keys.at(-1)
                    const from = last ? { tonic: last[1], minor: last[2] } : (opening ?? { tonic: 0, minor: false })
                    // A fifth up, where most changes go.
                    setKeys([...keys, [Math.min(song.loopBars - 1, (last?.[0] ?? 0) + 4), (from.tonic + 7) % 12, from.minor]])
                  }}
                >
                  Key change
                </Button>
              </Prop>
              {markers && (
                <>
                  <PropNum {...{ label: 'Enter at bar', value: markers.entryBar + 1, min: 1, max: song.loopBars }} onChange={(v) => v && mark('Change entry', (m) => void (m.entryBar = Math.round(v) - 1))} />
                  <PropNum {...{ label: 'Phrase', value: markers.phraseBars, min: 1, max: 64, unit: 'bars' }} onChange={(v) => v && mark('Change phrase length', (m) => void (m.phraseBars = Math.round(v)))} />
                  <PropSelect
                    label="Leads to"
                    value={markers.exit}
                    options={[
                      { value: 'calm', label: 'Calm' },
                      { value: 'door', label: 'A door' },
                      { value: 'travel', label: 'Travel' },
                      { value: 'combat', label: 'Combat' },
                      { value: 'death', label: 'Death' },
                    ]}
                    onChange={(v) => mark('Change exit', (m) => void (m.exit = v))}
                  />
                </>
              )}
            </Group>
            <Group title="In the game">
              {optional('kind', 'Kind', [['theme', 'Theme'], ['piece', 'Piece'], ['combat', 'Combat'], ['sting', 'Sting']])}
              {optional('character', 'Character', [['dark', 'Dark'], ['boss', 'Boss'], ['combat', 'Combat']])}
              {optional('articulation', 'Playing', [['flowing', 'Flowing'], ['tight', 'Tight']])}
              <PropText {...{ label: 'Zone', value: fragment?.zone ?? '', placeholder: 'Not a fragment' }} onCommit={(v) => change('Change zone', (s) => void (v.trim() ? (s.fragment = { affinity: 'any', ...s.fragment, zone: v.trim() }) : delete s.fragment))} />
              {fragment && (
                <>
                  <PropText label="Affinity" value={fragment.affinity} onCommit={(v) => v.trim() && change('Change affinity', (s) => void (s.fragment!.affinity = v.trim()))} />
                  <PropNum {...{ label: 'Replies to', value: fragment.reply, min: 0, max: 999, placeholder: 'None' }} onChange={(v) => change('Change reply', (s) => void (v === undefined ? delete s.fragment!.reply : (s.fragment!.reply = v)))} />
                </>
              )}
            </Group>
          </div>
        </div>
      </Dialog.Body>
      <Dialog.Footer>
        <Dialog.Close render={<Button variant="primary">Done</Button>} />
      </Dialog.Footer>
    </Dialog.Popup>
  )
}
