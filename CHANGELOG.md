# Changelog

## Unreleased

- A hardware look, which is now the default: brushed metal, knobs, fader caps, lit keys, LED meters and seven-segment displays. It covers every panel and dialog, in black and in silver. The flat look is still there under **View**.
- <kbd>Space</kbd> pauses, and goes on from the same place. Stop has a button of its own, and <kbd>Shift</kbd>+<kbd>Space</kbd>. It goes back to where playback began, and a second time to the start.
- The playhead can be picked up by its handle in the ruler of the arrangement, the piano roll and the automation. It lands on the grid, or anywhere with <kbd>Shift</kbd>.
- A clip of a recorded layer has a **Play** button. A click on its waveform plays from there, and <kbd>Space</kbd> stops it. While the song goes through the clip, a line shows where it is.
- The value of a dial or a fader can be typed: double-click it, or press <kbd>Enter</kbd> on the dial. It reads what the dial shows, such as `-3 dB`, `250 ms`, `1.2 kHz`, `L 20` or `held`.
- The time signature in the transport is a seven-segment display, like the tempo.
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
