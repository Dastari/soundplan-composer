# Soundplan Composer

A studio in the browser for writing [Soundplan](https://github.com/Dastari/soundplan) music. It ships with every Soundplan sample, a drum kit and songs to open and take apart.

**[Open the studio](https://dastari.github.io/soundplan-composer/)**

![The compose workspace](docs/compose.png)

## Run it

You need Node 22.12 or later, tar and pnpm. The first test, dev or build command downloads and verifies the Soundplan 0.21.0 bank archive. Subsequent runs verify the local files. For offline work, set `SOUNDPLAN_BANK_ARCHIVE` to the path of `soundplan-bank-0.21.0.tgz`. The generated `public/bank` is shared by all songs. To rebuild after a library update, move the previous generated directory aside and run `pnpm bank`.

[Open Finale 29](https://dastari.github.io/soundplan-composer/?demo=finale-29) to load the editable 14-channel tracker demo. The older mix remains a separate example. Choose **Amp / FX** on a sampled strip to audition or bypass drive stages. A change of sampled instrument from the library or the instrument panel replaces the part’s per-note instrument choices too. A switch to a synth clears sample-only articulation and curve data on that channel. Undo restores the previous settings.

```sh
pnpm install
pnpm dev
```

For a server:

```sh
pnpm build
PORT=3000 HOST=0.0.0.0 pnpm start
```

For a site of plain files, such as GitHub Pages, give the path it will live at. The site lands in `dist/client`:

```sh
COMPOSER_BASE=/soundplan-composer/ pnpm build
```

`.github/workflows/pages.yml` does this for every push to `main` that passes its checks.

The server only sends files. Projects and imported audio stay in the browser's own storage. MIDI keyboards need HTTPS or localhost, because browsers only allow Web MIDI there.

## What it does

| Workspace | For |
| --- | --- |
| Compose | The arrangement, with the tracker, piano roll, sheet music, keyboard, drum kit and automation under it |
| Record | Playing a piano or a drum kit into the song, with a metronome, count-in, overdub and quantise |
| Score | Sheet music and guitar tab of one part or the whole song |
| Mix | Channel strips, inserts on channels and on the master, sends, buses, spectrum and phase |
| Sound design | Sample zones, loops and envelopes, and the synth |
| Perform | Intensity, sections, transitions, stingers and calls from the game |

**Keyboard and drums.** Each piano key shows its note and the computer key that plays it. <kbd>Z</kbd> to <kbd>/</kbd> play the lower octaves, <kbd>Q</kbd> to <kbd>P</kbd> the upper ones, and <kbd>`</kbd> is the sustain pedal. The same keys play the pads when the channel is a drum kit. MIDI keyboards work as well: notes, sustain, the modulation wheel for intensity, and the level and pan controllers.

**Sheet music and tab.** Staves, clefs and key signatures are chosen from the sound and its notes, and can be changed. Guitar and bass parts get tab in 18 tunings, with a capo. Notes can be picked, moved and deleted on the page. It prints, and it saves MusicXML and text tab.

**In and out.** It opens Soundplan scores and bundles, MIDI files and audio. It writes WAV, MP3, Ogg, stems, MIDI, MusicXML, and a bundle with the score, its instruments and only the samples it needs. **File → Use in a game** shows the code that plays it.

**Two looks.** The studio is drawn as a desk: brushed metal, turned knobs, fader caps, LED ladders and lit displays. **View → Flat** draws it plainly instead. Both follow the light and dark modes and every palette under **View → Appearance**.

![The mixer](docs/mix.png)

<kbd>Ctrl</kbd>+<kbd>K</kbd> finds any command. **Help → Keyboard shortcuts** lists the keys.

![Guitar tab](docs/score.png)

## Write a guitar part

Choose **Channel → Add guitar, bass or kick** at the tracker cursor. Enter frets from the lowest string up, separated by spaces. In Drop D, `2 2 2` gives E2, B2 and E3. Use `x` to skip a string. Reverse the pick for an upstroke and choose how many tracker steps separate the strings. A rake of zero plays them together. All strings stop together.

The studio generates a dry sample for each pitch. The channel holds the amp, cabinet and other inserts. Choose **Use current channel** to put new string sounds on an existing sampled part without changing its other notes or its rig. The new stroke must fit its pattern. Tab is fingered automatically from the pitches and tuning. Save a **Bundle** to take the samples and notation with the score.

**File → Re-amp with NAM** works separately from the channel inserts. Pick a compatible Linear, LSTM or WaveNet model up to 1 MiB and a mono or stereo WAV or MP3. The browser decodes the take at the model rate and processes it locally. No model is bundled. Lower the output gain if the result clips. Download the result as WAV or MP3 and import it if you want it in a project. MP3 output supports 32, 44.1 and 48 kHz.

## Work on it

```sh
pnpm typecheck
pnpm test                                    # model and audio, in Node
pnpm build && pnpm browser                   # the studio, in Chromium
STUDIO_URL=http://localhost:3000/ pnpm browser   # against a server that is already running
```

| Folder | Holds |
| --- | --- |
| `src/model` | Songs, edits, notation, import and export. No browser interface |
| `src/audio` | The engine around Soundplan's player and note deck |
| `src/studio` | State, commands, menus and workspaces |
| `src/panels`, `src/dialogs`, `src/ui` | The interface, on [glass-ux](https://github.com/Dastari/glass-ux) in flat mode |
| `public/bank`, `public/demos` | Samples and songs |

`pnpm import-content` rebuilds the samples and demos from checkouts of the source projects. See the head of `scripts/import-content.mjs`.

## Rights

The code is [MIT](LICENSE). [docs/rights.md](docs/rights.md) covers the samples, recordings, fonts and encoders.
