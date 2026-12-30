// Collect the sample bank and the demo songs from their source checkouts.
//
//   node scripts/import-content.mjs --soundplan=<checkout> --sidereal=<checkout> --orchard=<checkout>
//
// Writes public/bank (every bundled instrument sample, and the drum kit from drum-kit.mjs) and public/demos (songs, Opus clips, waveform
// peaks and a rights ledger). Needs ffmpeg with libopus. Sidereal recordings come from its local LFS store.
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { compileSong } from 'soundplan'
import { addDrumKit } from './drum-kit.mjs'

const run = promisify(execFile)
const arg = (name) => {
  const value = process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
  if (!value) throw Error(`Missing --${name}=<checkout>`)
  return resolve(value)
}
const soundplan = arg('soundplan')
const sidereal = arg('sidereal')
const orchard = arg('orchard')
const RATE = 48000
const GUARD = 5760 // 120 ms of real audio around each cut, skipped at playback, so the codec has no hard edge.
const PEAKS_PER_SECOND = 40

const root = resolve(import.meta.dirname, '..')
const bankDir = join(root, 'public/bank')
const demoDir = join(root, 'public/demos')
const json = async (path) => JSON.parse(await readFile(path, 'utf8'))

// The editable performance lives in this repository. Only the legacy mix
// comes from Soundplan's examples. Keep the local project and its takes
// when refreshing the generated scores, bank and clips.
const finale = 'soundplan-finale-foundry-29'
const project = await json(join(demoDir, finale + '.json'))
const takes = new Set(Object.keys(project.peaks))
const audioLedger = (await json(join(demoDir, 'ledger.json'))).filter((e) => takes.has(e.file))
if (audioLedger.length !== takes.size) throw Error('Missing Finale sample credits')
await rm(bankDir, { recursive: true, force: true })
await mkdir(bankDir, { recursive: true })
for (const file of await readdir(demoDir))
  if (file.endsWith('.json') && file !== finale + '.json' && file !== 'ledger.json' && file !== 'index.json') await rm(join(demoDir, file))
for (const file of await readdir(join(demoDir, 'audio')))
  if (!takes.has(file)) await rm(join(demoDir, 'audio', file))

const sha = (data) => createHash('sha256').update(data).digest('hex')
async function pool(items, work) {
  const queue = [...items]
  await Promise.all(
    Array.from({ length: Math.max(2, Math.min(12, availableParallelism() - 2)) }, async () => {
      for (let item = queue.shift(); item; item = queue.shift()) await work(item)
    }),
  )
}

// ---- Instruments ---------------------------------------------------------------------------------

const instruments = await json(join(soundplan, 'bank/instruments.json'))
const performance = await json(join(soundplan, 'performance/instruments.json'))
const contacts = await json(join(soundplan, 'performance/contacts/ledger.json'))
const orchardSamples = await json(join(orchard, 'packages/assets/music/samples.json'))
Object.assign(instruments, performance)
// Finger lifts for note-off contacts, spread over the guitar range as in soundplan/tools/ensemble.mjs.
instruments.stringLift = {
  attack: 0,
  release: 0,
  oneShot: true,
  zones: [40, 48, 56, 64, 72, 80].flatMap((r) => contacts.files.map(({ file }) => ({ file, root: r, min: 0 }))),
}
// Alternate bow contacts from the two recorded dynamics, as in soundplan/tools/performance.mjs.
for (const [name, source] of [
  ['bowSection', 'violins'],
  ['bowLow', 'cellos'],
])
  instruments[name] = {
    ...instruments[source],
    zones: instruments[source].zones.map((z) => ({ ...z, min: 0, attack: z.min === 0 ? 0.027 : 0.011, release: 0.35 })),
  }
instruments.knell = { attack: 0.002, release: 1.65, zones: [{ file: 'knell_63.mp3', root: 63, min: 0 }] }

const ledger = []
const wanted = new Set(Object.values(instruments).flatMap((i) => (i.zones ?? []).map((z) => z.file)))
const coreLedger = new Map((await json(join(soundplan, 'bank/ledger.json'))).map((x) => [x.file, x]))
for (const file of wanted) {
  const places = [
    [join(soundplan, 'bank', file), () => ({ collection: 'core', ...coreLedger.get(file) })],
    [
      join(soundplan, 'performance', file),
      () => ({ collection: 'performance', file, author: 'OpenAI Sound', licence: 'Generated project output, no separate licence' }),
    ],
    [
      join(soundplan, 'performance/contacts', file),
      () => ({ collection: 'contacts', file, author: 'OpenAI Sound', licence: 'Generated project output, no separate licence' }),
    ],
    [
      join(orchard, 'packages/assets/music', file),
      () => ({ collection: 'orchard', ...orchardSamples.find((x) => x.file === file) }),
    ],
  ]
  const place = places.find(([path]) => existsSync(path))
  if (!place) throw Error('Missing sample ' + file)
  const data = await readFile(place[0])
  const entry = { ...place[1](), bytes: data.length, sha256: sha(data) }
  if (!entry.licence) throw Error('No licence recorded for ' + file)
  ledger.push(entry)
  await writeFile(join(bankDir, file), data)
}
// Alternates of the core recordings that no zone selects. They stay available to custom instruments.
for (const file of await readdir(join(soundplan, 'bank'))) {
  if (!/\.(mp3|flac|opus|wav)$/.test(file) || wanted.has(file)) continue
  const data = await readFile(join(soundplan, 'bank', file))
  ledger.push({ collection: 'core', ...coreLedger.get(file), file, bytes: data.length, sha256: sha(data), unmapped: true })
  await copyFile(join(soundplan, 'bank', file), join(bankDir, file))
}
// The studio warns about notes that outlast their sample without decoding the whole bank.
await pool([...ledger], async (entry) => {
  const path = join(bankDir, entry.file)
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path])
  entry.seconds = Math.round(Number(stdout) * 1000) / 1000
})
await writeFile(join(bankDir, 'instruments.json'), JSON.stringify(instruments))
await writeFile(join(bankDir, 'ledger.json'), JSON.stringify(ledger, null, 1) + '\n')
await addDrumKit(bankDir)
console.log('bank', Object.keys(instruments).length, 'instruments', ledger.length, 'files')

// ---- Audio clips ---------------------------------------------------------------------------------

const decode = async (path) => {
  const { stdout } = await run(
    'ffmpeg',
    ['-nostdin', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', String(RATE), '-'],
    { encoding: 'buffer', maxBuffer: 1 << 30 },
  )
  return new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.byteLength))
}
const encode = async (pcm, path) => {
  const child = execFile('ffmpeg', [
    ...['-nostdin', '-v', 'error', '-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', 'pipe:0'],
    ...['-map_metadata', '-1', '-c:a', 'libopus', '-b:a', '160k', '-fflags', '+bitexact', '-flags:a', '+bitexact', path],
  ].filter((a) => a !== '-nostdin'))
  const done = new Promise((ok, fail) => child.on('close', (code) => (code ? fail(Error('ffmpeg ' + code)) : ok())))
  child.stdin.end(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength))
  await done
}
function peaks(pcm) {
  const size = RATE / PEAKS_PER_SECOND
  const out = Buffer.alloc(Math.ceil(pcm.length / 2 / size))
  for (let i = 0; i < out.length; i++) {
    let top = 0
    for (let k = i * size * 2; k < Math.min(pcm.length, (i + 1) * size * 2); k++) top = Math.max(top, Math.abs(pcm[k]))
    out[i] = Math.min(255, Math.round(top * 255))
  }
  return out.toString('base64')
}

const byHash = new Map() // source hash -> public file name
const clipPeaks = {}
const rights = {
  author: 'OpenAI Sound',
  licence: 'Generated project output, no separate licence',
  terms: 'https://openai.com/policies/terms-of-use/',
}
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** Copy an existing Opus clip under a readable name. */
const copies = []
function adopt(path, name, source) {
  const key = path
  if (byHash.has(key)) return byHash.get(key)
  const file = name + '.opus'
  byHash.set(key, file)
  copies.push({ path, file, source })
  return file
}

// ---- Songs ---------------------------------------------------------------------------------------

const demos = []
const demo = (entry) => demos.push(entry)
const git = (repo, path) =>
  execFileSync('git', ['-C', repo, 'show', 'origin/main:' + path], { maxBuffer: 1 << 28 })

// 1. The Soundplan scores: the tracker transcription and the recording it came from.
const TITLES = {
  '01-theme-piano': ['Piano study A', 'Piano and story'],
  '02-theme-piano': ['Piano study B', 'Piano and story'],
  '03-theme-development': ['Theme development', 'Piano and story'],
  '04-deep-space': ['Deep space', 'Piano and story'],
  '05-space-combat': ['Space combat', 'Combat'],
  '06-theme-finale-v02b': ['Finale, original mix', 'Themes'],
  '07-main-theme': ['Main theme', 'Themes'],
  '10-scifi-a-vast': ['Vast', 'Synth'],
  '11-scifi-b-pulse': ['Pulse', 'Adaptive'],
  '12-scifi-c-eerie': ['Eerie', 'Synth'],
  '13-question-synth': ['Question', 'Synth'],
  '14-return-synth': ['Return', 'Synth'],
  '15-relay-synth': ['Relay', 'Synth'],
  '16-violin-synth': ['Violin and synth', 'Synth'],
  '17-string-harmonics': ['String harmonics', 'Dark'],
  '18-classical-guitar': ['Classical guitar', 'Piano and story'],
  '19-riff-combat': ['Riff combat', 'Adaptive'],
  '21-station': ['Station', 'Stations and flight'],
  '21-station-quiet-v02': ['Quiet ship', 'Stations and flight'],
  '22-quantum': ['Quantum travel', 'Stations and flight'],
  '22-quantum-v02': ['Quantum travel, drive only', 'Stations and flight'],
}
const jobs = []
for (const [id, [title, group]] of Object.entries(TITLES)) {
  const song = await json(join(soundplan, 'examples', id + '.song.json'))
  demo({ id: 'soundplan-' + id, title, group, source: 'Soundplan', song })
  for (const layer of song.recording ?? [])
    jobs.push(async () => {
      const parts = await Promise.all(layer.clips.map((c) => decode(join(soundplan, 'phrases', c.file))))
      await Promise.all(
        layer.clips.map(async (clip, i) => {
          const whole = parts[i].subarray(0, clip.frames * 2)
          const before = i ? parts[i - 1].subarray(-GUARD * 2) : new Float32Array(0)
          const after = parts[i + 1]?.subarray(0, GUARD * 2) ?? new Float32Array(0)
          const pcm = new Float32Array(before.length + whole.length + after.length)
          pcm.set(before)
          pcm.set(whole, before.length)
          pcm.set(after, before.length + whole.length)
          const file = `${id}-${slug(layer.name)}-${String(i + 1).padStart(2, '0')}.opus`
          await encode(pcm, join(demoDir, 'audio', file))
          clipPeaks[file] = peaks(pcm)
          audioLedger.push({ file, ...rights, source: 'soundplan/phrases/' + clip.file, changes: 'Opus 160 kbps with 120 ms guards' })
          clip.file = file
          if (before.length) clip.offset = before.length / 2 / RATE
        }),
      )
    })
  for (const [name, sting] of Object.entries(song.stingers ?? {}))
    jobs.push(async () => {
      const pcm = await decode(join(soundplan, 'phrases', sting.file))
      const file = `${id}-${slug(name)}.opus`
      await encode(pcm, join(demoDir, 'audio', file))
      clipPeaks[file] = peaks(pcm)
      audioLedger.push({ file, ...rights, source: 'soundplan/phrases/' + sting.file, changes: 'Opus 160 kbps' })
      sting.file = file
    })
}
await pool(jobs, (job) => job())

// 2. The long and adaptive pieces from Sidereal. Their clips are content-addressed Opus in LFS.
const catalogue = JSON.parse(git(sidereal, 'packages/render/src/music-catalogue.json'))
const lfs = (file) => {
  const oid = file.split('.')[0]
  const path = join(sidereal, '.git/lfs/objects', oid.slice(0, 2), oid.slice(2, 4), oid)
  if (!existsSync(path)) throw Error('Fetch LFS object ' + oid)
  return path
}
const relink = (song, id) => {
  const names = new Map()
  const link = (file, base) => {
    if (!names.has(file)) names.set(file, adopt(lfs(file), base, 'sidereal_spacetime/music/' + file))
    return names.get(file)
  }
  for (const layer of song.recording ?? []) {
    layer.clips.forEach((clip, i) => {
      const n = String(i + 1).padStart(2, '0')
      clip.file = link(clip.file, `${id}-${slug(layer.name)}-${n}`)
      clip.takes?.forEach((take, k) => (take.file = link(take.file, `${id}-${slug(layer.name)}-${n}-take${k + 2}`)))
    })
  }
  for (const [name, s] of Object.entries(song.stingers ?? {})) s.file = link(s.file, `${id}-${slug(name)}`)
}
const row = (id) => catalogue.find((r) => r.id === id)
const music = (file) => JSON.parse(git(sidereal, 'apps/client/public/music/' + file))
for (const [id, title, group] of [
  ['28-conversation-v01', 'Conversation', 'Adaptive'],
  ['22-hyperspace-long-v01', 'Hyperspace', 'Adaptive'],
  ['23-field-long-v01', 'Field, far to near', 'Adaptive'],
  ['25-station-long-v01', 'Station, long', 'Stations and flight'],
  ['26-flight-long-v01', 'Flight, long', 'Stations and flight'],
  ['21-cabin-long-v01', 'Cabin, long', 'Stations and flight'],
  ['24-dark-bass-long-v01', 'Dark bass, long', 'Dark'],
  ['24-dark-pulse-long-v01', 'Dark pulse, long', 'Dark'],
  ['24-dark-heartbeat-v02', 'Heartbeat', 'Dark'],
  ['23-detuned-violin-v01', 'Detuned violin', 'Dark'],
  ['27-story-v01', 'Story', 'Piano and story'],
]) {
  const song = music(row(id).score)
  relink(song, id.replace(/-v\d+$/, ''))
  demo({ id: 'sidereal-' + id.replace(/-v\d+$/, ''), title, group, source: 'Sidereal', song })
}
{
  // Six stems, each with an alternate take on every other pass.
  const { song } = music(row('19-riff-combat-v02').phrases.file)
  relink(song, '19-combat-takes')
  demo({ id: 'sidereal-19-combat-takes', title: 'Riff combat, two takes', group: 'Adaptive', source: 'Sidereal', song })
}
{
  // A note score with an instrument bank cut from its own recording.
  const track = music(row('25-station-synth-v01').tracker.file)
  const recording = music(row('25-station-synth-v01').score)
  relink(recording, '25-station-synth')
  track.song.recording = recording.recording
  for (const [name, def] of Object.entries(track.instruments))
    def.zones.forEach((z, i) => {
      z.file = adopt(lfs(z.file), `25-station-synth-note-${slug(name)}-${i + 1}`, 'sidereal_spacetime/music/' + z.file)
    })
  const own = Object.fromEntries(Object.entries(track.instruments).map(([k, v]) => ['station-' + k, v]))
  for (const c of track.song.channels) c.sample = 'station-' + c.sample
  demo({
    ...{ id: 'sidereal-25-station-synth', title: 'Station synth, own bank', group: 'Stations and flight' },
    ...{ source: 'Sidereal', song: track.song, instruments: own },
  })
}

// 3. Orchard Cellar's tracker songs. They play from the bundled bank.
const ORCHARD = {
  audition_camp: ['Orchard home, camp', 'Calm'],
  audition_day: ['Day', 'Calm'],
  audition_crossing: ['Crossing', 'Calm'],
  hearth_thread: ['Hearth thread', 'Calm'],
  open_windows: ['Open windows', 'Calm'],
  last_orange: ['Last orange', 'Calm'],
  the_well_star: ['The well star', 'Calm'],
  roof_after_midnight: ['Roof after midnight', 'Calm'],
  chairs_on_tables: ['Chairs on tables', 'Calm'],
  oak_and_slate: ['Oak and slate', 'Calm'],
  one_step_down: ['One step down', 'Calm'],
  salt_mirage: ['Salt mirage', 'Calm'],
  draft_farm: ['Farm', 'Calm'],
  draft_willowharbour: ['Willowharbour', 'Calm'],
  draft_pine: ['Pines', 'Dark'],
  draft_cinderwake: ['Cinderwake', 'Dark'],
  draft_delve_cavern: ['Delve cavern', 'Dark'],
  draft_ichor: ['Ichor', 'Dark'],
  draft_bell: ['Bell', 'Dark'],
  draft_pursuit: ['Pursuit', 'Fights'],
  fight_crossing: ['Fight at the crossing', 'Fights'],
  fight_harbour: ['Fight at the harbour', 'Fights'],
  fight_pines: ['Fight in the pines', 'Fights'],
  fight_desert: ['Fight in the desert', 'Fights'],
  fight_crypt: ['Fight in the crypt', 'Fights'],
  fight_cavern: ['Fight in the cavern', 'Fights'],
  fight_caldera: ['Fight in the caldera', 'Fights'],
  fight_cinderwake: ['Fight at Cinderwake', 'Fights'],
  draft_crypt_b: ['Crypt guardian', 'Guardians'],
  draft_cavern_b: ['Cavern guardian', 'Guardians'],
  draft_caldera_b: ['Caldera guardian', 'Guardians'],
  draft_furnace: ['Furnace', 'Guardians'],
  draft_monolith: ['Monolith', 'Guardians'],
  draft_afterglow: ['Afterglow', 'Guardians'],
}
for (const [id, [title, group]] of Object.entries(ORCHARD)) {
  const song = await json(join(orchard, 'packages/assets/music', id + '.song.json'))
  // Orchard adds fields for its own director. Keep what a Soundplan score can hold.
  for (const key of ['quotesMotif', 'arc']) delete song[key]
  demo({ id: 'orchard-' + slug(id.replace(/^(draft|audition)_/, '')), title, group, source: 'Orchard Cellar', song })
}

await pool(copies, async ({ path, file, source }) => {
  const data = await readFile(path)
  await writeFile(join(demoDir, 'audio', file), data)
  clipPeaks[file] = peaks(await decode(path))
  audioLedger.push({ file, ...rights, source, changes: 'Renamed copy', sha256: sha(data) })
})

const index = []
for (const { song, instruments: own, ...meta } of demos) {
  const compiled = compileSong(song, { conditions: song.channels.flatMap((c) => c.patterns.map((p) => p.when).filter(Boolean)) })
  const files = new Set([
    ...(song.recording ?? []).flatMap((l) => l.clips.flatMap((c) => [c.file, ...(c.takes ?? []).map((t) => t.file)])),
    ...Object.values(song.stingers ?? {}).map((s) => s.file),
    ...Object.values(own ?? {}).flatMap((i) => (i.zones ?? []).map((z) => z.file)),
  ])
  if (meta.id === 'soundplan-06-theme-finale-v02b') {
    const score = compileSong(project.song)
    index.push({
      id: finale, title: project.title, group: meta.group, source: 'Soundplan · Foundry 29',
      bpm: project.song.bpm, bars: project.song.loopBars, seconds: Math.round(score.lengthSeconds * 10) / 10,
      notes: score.notes.length, channels: project.song.channels.length, layers: 0, sections: 0,
    })
  }
  await writeFile(
    join(demoDir, meta.id + '.json'),
    JSON.stringify({
      ...{ format: 'soundplan-composer', version: 1, title: meta.title, song, instruments: own ?? {} },
      peaks: Object.fromEntries([...files].map((f) => [f, clipPeaks[f]])),
    }),
  )
  index.push({
    ...meta,
    bpm: Math.round(song.bpm * 10) / 10,
    bars: song.loopBars,
    seconds: Math.round(compiled.lengthSeconds * 10) / 10,
    notes: compiled.notes.length,
    channels: song.channels.length,
    layers: song.recording?.length ?? 0,
    sections: song.sections?.length ?? 0,
  })
}
await writeFile(join(demoDir, 'index.json'), JSON.stringify(index, null, 1) + '\n')
audioLedger.sort((a, b) => a.file.localeCompare(b.file))
await writeFile(join(demoDir, 'ledger.json'), JSON.stringify(audioLedger, null, 1) + '\n')
console.log('demos', index.length, 'songs', audioLedger.length, 'clips')
