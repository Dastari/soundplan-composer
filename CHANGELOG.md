# Changelog

## 0.4.2

- On iOS Safari, Composer requests music playback directly from Play or a key press. A short first tap can sound even while the limiter loads.
- Composer tries to resume active audio when you return to the studio. If the browser blocks playback, tap Play or a key to retry.

## 0.4.1

- On short arrangement panels, scroll up from the tracks to reach song automation. The bar ruler stays visible and track controls follow the timeline even when the headers would fill the panel.

## 0.4.0

- Updated Soundplan to 0.21.0.
- The Sounds library and demo songs use the shared Soundplan bank. Finale 29 keeps its original takes and has a direct link at `?demo=finale-29`.
- Use **Amp / FX** to hear a sample through high gain, cabinet or saturation. Bypass the drive stages or give a kit pad or sample its own channel.
- Selecting a different sample instrument replaces the note overrides on that part. Other channels keep their shared patterns.
- Schedule dense scores farther ahead and align transport starts with the audio render block.

## 0.3.3

- Keep track controls and arrangement rows aligned when scrolling either side with desktop scrollbars. Dropping the playhead near an edge keeps the selected beat visible.

## 0.3.2

- Drag across the on-screen piano to hear notes as you cross each key. While a sample loads, the monitor uses a nearby take of the same instrument or the channel synth. Recorded notes and exports keep the selected sound.

## 0.3.1

- **Themes → Finale** opens the editable Foundry 29 performance, with 14 channels and no recording layer. **Finale, original mix** keeps the earlier version available.
- Demos retain their channel labels, drum pad names, tuning and score settings. Exporting a bundle includes unused demo takes when requested.

## 0.3.0

- Updated the engine to Soundplan 0.20.0.
- **Channel → Add guitar, bass or kick** writes a stroke or a note at the cursor. Set the tuning, frets, pick direction, rake and palm mute. Choose a direct guitar or an editable amp and cabinet. The studio makes one dry sample per pitch and keeps the notes in the tracker.
- Hold a lead into a harmonic, adjust the fret rattle, play a picked bass or tune a kick drum. New channels include a guitar, bass or percussion staff.
- **File → Re-amp with NAM** processes a local WAV or MP3 through a compatible .nam model. Preview the result and download a 24-bit WAV or 256 kbit/s MP3. Each side of a stereo recording gets its own amp. The project stays unchanged.
- All 145 stock drum takes now start without the old MP3 padding. Older projects missing the previous files use the matching take. Projects with their own audio keep it.
- MIDI import and export carry pitch bends and their range on isolated notes. Shared channels, overlapping notes and drums are protected. Export also writes instrument programs, channel names and initial pan. MIDI files keep trailing rests through the last bar on export and import.
- The score and guitar tab keep fast repeated attacks. MusicXML carries precise tempo changes, matches ties across bar lines and identifies individual kit pads.
- Project bundles include available unused takes of custom instruments by default. Turn off **Include unused custom takes** for a smaller playback bundle.

## 0.2.0

- A hardware look, which is now the default: brushed metal, knobs, fader caps, lit keys, LED meters and seven-segment displays. It covers every panel and dialog, in black and in silver. The flat look is still there under **View**.
- <kbd>Space</kbd> pauses, and goes on from the same place. Stop has a button of its own, and <kbd>Shift</kbd>+<kbd>Space</kbd>. It goes back to where playback began, and a second time to the start.
- The playhead can be picked up by its handle in the ruler of the arrangement, the piano roll and the automation. It lands on the grid, or anywhere with <kbd>Shift</kbd>.
- A clip of a recorded layer has a **Play** button. A click on its waveform plays from there, and <kbd>Space</kbd> stops it. While the song goes through the clip, a line shows where it is.
- The value of a dial or a fader can be typed: double-click it, or press <kbd>Enter</kbd> on the dial. It reads what the dial shows, such as `-3 dB`, `250 ms`, `1.2 kHz`, `L 20` or `held`.
- The time signature in the transport is a seven-segment display, like the tempo.
- Runs on Soundplan 0.19.0.
- Lines in the automation and in the curves of a note can bend, or hold until the next point. Drag the diamond on a line to bend it, or choose the line after a point in the toolbar.
- The master has a rack of inserts of its own, and they can be automated. Its hall and echo are dials.
- New inserts: a high-gain amplifier, an echo in time with the song, shelves for the equaliser, and high-pass and band-pass filters.
- A note can have its own pan, palm mute and release: lanes in the piano roll, and the codes `P`, `M` and `F` in the tracker.
- A channel can play up to 100 ms ahead of the beat or behind it.
- Cymbals ring to their end, and the hi-hats cut each other off. A pad has a level, a pan, a choke group and a **Ring** switch, and so does a zone of an instrument.
- Notes played by hand go through the channel, with its inserts, sends and automation. The pitch wheel of a MIDI keyboard bends them, and the bend is recorded.
- The key can change in the middle of a song, under **File → Song settings**. The sheet music shows the change and warns of it at the end of a line. MIDI and MusicXML carry it.
- Recorded layers follow the intensity that is written in the song, in exports too.
- An export goes on until the last ringing sound has ended, and stems are as long as the mix.
- **View → Reset** brings back the first layout, with an undo.
- The studio can be built as plain files for a site such as GitHub Pages.
- Fixed: the arrangement, tracker, piano roll and automation kept an old picture after they scrolled by themselves, so the arrangement could show notes at the playhead that the song was not playing.
- Fixed: a solo did nothing while **Recording** played, and left the recording on while **Both** played. It now silences every other channel and layer, and is heard whatever plays. The arrangement dims what does not sound.
- Fixed: **Both** did not play at all.
- Fixed: <kbd>Space</kbd> pressed the last button that was clicked instead of playing the song.
- Fixed: the drum step grid stayed on the bar it had played to after **Go to the start**.

## 0.1.0

The first version, on Soundplan 0.17.0.

- Tracker, arrangement, piano roll, sheet music with guitar tab, automation, mixer, recorded layers and adaptive play.
- Playable piano and drum kit with recording, count-in, overdub and a step grid.
- Sample and synth instrument editors.
- Import of scores, bundles, MIDI and audio. Export of WAV, MP3, Ogg, stems, MIDI, MusicXML, text tab and game bundles.
- The full Soundplan sample bank, a drum kit and 68 demo songs.
