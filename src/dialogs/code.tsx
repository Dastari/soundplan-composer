import { CopyButton } from 'glass-ux/copy-button'
import { Button } from 'glass-ux/button'
import { Dialog } from 'glass-ux/dialog'
import { Segmented } from 'glass-ux/segmented'
import { useState } from 'react'
import { slug } from '~/model/song'
import { showDialog } from '~/studio/ui-state'
import { useStudio } from '~/studio/store'

export function CodeDialog() {
  const { doc, source } = useStudio()
  const { song } = doc
  const [recorded, setRecorded] = useState(!!song.recording?.length && source !== 'notes')
  const file = slug(doc.title)
  const section = song.sections?.[0]?.name
  const sting = Object.keys(song.stingers ?? {})[0]
  const player = `import { Player, protectOutput } from 'soundplan'
import score from './${file}.song.json'

export async function playScore(context, destination) {
  const output = await protectOutput(context, destination)
  const player = new Player(context, output.input, (file) => '/phrases/' + file)
  await player.load(score)
  player.play({ intensity: 0, repeat: true${section ? `, section: '${section}'` : ''} })
  return {
    attack: () => player.setState('combat'),
    calm: () => player.setState('calm'),
    intensity: (value) => player.setIntensity(value),${sting ? `\n    accent: () => player.stinger('${sting}'),` : ''}
    stop() {
      player.dispose()
      output.dispose()
    },
  }
}`
  const tracker = `import { compileSong, MusicMixer, protectOutput, SampleBank, Sequencer } from 'soundplan'
import instruments from './instruments.json'
import score from './${file}.song.json'

export async function playScore(context, destination) {
  const song = compileSong(score${doc.conditions.length ? `, { conditions: ${JSON.stringify(doc.conditions)} }` : ''})
  const bank = new SampleBank(instruments, (file) => '/samples/' + file)
  await bank.prepare(context, song)
  const output = await protectOutput(context, destination)
  const mixer = new MusicMixer(context, output.input, bank)
  const deck = mixer.createDeck(song)
  const sequencer = new Sequencer({
    currentTime: () => context.currentTime,
    automate: (...args) => deck.automate(...args),
    playVoice: (voice) => deck.playVoice(voice),
    setIntensity: (...args) => deck.setIntensity(...args),
    setInterval: (run, ms) => window.setInterval(run, ms),
    clearInterval: (id) => window.clearInterval(id),
  })
  deck.fadeTo(1, 0.1)
  sequencer.start(song, { at: context.currentTime + 0.05, loop: ${!!song.loop} })
  return () => {
    sequencer.stop()
    deck.dispose()
    mixer.dispose()
    output.dispose()
  }
}`
  const code = recorded ? player : tracker
  return (
    <Dialog.Popup size="lg">
      <Dialog.Header title="Use in a game" subtitle={`${file}.song.json`} />
      <Dialog.Body>
        {!!song.recording?.length && (
          <Segmented
            {...{ size: 'sm', value: recorded ? 'recorded' : 'notes' }}
            aria-label="Play"
            options={[
              { value: 'notes', label: 'Notes' },
              { value: 'recorded', label: 'Recorded layers' },
            ]}
            onValueChange={(v) => setRecorded(v === 'recorded')}
          />
        )}
        <pre className="code" tabIndex={0}>
          <code>{code}</code>
        </pre>
      </Dialog.Body>
      <Dialog.Footer start={<CopyButton value={code} label="Copy code" showLabel />}>
        <Dialog.Close render={<Button>Close</Button>} />
        <Button variant="primary" onClick={() => showDialog('export')}>
          Export the files…
        </Button>
      </Dialog.Footer>
    </Dialog.Popup>
  )
}
