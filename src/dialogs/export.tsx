import { Player } from '~/ui/player'
import { Button } from 'glass-ux/button'
import { Dialog } from 'glass-ux/dialog'
import { Progress } from 'glass-ux/progress'
import { Segmented } from 'glass-ux/segmented'
import { toast } from 'glass-ux/toast'
import { useEffect, useRef, useState } from 'react'
import { BITRATES, FORMATS, type Bitrate, type Format } from '~/audio/encode'
import { projectTakes, writeBundle, type BundleOptions } from '~/model/bundle'
import { writeMidi } from '~/model/midi'
import { save } from '~/model/files'
import { kitOf } from '~/model/kit'
import { clockLabel, compile, slug } from '~/model/song'
import { IconDownload } from '~/studio/icons'
import { rangeOf, runExport, type ExportResult, type ExportSettings } from '~/studio/export'
import { studio, useStudio } from '~/studio/store'
import { PropNum, PropSelect, PropSwitch } from '~/ui/bits'

type Kind = 'mix' | 'stems' | 'project' | 'midi' | 'score'
const size = (bytes: number) => (bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} kB`)
const decibels = (v: number, unit: string) => (Number.isFinite(v) ? `${v.toFixed(1).replace('-', '−')} ${unit}` : 'Silent')
const settingsKey = 'soundplan-composer.export.v1'
const remembered = (): Partial<ExportSettings> => {
  try {
    const { format, bitrate, tail, loudness } = JSON.parse(localStorage.getItem(settingsKey) ?? '{}') as Partial<ExportSettings>
    return { ...(format && format in FORMATS ? { format } : {}), ...(bitrate ? { bitrate } : {}), ...(tail === undefined ? {} : { tail }), ...(loudness === undefined ? {} : { loudness }) }
  } catch {
    return {}
  }
}

export function ExportDialog() {
  const { doc, source, loop } = useStudio()
  const { song } = doc
  const [kind, setKind] = useState<Kind>('mix')
  const [settings, setSettings] = useState<Omit<ExportSettings, 'what'>>(() => ({
    ...{ format: 'pcm24', bitrate: 256, source, range: 'song', passes: 1, tail: 4, seamless: false, intensity: null, loudness: null, muted: false },
    ...remembered(),
  }))
  const [bundle, setBundle] = useState<Omit<BundleOptions, 'progress'>>({ samples: true, includeUnusedTakes: true, recordings: true, packed: false })
  const [job, setJob] = useState<{ fraction: number | null; label: string } | null>(null)
  const [result, setResult] = useState<(ExportResult & { url: string }) | null>(null)
  const abort = useRef<AbortController>(undefined)
  const set = (change: Partial<typeof settings>) => {
    setSettings((s) => ({ ...s, ...change }))
    setResult(null)
  }
  useEffect(() => () => abort.current?.abort(), [])
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result])
  const audio = kind === 'mix' || kind === 'stems'
  const { error } = compile(song, doc.conditions)
  const range = rangeOf(settings.range)

  const run = async () => {
    abort.current?.abort()
    const control = (abort.current = new AbortController())
    setResult(null)
    setJob({ fraction: null, label: 'Loading samples' })
    try {
      if (kind === 'mix' || kind === 'stems') {
        try {
          localStorage.setItem(settingsKey, JSON.stringify(settings))
        } catch {
          // Private browsing. The choices last for this visit.
        }
        const made = await runExport({ ...settings, what: kind }, (fraction, label) => !control.signal.aborted && setJob({ fraction, label }), control.signal)
        control.signal.throwIfAborted()
        setResult({ ...made, url: URL.createObjectURL(made.blob) })
        save(made.name, made.blob)
      } else {
        const name = slug(studio().doc.title)
        if (kind === 'midi') save(`${name}.mid`, new Blob([writeMidi(song, doc.conditions, (c) => !!kitOf(doc, c.sample))], { type: 'audio/midi' }))
        else if (kind === 'score') save(`${name}.song.json`, new Blob([JSON.stringify(song, null, 1) + '\n'], { type: 'application/json' }))
        else save(`${name}.zip`, await writeBundle(doc, { ...bundle, progress: (done, total) => setJob({ fraction: done / total, label: 'Collecting audio' }) }))
        toast.success(`${doc.title} exported.`)
      }
    } catch (e) {
      if (!control.signal.aborted) toast.danger('The export stopped.', { description: e instanceof Error ? e.message : String(e) })
    }
    if (abort.current === control) setJob(null)
  }

  return (
    <Dialog.Popup size="md" className="export">
      <Dialog.Header title={`Export ${doc.title}`} />
      <Dialog.Body>
        <Segmented
          {...{ block: true, value: kind }}
          aria-label="What to export"
          options={[
            { value: 'mix', label: 'Mix' },
            { value: 'stems', label: 'Stems' },
            { value: 'project', label: 'Bundle' },
            { value: 'midi', label: 'MIDI' },
            { value: 'score', label: 'Score' },
          ]}
          onValueChange={(v) => {
            setKind(v as Kind)
            setResult(null)
          }}
        />
        <fieldset className="export-fields" disabled={job !== null}>
          {audio && (
            <>
              <PropSelect<Format> label="Format" value={settings.format} options={Object.entries(FORMATS).map(([value, f]) => ({ value: value as Format, label: f.label }))} onChange={(format) => set({ format })} />
              {(settings.format === 'mp3' || settings.format === 'ogg') && (
                <PropSelect label={settings.format === 'mp3' ? 'Bit rate' : 'About'} value={String(settings.bitrate)} options={BITRATES.map((b) => ({ value: String(b), label: `${b} kbit/s` }))} onChange={(v) => set({ bitrate: Number(v) as Bitrate })} />
              )}
              <PropSelect
                label="Range"
                value={settings.range}
                options={[
                  { value: 'song', label: 'The whole song' },
                  ...(loop ? [{ value: 'loop', label: 'The loop' }] : []),
                  ...(song.sections ?? []).map((s) => ({ value: 'section:' + s.name, label: `Section ${s.name}` })),
                ]}
                onChange={(v) => set({ range: v })}
              />
              {!!song.recording?.length && song.channels.some((c) => c.patterns.length) && (
                <PropSelect
                  label="Play"
                  value={settings.source}
                  options={[
                    { value: 'notes', label: 'The notes' },
                    { value: 'recording', label: 'The recordings' },
                    { value: 'both', label: 'Both' },
                  ]}
                  onChange={(v) => set({ source: v })}
                />
              )}
              <PropSelect
                label="Intensity"
                value={settings.intensity === null ? 'score' : String(settings.intensity)}
                options={[
                  { value: 'score', label: song.intensity?.length ? 'As the score says' : 'Full' },
                  { value: '0', label: 'Calm' },
                  { value: String(1 / 3), label: 'Low' },
                  { value: String(2 / 3), label: 'High' },
                  { value: '1', label: 'Combat' },
                ]}
                onChange={(v) => set({ intensity: v === 'score' ? null : Number(v) })}
              />
              <PropSwitch label="Seamless loop" checked={settings.seamless} onChange={(seamless) => set({ seamless })} />
              {!settings.seamless && (
                <>
                  <PropNum {...{ label: 'Times through', value: settings.passes, min: 1, max: 32 }} onChange={(v) => set({ passes: Math.round(v ?? 1) })} />
                  <PropNum {...{ label: 'Tail', value: settings.tail, min: 0, max: 30, step: 0.5, unit: 's' }} onChange={(v) => set({ tail: v ?? 0 })} />
                </>
              )}
              {kind === 'mix' && (
                <PropSelect
                  label="Loudness"
                  value={settings.loudness === null ? 'none' : String(settings.loudness)}
                  options={[
                    { value: 'none', label: 'As mixed' },
                    { value: '-14', label: '−14 LUFS, streaming' },
                    { value: '-16', label: '−16 LUFS, mobile' },
                    { value: '-18', label: '−18 LUFS, game music' },
                    { value: '-23', label: '−23 LUFS, broadcast' },
                  ]}
                  onChange={(v) => set({ loudness: v === 'none' ? null : Number(v) })}
                />
              )}
              <PropSwitch label="Leave out muted" checked={settings.muted} onChange={(muted) => set({ muted })} />
            </>
          )}
          {kind === 'project' && (
            <>
              <PropSwitch label="Samples in use" checked={bundle.samples} onChange={(samples) => setBundle((b) => ({ ...b, samples }))} />
              {bundle.samples && projectTakes(doc).size > 0 && (
                <PropSwitch
                  label="Include unused custom takes"
                  checked={bundle.includeUnusedTakes !== false}
                  onChange={(includeUnusedTakes) => setBundle((b) => ({ ...b, includeUnusedTakes }))}
                />
              )}
              <PropSwitch label="Recordings" checked={bundle.recordings} onChange={(recordings) => setBundle((b) => ({ ...b, recordings }))} />
              <PropSwitch label="Pack samples in one file" checked={bundle.packed} onChange={(packed) => setBundle((b) => ({ ...b, packed }))} />
            </>
          )}
        </fieldset>
        <div className="export-result" aria-live="polite">
          {job ? (
            <Progress value={job.fraction === null ? null : Math.round(job.fraction * 100)} label={job.label} />
          ) : result ? (
            <>
              <dl>
                <div>
                  <dt>Loudness</dt>
                  <dd>{decibels(result.loudness.integrated, 'LUFS')}</dd>
                </div>
                <div>
                  <dt>True peak</dt>
                  <dd>{decibels(result.loudness.truePeak, 'dBTP')}</dd>
                </div>
                <div>
                  <dt>Length</dt>
                  <dd>{clockLabel(result.seconds)}</dd>
                </div>
                <div>
                  <dt>Size</dt>
                  <dd>{size(result.blob.size)}</dd>
                </div>
              </dl>
              {kind === 'mix' && <Player url={result.url} seconds={result.seconds} loop={settings.seamless} label="The export" />}
            </>
          ) : (
            <p>
              {audio
                ? `${clockLabel((range.to - range.from) * (settings.seamless ? 1 : settings.passes) + (settings.seamless ? 0 : settings.tail))} of 48 kHz stereo`
                : kind === 'project'
                  ? 'Score, instruments, selected audio and its licences, ready for soundplan'
                  : kind === 'midi'
                    ? 'Notes, tempo and metre'
                    : 'The soundplan score on its own'}
            </p>
          )}
        </div>
      </Dialog.Body>
      <Dialog.Footer>
        {job ? (
          <Button
            onClick={() => {
              abort.current?.abort()
              setJob(null)
            }}
          >
            Cancel
          </Button>
        ) : (
          <Dialog.Close render={<Button>Close</Button>} />
        )}
        <Button variant="primary" icon={<IconDownload />} disabled={job !== null} {...(error && kind !== 'score' && kind !== 'project' ? { disabledReason: error } : {})} onClick={() => void run()}>
          {audio ? 'Render' : 'Export'}
        </Button>
      </Dialog.Footer>
    </Dialog.Popup>
  )
}
