import { Button } from 'glass-ux/button'
import { Dialog } from 'glass-ux/dialog'
import { Progress } from 'glass-ux/progress'
import { useEffect, useRef, useState } from 'react'
import { renderAmp, type AmpFormat } from '~/audio/nam'
import { save } from '~/model/files'
import { slug } from '~/model/song'
import { pickFiles } from '~/studio/actions'
import { IconDownload } from '~/studio/icons'
import { Prop, PropNum, PropSelect } from '~/ui/bits'
import { Player } from '~/ui/player'

type Result = Awaited<ReturnType<typeof renderAmp>> & { url: string; name: string }

export function NamDialog() {
  const [model, setModel] = useState<File>()
  const [dry, setDry] = useState<File>()
  const [trim, setTrim] = useState(0)
  const [format, setFormat] = useState<AmpFormat>('pcm24')
  const [result, setResult] = useState<Result>()
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const job = useRef<AbortController | null>(null)
  const busy = progress !== null
  useEffect(() => () => job.current?.abort(), [])
  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url) }, [result])
  const reset = () => {
    setResult(undefined)
    setError('')
  }
  const choose = async (amp: boolean) => {
    const [file] = await pickFiles(amp ? '.nam' : '.wav,.mp3,audio/wav,audio/mpeg', false)
    if (!file) return
    reset()
    if (amp) setModel(file)
    else setDry(file)
  }
  const run = async () => {
    if (!model || !dry || job.current) return
    const controller = new AbortController()
    job.current = controller
    reset()
    setProgress(0)
    try {
      const wet = await renderAmp(model, dry, trim, format, controller.signal, setProgress)
      if (controller.signal.aborted) return
      const name = slug(dry.name.replace(/\.[^.]+$/, '')) + '-amped.' + (format === 'mp3' ? 'mp3' : 'wav')
      setResult({ ...wet, name, url: URL.createObjectURL(wet.blob) })
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : String(e))
    } finally {
      job.current = null
      setProgress(null)
    }
  }
  return (
    <Dialog.Popup size="md">
      <Dialog.Header title="Re-amp with NAM" />
      <Dialog.Body>
        <p className="device-note">Process a dry take at the model’s sample rate. Both files stay on this device. Your project stays unchanged.</p>
        <fieldset className="export-fields" disabled={busy}>
          <Prop label="Amp model">
            <Button aria-label="Choose amp model" onClick={() => void choose(true)}>{model?.name ?? 'Choose .nam file…'}</Button>
          </Prop>
          <Prop label="Dry take">
            <Button aria-label="Choose dry take" onClick={() => void choose(false)}>{dry?.name ?? 'Choose WAV or MP3…'}</Button>
          </Prop>
          <PropNum label="Output gain" value={trim} min={-90} max={36} unit="dB" step={0.5} onChange={(v) => { reset(); setTrim(v ?? 0) }} />
          <PropSelect<AmpFormat> label="Format" value={format} options={[{ value: 'pcm24', label: 'WAV, 24-bit' }, { value: 'mp3', label: 'MP3, 256 kbit/s' }]} onChange={(v) => { reset(); setFormat(v) }} />
        </fieldset>
        <div className="export-result" aria-live="polite">
          {busy ? (
            <Progress value={Math.round(progress * 100)} label={progress === 1 ? 'Encoding' : 'Re-amping'} />
          ) : error ? (
            <p role="alert">{error}</p>
          ) : result ? (
            <>
              <p>{result.rate} Hz · {result.peak ? (20 * Math.log10(result.peak)).toFixed(1) + ' dBFS peak before encoding' : 'Silent output'}</p>
              <Player url={result.url} seconds={result.seconds} label="Re-amped take" />
            </>
          ) : <p>Use a mono or stereo recording and a Linear, LSTM or WaveNet model up to 1 MiB.</p>}
        </div>
      </Dialog.Body>
      <Dialog.Footer>
        {busy ? <Button onClick={() => job.current?.abort()}>Cancel</Button> : <Dialog.Close render={<Button>Close</Button>} />}
        {result ? (
          <Button variant="primary" icon={<IconDownload />} onClick={() => save(result.name, result.blob)}>Download</Button>
        ) : (
          <Button variant="primary" disabled={!model || !dry || busy} onClick={() => void run()}>Re-amp</Button>
        )}
      </Dialog.Footer>
    </Dialog.Popup>
  )
}
