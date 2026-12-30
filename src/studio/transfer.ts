// Files coming in, whatever they are.
import { toast } from 'glass-ux/toast'
import { readBundle, readJson } from '~/model/bundle'
import { readMidi } from '~/model/midi'
import type { Doc } from '~/model/song'
import { importAudio, save } from './session'
import { openDoc } from './store'
import { showPanel } from './ui-state'
import { addAsset, measurePeaks, restoreKitFiles, type Asset } from '~/model/files'
import { writeAsset } from '~/model/storage'
import { engine } from '~/audio/engine'

const TYPES: Record<string, string> = { mp3: 'audio/mpeg', wav: 'audio/wav', flac: 'audio/flac', opus: 'audio/ogg', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac' }
async function open(doc: Doc) {
  restoreKitFiles(doc.instruments)
  openDoc(doc)
  await save()
  toast.success(`${doc.title} imported.`)
}
export async function importFiles(files: readonly File[]) {
  const imported: Asset[] = []
  for (const file of files) {
    const name = file.name.replace(/\.(song\.json|[^.]+)$/i, '')
    try {
      if (/\.json$/i.test(file.name)) await open(readJson(JSON.parse(await file.text()), name))
      else if (/\.midi?$/i.test(file.name))
        await open({
          title: name,
          song: readMidi(await file.arrayBuffer(), name),
          ...{ instruments: {}, conditions: [] },
        })
      else if (/\.zip$/i.test(file.name)) {
        const { doc, audio } = readBundle(new Uint8Array(await file.arrayBuffer()))
        const context = await engine.prepare()
        for (const { file: id, data } of audio) {
          const buffer = await context.decodeAudioData(data.buffer.slice(0))
          const blob = new Blob([data], { type: TYPES[id.split('.').at(-1)!.toLowerCase()] ?? '' })
          const asset = { file: id, blob, name: id, seconds: buffer.duration, peaks: measurePeaks(buffer), added: Date.now() }
          addAsset(asset)
          await writeAsset(asset).catch(() => {})
        }
        await open(doc)
      } else imported.push(await importAudio(file))
    } catch (error) {
      toast.danger(`${file.name} was not imported.`, { description: error instanceof Error ? error.message : String(error) })
    }
  }
  if (imported.length) {
    showPanel('library')
    toast.success(imported.length === 1 ? `${imported[0]!.name} is in the library.` : `${imported.length} audio files are in the library.`)
  }
  return imported
}
