// Build the drum kit: one instrument on the General MIDI drum notes, from VCSL's CC0 recordings.
//
//   node scripts/drum-kit.mjs [--cache=<directory>]
//
// Rebuild kit source files for review away from the shared playback bank.
// Needs ffmpeg with LAME.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gaplessRange } from 'soundplan'
import oldNames from './kit-0.2.json' with { type: 'json' }

const COMMIT = 'c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e' // The one the core bank was cut from.
const REPO = 'sgossner/VCSL'
const RATE = 44100
const HEADROOM = 3 // dB below the levels here, so the sharpest strokes keep their place in the balance.

const drum = 'Membranophones/Struck Membranophones/'
const metal = 'Idiophones/Struck Idiophones/'
/** Two takes for each velocity layer: names with {r} as the take number. */
const pairs = (path, layers) => layers.map(([min, name]) => [min, [1, 2].map((r) => path + name.replace('{r}', r) + '.wav')])
const single = (path, layers) => layers.map(([min, ...names]) => [min, names.map((n) => path + n + '.wav')])

/** Loudest 400 ms in LUFS for every take of a piece, so the kit is balanced at equal velocity. */
const RECORDINGS = {
  kick: { level: -13.5, most: 1.2, layers: single(drum + 'Bass Drum 2/', [[0, 'bassdrum_hit_pp1', 'bassdrum_hit_pp2'], [0.38, 'bassdrum_hit_mp1', 'bassdrum_hit_mp2'], [0.6, 'bassdrum_hit_mf1', 'bassdrum_hit_mf2'], [0.8, 'bassdrum_hit_f'], [0.92, 'bassdrum_hit_ff']]) },
  stick: { level: -20, most: 0.6, layers: pairs(drum + 'Snare Drum, Modern 2/', [[0, 'Snare3M_Xstick_v2_rr{r}_Mid']]) },
  snare: { level: -14.5, most: 1.2, layers: pairs(drum + 'Snare Drum, Modern 1/', [[0, 'Snare2_HitSN_v3_rr{r}_Mid'], [0.32, 'Snare2_HitSN_v5_rr{r}_Mid'], [0.52, 'Snare2_HitSN_v6_rr{r}_Mid'], [0.7, 'Snare2_HitSN_v7_rr{r}_Mid'], [0.86, 'Snare2_HitSN_v9_rr{r}_Mid']]) },
  rimshot: { level: -14, most: 1.6, layers: pairs(drum + 'Snare Drum, Modern 3/', [[0, 'Snare4_rimshot_v2_rr{r}_Mid'], [0.6, 'Snare4_rimshot_v4_rr{r}_Mid']]) },
  clap: { level: -18, most: 0.8, layers: single(metal + 'Claps/', [[0, 'Clap_rr1', 'Clap_rr2', 'Clap_rr3', 'Clap_rr4']]) },
  closed: { level: -24, most: 0.6, layers: pairs(metal + 'Hi-Hat Cymbal/', [[0, 'HiHat_HitC_v1_rr{r}_Mid'], [0.36, 'HiHat_HitC_v2_rr{r}_Mid'], [0.6, 'HiHat_HitC_v3_rr{r}_Mid'], [0.82, 'HiHat_HitC_v4_rr{r}_Mid']]) },
  pedal: { level: -27, most: 0.6, layers: pairs(metal + 'Hi-Hat Cymbal/', [[0, 'HiHat_Close_rr{r}_Mid']]) },
  open: { level: -22, most: 3, layers: pairs(metal + 'Hi-Hat Cymbal/', [[0, 'HiHat_HitLoose_rr{r}_Mid'], [0.55, 'HiHat_HitO_rr{r}_Mid']]) },
  lowtom: { level: -16, most: 2.2, layers: pairs(drum + 'Tom 2/Stick/', [[0, 'TomL_HitS_v2_rr{r}_Mid'], [0.5, 'TomL_HitS_v3_rr{r}_Mid'], [0.8, 'TomL_HitS_v4_rr{r}_Mid']]) },
  hightom: { level: -16, most: 2.2, layers: pairs(drum + 'Tom 1/Stick/', [[0, 'TomH_HitS_v2_rr{r}_Mid'], [0.5, 'TomH_HitS_v3_rr{r}_Mid'], [0.8, 'TomH_HitS_v4_rr{r}_Mid']]) },
  crash: { level: -19, most: 5, layers: single(metal + 'Clash Cymbals 1/', [[0, 'cymbal_crash1_mp1', 'cymbal_crash1_mp2'], [0.6, 'cymbal_crash1_mf1', 'cymbal_crash1_mf2'], [0.88, 'cymbal_crash1_ff2', 'cymbal_crash1_ff3']]) },
  crash2: { level: -19, most: 5, layers: single(metal + 'Suspended Cymbal 2/', [[0, 'susCymb2_hit_mp1'], [0.5, 'susCymb2_hit_mf1'], [0.75, 'susCymb2_hit_f1'], [0.9, 'susCymb2_hit_fff1']]) },
  dark: { level: -19, most: 5, layers: single(metal + 'Suspended Cymbal 1/', [[0, 'susCymb1_hit_mp1'], [0.6, 'susCymb1_hit_f1'], [0.88, 'susCymb1_hit_fff1']]) },
  ride: { level: -24, most: 4, layers: single(metal + 'Suspended Cymbal 2/', [[0, 'susCymb2_hit_stick_pp1'], [0.45, 'susCymb2_hit_stick_mp1'], [0.75, 'susCymb2_hit_stick_mf1']]) },
  ride2: { level: -24, most: 4, layers: single(metal + 'Suspended Cymbal 1/', [[0, 'susCymb1_hit_stick_pp1'], [0.45, 'susCymb1_hit_stick_mp1'], [0.75, 'susCymb1_hit_stick_f1']]) },
  bell: { level: -22, most: 4, layers: single(metal + 'Suspended Cymbal 2/', [[0, 'susCymb2_hit_bell_p1'], [0.6, 'susCymb2_hit_bell_f1']]) },
  cowbell: { level: -21, most: 1, layers: single(metal + 'Cowbells/', [[0, 'Cowbell2_Normal_v2_rr1_Mid'], [0.6, 'Cowbell2_Normal_v3_rr1_Mid']]) },
  tambourine: { level: -23, most: 0.9, layers: single(metal + 'Tambourine 1/', [[0, 'Tamb1_Hit_v1_rr1_Mid'], [0.6, 'Tamb1_Hit_v2_rr1_Mid']]) },
  shaker: { level: -26, most: 0.4, layers: single(metal + 'Shaker, Small/', [[0, 'Mid_ShakerDouble_Down_rr1', 'Mid_ShakerDouble_Down_rr2']]) },
  shaker2: { level: -26, most: 0.4, layers: single(metal + 'Shaker, Small/', [[0, 'Mid_ShakerHighFaster_Up_rr1', 'Mid_ShakerHighFaster_Up_rr2']]) },
  cabasa: { level: -25, most: 0.7, layers: pairs(metal + 'Cabasa/', [[0, 'Cabasa1_Hit_rr{r}_Mid']]) },
  vibraslap: { level: -22, most: 2.4, layers: single(metal + 'Vibraslap/Legacy/', [[0, 'vibraslap_rr1', 'vibraslap_rr2']]) },
  highbongo: { level: -18, most: 0.9, layers: pairs(drum + 'Bongos/', [[0, 'BongoH_Hit1_v1_rr{r}_Mid'], [0.45, 'BongoH_Hit1_v2_rr{r}_Mid'], [0.75, 'BongoH_Hit1_v3_rr{r}_Mid']]) },
  lowbongo: { level: -18, most: 0.9, layers: pairs(drum + 'Bongos/', [[0, 'BongoL_Hit1_v1_rr{r}_Mid'], [0.45, 'BongoL_Hit1_v2_rr{r}_Mid'], [0.75, 'BongoL_Hit1_v3_rr{r}_Mid']]) },
  muteconga: { level: -19, most: 0.7, layers: pairs(drum + 'Conga/', [[0, 'Quinto_HitFM1_v1_rr{r}_Sum'], [0.6, 'Quinto_HitFM1_v2_rr{r}_Sum']]) },
  highconga: { level: -18, most: 0.9, layers: pairs(drum + 'Conga/', [[0, 'Quinto_HitN_v1_rr{r}_Sum'], [0.45, 'Quinto_HitN_v2_rr{r}_Sum'], [0.75, 'Quinto_HitN_v3_rr{r}_Sum']]) },
  lowconga: { level: -18, most: 0.9, layers: pairs(drum + 'Conga/', [[0, 'Tumba_HitN_v1_rr{r}_Sum'], [0.35, 'Tumba_HitN_v2_rr{r}_Sum'], [0.6, 'Tumba_HitN_v3_rr{r}_Sum'], [0.82, 'Tumba_HitN_v4_rr{r}_Sum']]) },
  highagogo: { level: -23, most: 1, layers: single(metal + 'Agogo Bells/', [[0, 'Agogo_High_v1_rr1_Mid'], [0.45, 'Agogo_High_v2_rr1_Mid'], [0.75, 'Agogo_High_v3_rr1_Mid']]) },
  lowagogo: { level: -23, most: 1.6, layers: single(metal + 'Agogo Bells/', [[0, 'Agogo_Low_v1_rr1_Mid'], [0.6, 'Agogo_Low_v2_rr1_Mid']]) },
  claves: { level: -22, most: 0.7, layers: single(metal + 'Claves/', [[0, 'Claves1_Hit_v1_rr1_Mid'], [0.45, 'Claves1_Hit_v2_rr1_Mid'], [0.75, 'Claves1_Hit_v3_rr1_Mid']]) },
  woodblock: { level: -21, most: 0.7, layers: single(metal + 'Woodblock/', [[0, 'wood_click_pp_rr1', 'wood_click_pp_rr2'], [0.4, 'wood_click_mp'], [0.75, 'wood_click_ff']]) },
  triangle: { level: -26, most: 3.5, layers: pairs(metal + 'Triangles/', [[0, 'Triangle1_Hit_v1_rr{r}_Mid'], [0.6, 'Triangle1_Hit_v2_rr{r}_Mid']]) },
  mutetriangle: { level: -27, most: 0.6, layers: pairs(metal + 'Triangles/', [[0, 'Triangle1_HitFM_v1_rr{r}_Mid']]) },
  sleigh: { level: -24, most: 1.4, layers: pairs(metal + 'Sleigh Bells/', [[0, 'Sleighbells_Hit_rr{r}_Mid']]) },
  bigdrum: { level: -14.5, most: 3.2, layers: pairs(drum + 'Bass Drum 1/', [[0, 'BDrumNew_hit_v2_rr{r}_Sum'], [0.35, 'BDrumNew_hit_v3_rr{r}_Sum'], [0.6, 'BDrumNew_hit_v5_rr{r}_Sum'], [0.82, 'BDrumNew_hit_v7_rr{r}_Sum']]) },
}
/** General MIDI note, the recording it plays, cents of tuning and seconds it rings after the note ends. */
const NOTES = [
  [35, 'bigdrum', 0, 2.2], [36, 'kick', 0, 0.7], [37, 'stick', 0, 0.4], [38, 'snare', 0, 0.7], [39, 'clap', 0, 0.5], [40, 'rimshot', 0, 0.9],
  [41, 'lowtom', -500, 1.6], [42, 'closed', 0, 0.35], [43, 'lowtom', -250, 1.5], [44, 'pedal', 0, 0.35], [45, 'lowtom', 0, 1.4], [46, 'open', 0, 0.16],
  [47, 'hightom', -250, 1.3], [48, 'hightom', 0, 1.2], [49, 'crash', 0, 4], [50, 'hightom', 250, 1.1], [51, 'ride', 0, 2.8], [52, 'dark', 0, 4],
  [53, 'bell', 0, 2.8], [54, 'tambourine', 0, 0.6], [55, 'crash', 600, 1.1], [56, 'cowbell', 0, 0.6], [57, 'crash2', 0, 4], [58, 'vibraslap', 0, 1.8], [59, 'ride2', 0, 2.8],
  [60, 'highbongo', 0, 0.6], [61, 'lowbongo', 0, 0.6], [62, 'muteconga', 0, 0.4], [63, 'highconga', 0, 0.7], [64, 'lowconga', 0, 0.7],
  [67, 'highagogo', 0, 0.7], [68, 'lowagogo', 0, 1], [69, 'cabasa', 0, 0.4], [70, 'shaker', 0, 0.3],
  [75, 'claves', 0, 0.5], [76, 'woodblock', 0, 0.5], [77, 'woodblock', -500, 0.6], [80, 'mutetriangle', 0, 0.4], [81, 'triangle', 0, 2.6], [82, 'shaker2', 0, 0.3], [83, 'sleigh', 0, 1],
]

/** Cymbals and the triangle sound to their end, however short the note. */
const RINGS = [49, 51, 52, 53, 57, 59, 81]
/** The hats are one pair of cymbals, so each stroke silences the last. */
const HATS = [42, 44, 46]

const sha = (data) => createHash('sha256').update(data).digest('hex')
const ffmpeg = (args, input) =>
  new Promise((ok, fail) => {
    const child = execFile('ffmpeg', ['-v', 'error', ...args], { encoding: 'buffer', maxBuffer: 1 << 28 }, (error, out) => (error ? fail(error) : ok(out)))
    if (input) child.stdin.end(input)
    else child.stdin.end()
  })
const floats = (buffer) => new Float32Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength))

/** ITU-R BS.1770 weighting at 48 kHz, then the loudest 400 ms. */
async function loudness(pcm) {
  const x = floats(await ffmpeg(['-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', 'pipe:0', '-ar', '48000', '-f', 'f32le', '-'], Buffer.from(pcm.buffer)))
  const stages = [
    [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
    [1, -2, 1, -1.99004745483398, 0.99007225036621],
  ]
  for (const [b0, b1, b2, a1, a2] of stages)
    for (let c = 0; c < 2; c++) {
      let [x1, x2, y1, y2] = [0, 0, 0, 0]
      for (let i = c; i < x.length; i += 2) {
        const y = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        ;[x2, x1, y2, y1] = [x1, x[i], y1, y]
        x[i] = y
      }
    }
  const size = 19200 * 2
  let [sum, most] = [0, 0]
  for (let i = 0; i < x.length; i++) {
    sum += x[i] ** 2 - (i >= size ? x[i - size] ** 2 : 0)
    most = Math.max(most, sum)
  }
  return -0.691 + 10 * Math.log10(most / 19200)
}

async function source(path, cache) {
  const kept = join(cache, path.replaceAll('/', '__'))
  if (existsSync(kept)) return readFile(kept)
  const response = await fetch(`https://raw.githubusercontent.com/${REPO}/${COMMIT}/${path.split('/').map(encodeURIComponent).join('/')}`)
  if (!response.ok) throw Error(`${response.status} for ${path}`)
  const data = Buffer.from(await response.arrayBuffer())
  await writeFile(kept, data)
  return data
}

async function cut(data, { level, most }) {
  const pcm = floats(await ffmpeg(['-i', 'pipe:0', '-af', 'highpass=f=24', '-ac', '2', '-ar', String(RATE), '-f', 'f32le', '-'], data))
  let peak = 0
  for (const v of pcm) peak = Math.max(peak, Math.abs(v))
  // Start a millisecond ahead of the stroke. A pad must speak at once.
  const start = Math.max(0, Math.floor(pcm.findIndex((v) => Math.abs(v) > peak * 0.02) / 2) - Math.round(RATE * 0.001))
  let end = pcm.length / 2
  while (end > start && Math.abs(pcm[end * 2 - 1]) < peak * 0.001 && Math.abs(pcm[end * 2 - 2]) < peak * 0.001) end--
  end = Math.min(end, start + Math.round(most * RATE))
  const out = pcm.slice(start * 2, end * 2)
  const frames = out.length / 2
  const tail = Math.min(frames / 2, RATE * Math.min(0.6, most * 0.35))
  for (let i = 0; i < frames; i++) {
    const gain = Math.min(1, i / 32) * Math.min(1, ((frames - i) / tail) ** 1.5)
    out[i * 2] *= gain
    out[i * 2 + 1] *= gain
  }
  const wanted = 10 ** ((level - HEADROOM - (await loudness(out))) / 20)
  const gain = Math.min(wanted, 10 ** (-1 / 20) / peak)
  for (let i = 0; i < out.length; i++) out[i] *= gain
  // At 44.1 kHz LAME fills a final partial frame to at least 47 samples
  // (1152 minus 1105 priming samples). Count that silence in the take too.
  const last = frames % 1152
  const padded = last && last < 47 ? new Float32Array(out.length + (47 - last) * 2) : out
  if (padded !== out) padded.set(out)
  return { pcm: padded, held: 20 * Math.log10(wanted / gain) }
}

// LAME needs a seekable output so it can go back and write the Info header
// with its exact delay and padding. MP3 on stdout leaves a late attack.
async function encode(pcm) {
  const folder = await mkdtemp(join(tmpdir(), 'composer-kit-'))
  try {
    const path = join(folder, 'take.mp3')
    await ffmpeg(['-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', 'pipe:0', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '160k', path], Buffer.from(pcm.buffer))
    const data = await readFile(path)
    const range = gaplessRange(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength))
    if (range?.rate !== RATE || range.frames !== pcm.length / 2) throw Error('Drum MP3 lost its gapless timing')
    return data
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

export async function addDrumKit(bankDir, cache = join(tmpdir(), 'vcsl-' + COMMIT.slice(0, 8))) {
  await mkdir(cache, { recursive: true })
  const read = async (name) => JSON.parse(await readFile(join(bankDir, name), 'utf8'))
  const instruments = await read('instruments.json')
  const ledger = (await read('ledger.json')).filter((x) => x.collection !== 'kit')
  const layers = {}
  const jobs = Object.entries(RECORDINGS).flatMap(([name, spec]) => {
    layers[name] = []
    return spec.layers.flatMap(([min, paths]) => paths.map((path, take) => ({ name, spec, min, path, take })))
  })
  const queue = [...jobs]
  let held = 0
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const data = await source(job.path, cache)
        const made = await cut(data, job.spec)
        if (made.held > 0.1) console.log(`  ${job.name} ${job.min} held ${made.held.toFixed(1)} dB under its level by its peak`, ++held)
        const mp3 = await encode(made.pcm)
        const file = `kit-${job.name}-${Math.round(job.min * 100)}-${sha(mp3).slice(0, 6)}.mp3`
        await writeFile(join(bankDir, file), mp3)
        layers[job.name].push({ file, min: job.min, take: job.take })
        ledger.push({
          ...{ collection: 'kit', file, author: 'Versilian Studios, VCSL', licence: 'CC0-1.0', licenceUrl: `https://github.com/${REPO}/blob/${COMMIT}/LICENSE` },
          source: `https://raw.githubusercontent.com/${REPO}/${COMMIT}/${job.path.split('/').map(encodeURIComponent).join('/')}`,
          changes: '24 Hz high-pass, trim, level, edge fades, gapless LAME MP3',
          previousFile: oldNames[sha(data)],
          ...{ rate: RATE, channels: 2, bytes: mp3.length, sha256: sha(mp3), sourceSha256: sha(data), seconds: Math.round((made.pcm.length / 2 / RATE) * 1000) / 1000 },
        })
      }
    }),
  )
  for (const list of Object.values(layers)) list.sort((a, b) => a.min - b.min || a.take - b.take)
  ledger.sort((a, b) => (a.collection === 'kit') - (b.collection === 'kit') || (a.collection === 'kit' ? a.file.localeCompare(b.file) : 0))
  instruments.drumKit = {
    ...{ attack: 0.001, release: 0.6, oneShot: true },
    zones: NOTES.flatMap(([root, name, cents, release]) =>
      layers[name].map(({ file, min }) => ({
        ...{ file, root, min, release },
        ...(cents ? { cents } : {}),
        ...(RINGS.includes(root) ? { ring: true } : {}),
        ...(HATS.includes(root) ? { chokeGroup: 1 } : {}),
      })),
    ),
  }
  await writeFile(join(bankDir, 'instruments.json'), JSON.stringify(instruments))
  await writeFile(join(bankDir, 'ledger.json'), JSON.stringify(ledger, null, 1) + '\n')
  const current = new Set(ledger.map((row) => row.file))
  for (const file of await readdir(bankDir)) if (file.startsWith('kit-') && !current.has(file)) await rm(join(bankDir, file))
  console.log('drum kit', NOTES.length, 'notes', jobs.length, 'files')
}

if (process.argv[1] === import.meta.filename) {
  const cache = process.argv.find((a) => a.startsWith('--cache='))?.slice(8)
  const review = await mkdtemp(join(tmpdir(), 'kit-review-'))
  await writeFile(join(review, 'instruments.json'), '{}')
  await writeFile(join(review, 'ledger.json'), '[]')
  await addDrumKit(review, ...(cache ? [resolve(cache)] : []))
  console.log('Review the kit in', review)
}
