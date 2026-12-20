# piano-trainer

A practice app for my own MuseScore pieces: real notation on screen, a cursor
moving in tempo, notes turning green when played correctly, per-note timing and
duration feedback, saved practice history. Runs as a PWA on an Android tablet
with the digital piano connected by USB.

## Development

Plug the piano into the **laptop** (Chrome on Linux supports Web MIDI, and
`localhost` is a secure context, so no Android friction during development).

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # alignment, calibration, library and section tests (Node, no browser)
```

- `http://localhost:5173/spike.html` — the MIDI debugger. Lists inputs, logs every
  message with timestamps, shows which keys are down. Keep it; it is the first
  thing to check whenever input misbehaves.

- `http://localhost:5173/` — the score view. The picker has two groups:

  **On this device** — scores added with **Library**: **Add files…** (any
  `.musicxml`, `.xml` or `.mxl`) or **Link folder…** (Chrome, including Android),
  then **Rescan** after exporting again from MuseScore. Only new or changed files
  are read, and a file that no longer renders is reported and not saved. The
  files are copied into IndexedDB, so they play offline and without folder
  permission. A score removed from the folder is marked "not in folder" and never
  deleted automatically. To remove a score its linked folder still has, unlink the
  folder first. The library belongs to the origin, so `localhost` and the deployed
  site each have their own.

  **Books**: a subfolder of a linked folder is a book (`Alfred 1/`, `Alfred 2/`),
  with its own group in the picker, after the top-level scores. A file name that
  starts with the page (`12 Ode to Joy`, `p012`, `12a` for a second piece on the
  page) sets its place in the book and shows as `12 · Ode to Joy`. The book's
  name sits beside the picker, and **▸** opens the next piece in the book.

  **Built in** — every `*.musicxml` under `public/scores/`. The files are
  gitignored except `public-domain/`, and `scores/manifest.json` is generated from
  whatever is there, so the deployed build lists only the public-domain pieces.

  **Wait mode**: the score waits for the next chord (both hands); it turns
  green and advances once every note in it is held down at the same time, so a
  chord played one note at a time doesn't count. A wrong key flashes the notes
  not yet down red and does not advance.

  **Follow mode**: plays exactly like wait mode, but the run
  is timed afterwards against a clock at the set bpm (−/+). The clock starts on
  the first chord (grey, untimed) and is never nudged towards you, so dragging
  or rushing builds up through the bar: a bar's first chord with every key
  outside the criterion, early or late, is marked ◂ or ▸ and the clock restarts
  from it. A stop is just a late chord; a stop mid-bar leaves the rest of that
  bar late. The run ends when the last chord is let go (or **Stop**), then
  shows the same review as tempo mode, with the wrong keys in the summary. On
  time is the review's criterion (±10 or ±20 %), which also decides where the
  clock restarts; there is no re-center, and latency calibration is not needed. The
  bpm is the one set when the run started: −/+ afterwards is for the next run.
  With 🔔 on (♫ for eighths), the metronome starts on the first chord at that
  bpm and clicks on without waiting, as an aid only: the review is the same with
  it on or off. **Restart** to play again.

  **Tempo mode**: pick a tempo (−/+ in steps of 5 bpm; shown as bpm · % of the
  score's tempo · one beat in ms, remembered per score), **Start** (or Space), one bar of count-in clicks,
  then play along with the cursor; 🔔 switches the metronome off after the
  count-in. Nothing is marked while you play. At the end (or **Stop**) the score
  shows the run in colour layers, switched in the strip at the bottom:
  **Notes** (played / missed / × extra key), **Timing** (blue early, green on
  time, amber to red late, as % of a beat or of the note), **Duration** (% of the
  written length your finger held the key, amber short to deep purple long;
  below the system a grey line where your sustain pedal was down, a gap where
  it was up, re-centered like the notes; tap a written pedal for when it went
  down, how long it stayed down as % of the written span, and how early or late
  it came up) and **Velocity** (teal soft to navy loud, on 0–100 % or 25–75 %
  of the MIDI maximum, or fitted to the run, one strip row per hand).
  Missed notes, the other hand and notes after an early **Stop** are grey. Tap a
  note for its numbers; the run's tempo is the one in the tempo panel. These are
  measurements, not grades. **Save run** downloads the
  raw recording as JSON. **⏱** calibrates latency: tap along with 8 clicks once
  per device.

  **High scores** (🏆, beside the 🎹 that shows the piano is connected; its
  name is in the tooltip): every Tempo run of the whole piece (no **Bars**, or
  bars covering all of it), with both hands, that runs to the end without
  **Stop** is kept in this browser: song, bpm, date, notes in the score, notes
  within ±10 % and ±20 % of a beat, and mistakes (missed notes plus extra keys,
  at the ±20 % match window). The counts always re-center on the run's own
  offset, whatever the review strip is set to, so latency calibration doesn't
  change them. The top run at a bpm has the most within ±10 %, then ±20 %,
  then the fewest mistakes, then the earliest. Two more counts, not ranked:
  **Held ≥ 90 %** (notes played without pedal and not staccato, held at least
  90 % of their written length), **Pedal down ±20 %** (written Ped. with the
  pedal pressed within ±20 % of a beat, re-centered like the notes), **Pedal ≥ 85 %** (written pedal spans with
  the pedal down for at least 85 % of the span, Ped. to its lift) and **Melody
  on top** (notes played together, one of them in the right hand, where the
  highest was louder than all the others). Each run keeps its recording (about
  100 KB for five minutes), in the browser and in the download, so all of
  this can be counted again later. After such a run the line
  under the buttons reads, e.g., `80 bpm · 40 / 312 within ±10 % · top: 45 (18
  Dec)`. The 🏆 page (`highscores.html`, a new tab) shows the top run per song
  and bpm, or all runs; **Download** saves them all as JSON, and **Import…**
  merges such a file back in (from a backup, or another device; a run already
  there is not added twice). Follow runs
  are not counted: their clock restarts, so their numbers don't compare.

  **Bars** practises a section: tap the first bar, then the last (either order).
  The other bars go grey; wait mode starts at the first bar, and a tempo run
  counts in one bar before it and stops after the last. Remembered per score;
  **✕** goes back to the whole piece.

  **A pickup** (a first bar shorter than its meter) counts in one full bar plus
  the beats the pickup is missing, numbered from each downbeat: a 3/4 pickup of
  three eighths (& of 2, 3, & of 3) counts **1 2 3 | 1 2**. With ♫ on, the count
  row shows an "and" after the last 2: that "and" *is* the first note, so play
  it on that last click, not after it. It never lights up (the run is already
  playing) and may click twice, once from the count-in and once from the
  pickup's own eighths; known, and harmless (Idea 10, run of 2026-11-14).

  **The first chord** starts the next run from the piano whenever none is
  going: in Tempo it is **Start** (the count-in follows; the chord itself is not
  recorded), and in Follow (reviewing) and Wait (Done) it is **Restart**, and it
  counts as the first chord played. All of it has to be down at once, and no
  other key; with **Bars** or one hand it is that part's first chord, even a
  single note. When a tempo run ends by itself, the chord waits 5 s (or a bar
  at the run's tempo, if longer), so a last chord played late, the same as the
  first, doesn't start the next run over the review. A MIDI key can't start
  sound on its own, so after loading the page tap it once before a tempo run.

  **Both / Left / Right** picks the hand in any mode: the other staff greys
  out and is not asked for. **Full screen** hides the browser bars on the tablet
  and keeps the screen awake, as a tempo or Follow run does while it plays.

  No piano at hand? In the dev console, `__play(67)` presses G4 and `__play(57, 60, 64)` a chord,
  `__practice().expected` lists what wait mode is waiting for, and
  `__replay(recording, speed)` shows a saved run's `recording` in review
  (`__replay(recording, speed, Infinity, 'follow')` for a Follow run).

Web MIDI requires a **secure context**: `localhost` or HTTPS — `file://` will not
work.

**Use Chrome.** The tablet leaves no choice (Firefox for Android has no Web MIDI,
Safari has none anywhere), and matching browsers on the laptop means any
difference you see between the two machines is a real one rather than a browser
quirk. Firefox desktop does support Web MIDI since 108, but only on `localhost`
unless you install its per-site permission add-on, so it is usable for local
development and not for the deployed build.

## Exporting from MuseScore

```bash
scripts/export.sh "path/to/Song Name"   # .mscz extension optional
```

writes `Song Name.pdf`, `.mid` and `.musicxml` into `export/` next to the score
(the folder to link in **Library**), and prints the title, composer and tempo
(`scripts/mscz_info.py`). Needs `mscore` (MuseScore 4) and `python3`. With a
symlink in the score folder, `./export.sh "Song Name"` works there:

```bash
ln -s ~/Documents/piano-trainer/scripts/export.sh ~/Documents/MuseScore4/Scores/
```

For a book, save its scores in a subfolder named after the book, each file
starting with its page number, and export from the score folder:

```bash
./export.sh "Alfred 1/12 Ode to Joy"   # -> export/Alfred 1/12 Ode to Joy.*
```

A score in a folder without its own `export/` goes into the nearest `export/`
above it, under the same subfolders, so the linked folder already has the
book: **Rescan** is enough. The title in MuseScore stays plain "Ode to Joy";
the page is only in the file name.

The MusicXML has its **repeats unrolled** (`mscore --unroll-repeats`): voltas,
D.C., D.S. and codas are written out in playing order, so bar numbers run past
the printed ones. Verovio would play the repeats of a written-out score too, but
gives the second pass note ids it never draws, so the cursor and the review
colours have nothing to land on. The PDF and MIDI keep the repeats as written.

**Pedal** marks can be Ped. / * signs or MuseScore's pedal line: a straight
hook where the pedal goes down and comes up, an angled one where one pedal
meets the next, which MuseScore draws as a notch (a change). The app draws the
line itself, notches included; verovio would show only the first bracket.
`scripts/pedal_line.py "Song Name.mscz"` turns Ped. / * marks into such a line,
keeping the original as `Song Name.ped-signs.mscz`; export again afterwards.

A score that opens with rests before its first note should get a real
**pickup bar** before export, or the count-in runs over the rests. In MuseScore:
delete the leading rests, shorten the bar to what is left (Measure properties →
Actual duration, e.g. 3/8 in 3/4) and tick *Exclude from measure count*. The
MusicXML then has `<measure number="0" implicit="yes">`, which the app reads
as a pickup.

## Stack

- Vite + TypeScript, vanilla DOM
- [Verovio](https://www.verovio.org/) — MusicXML engraving **and** the millisecond
  timemap that links each rendered note to its expected time
- Web MIDI API for input, Web Audio for the metronome
- IndexedDB (`idb`) for the score library and session history

## Phases

| | Phase | Gate |
|---|---|---|
| 0 | Toolchain + skeleton ✅ | dev server runs |
| 1 | MIDI works in the browser ✅ | laptop logs NOTE ON from the piano |
| 2 | MIDI works on the tablet ✅ | same, over HTTPS, on the real device |
| 3 | Show the score ✅ | a piece renders legibly on the tablet |
| 4 | Cursor on wrapped lines + count-in + metronome ✅ | cursor on the right note at every downbeat |
| 5 | Wait mode, one-hand, full screen ✅ | full piece playable, green/red |
| 6 | Tempo run: play along and record (no live feedback) ✅ | onsets line up after latency calibration |
| 7 | Align recording to score (pure, tested) ✅ | late / missed / wrong key / staccato read correctly |
| 8 | Review in four colour layers: notes, timing, duration, velocity ✅ | measurements, not grades |
| 9 | Score library: add files / link a folder from the device ✅ | tablet imports a MuseScore export, rescan picks up changes |
| 10 | Play a section: some bars only ✅ | two taps pick the bars; count-in, run and review cover only them |
| 11 | Summary + saved sessions (high scores ✅) | trend across runs, backup export/import |
| 12 | PWA on the tablet | offline, home-screen icon, share a score to the app |
| 13 | Continuous loops, tempo ramp | — |

Full plan: `~/.claude/plans/i-have-a-midi-shimmering-candy.md`
