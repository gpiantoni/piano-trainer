import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OFFSET_MIN_NOTES, align, keyPresses, pedalChanges, runOffset } from '../src/engine/align.ts';
import { estimateLatency } from '../src/engine/calibration.ts';
import type { ExpectedEvent, NoteEvent, PedalMark, Staff } from '../src/types.ts';

// A quarter-note melody at 120 BPM (beat = 500 ms), ids n0, n1, …
const BEAT = 500;
function score(pitches: number[], staff: Staff = 1, idPrefix = 'n', dur = BEAT): ExpectedEvent[] {
  return pitches.map((pitch, i) => ({
    id: `${idPrefix}${i}`, tiedIds: [], pitch, staff,
    onMs: i * BEAT, offMs: i * BEAT + dur, beatMs: BEAT, measure: Math.floor(i / 4),
  }));
}

// Play each note: onset shifted by `late` ms, held for `hold` of its length.
function perform(events: ExpectedEvent[], { speed = 1, late = 0, hold = 0.9, velocity = 60 } = {}): NoteEvent[] {
  return events.flatMap((e) => {
    const on = e.onMs / speed + late;
    return [
      { type: 'on' as const, pitch: e.pitch, velocity, t: on },
      { type: 'off' as const, pitch: e.pitch, velocity: 0, t: on + ((e.offMs - e.onMs) / speed) * hold },
    ];
  });
}

const byId = (notes: ReturnType<typeof align>['notes'], id: string) => notes.find((n) => n.expected.id === id)!;

test('an accurate performance: all played, near-zero timing, measured duration and velocity', () => {
  const s = score([60, 62, 64, 65]);
  const { notes, extras } = align(s, perform(s, { hold: 0.5, velocity: 127 }), 1);
  assert.equal(extras.length, 0);
  for (const n of notes) {
    assert.equal(n.status, 'played');
    assert.equal(n.deltaMs, 0);
    assert.equal(Math.round(n.durationPct!), 50);
    assert.equal(n.velocityPct, 100);
  }
});

test('late playing reads as positive % of a beat', () => {
  const s = score([60, 62, 64, 65]);
  const { notes } = align(s, perform(s, { late: 100 }), 1);
  assert.equal(notes[0].deltaMs, 100);
  assert.equal(notes[0].deltaPct, 20);
});

test('early playing reads as negative % of a beat, whatever the note value', () => {
  const s = score([60, 62], 1, 'n', BEAT / 2);   // eighth notes on each beat
  const { notes } = align(s, perform(s, { late: -50 }), 1);
  assert.equal(notes[0].deltaPct, -10);
});

test('practice speed: deltas are in real ms and % of the slowed beat', () => {
  const s = score([60, 62, 64]);
  const { notes } = align(s, perform(s, { speed: 0.5, late: 100 }), 0.5);
  assert.equal(notes[1].deltaMs, 100);
  assert.equal(notes[1].deltaPct, 10);   // beat is 1000 ms at half speed
  assert.equal(Math.round(notes[1].durationPct!), 90);
});

test('a skipped note is missed and does not steal the next key', () => {
  const s = score([60, 60, 60, 60]);
  const rec = perform(s).filter((e) => !(e.type !== 'pedal' && e.t >= 500 && e.t < 1000));
  const { notes, extras } = align(s, rec, 1);
  assert.deepEqual(notes.map((n) => n.status), ['played', 'missed', 'played', 'played']);
  assert.equal(extras.length, 0);
});

test('repeated notes all rushed by 40 % of a beat stay matched in order', () => {
  const s = score([67, 67, 67, 67, 67]);
  const { notes, extras } = align(s, perform(s, { late: -200 }), 1);
  assert.equal(extras.length, 0);
  assert.deepEqual(notes.map((n) => Math.round(n.deltaPct!)), [-40, -40, -40, -40, -40]);
});

test('very late (beyond the window) is a miss plus an extra; a wider window matches it', () => {
  const s = score([60, 72]);
  const rec = perform(s).map((e) => (e.type !== 'pedal' && e.pitch === 72 ? { ...e, t: e.t + 700 } : e));
  const tight = align(s, rec, 1);
  assert.equal(byId(tight.notes, 'n1').status, 'missed');
  assert.equal(tight.extras.length, 1);
  const loose = align(s, rec, 1, { maxOffsetBeats: 2 });
  assert.equal(Math.round(byId(loose.notes, 'n1').deltaPct!), 140);
  assert.equal(loose.extras.length, 0);
});

test('biasMs re-centers the match window before it filters: a run\'s own typical lag no longer pushes notes outside it', () => {
  const s = score(Array(100).fill(60));
  const lates = [...Array(80).fill(30), ...Array(20).fill(60)];   // ms
  const rec = s.flatMap((e, i) => [
    { type: 'on' as const, pitch: e.pitch, velocity: 60, t: e.onMs + lates[i] },
    { type: 'off' as const, pitch: e.pitch, velocity: 0, t: e.onMs + lates[i] + (e.offMs - e.onMs) * 0.9 },
  ]);
  // ±10 % of a 500 ms beat is a ±50 ms window: the +60 ms group falls outside it.
  const raw = align(s, rec, 1, { maxOffsetBeats: 0.1 });
  assert.equal(raw.notes.filter((n) => n.status === 'played').length, 80);
  // Recentred on the run's own +30 ms mean, the window becomes -20..+80 ms:
  // the +60 ms group is inside it, the +30 ms group still is too.
  const recentred = align(s, rec, 1, { maxOffsetBeats: 0.1, biasMs: 30 });
  assert.equal(recentred.notes.filter((n) => n.status === 'played').length, 100);
  // Reported deltas stay raw, unshifted by the bias.
  assert.equal(byId(recentred.notes, 'n99').deltaMs, 60);
});

test('runOffset: the median over a wide pass, so the offset belongs to the run, not to the chosen window', () => {
  const s = score(Array(100).fill(60));
  // Most notes 80 ms late, a few far off: the median ignores the far ones.
  const lates = [...Array(90).fill(80), ...Array(10).fill(-200)];
  const rec = s.flatMap((e, i) => [
    { type: 'on' as const, pitch: e.pitch, velocity: 60, t: e.onMs + lates[i] },
    { type: 'off' as const, pitch: e.pitch, velocity: 0, t: e.onMs + lates[i] + 400 },
  ]);
  // ±50 % of a 500 ms beat: everything pairs, median +80 ms.
  assert.deepEqual(runOffset(align(s, rec, 1, { maxOffsetBeats: 0.5 })), { ms: 80, notes: 100 });
  // Measured after a ±10 % window instead, +80 ms is already cut away: nothing
  // left to measure. Hence the wide pass first.
  assert.equal(runOffset(align(s, rec, 1, { maxOffsetBeats: 0.1 })).ms, undefined);
  // Centred on +80 ms, the ±10 % window keeps the 90 close ones.
  const centred = align(s, rec, 1, { maxOffsetBeats: 0.1, biasMs: 80 });
  assert.equal(centred.notes.filter((n) => n.status === 'played').length, 90);
});

test(`runOffset needs ${OFFSET_MIN_NOTES} timed notes`, () => {
  const s = score(Array(OFFSET_MIN_NOTES - 1).fill(60));
  assert.deepEqual(runOffset(align(s, perform(s, { late: 30 }), 1)), { ms: undefined, notes: OFFSET_MIN_NOTES - 1 });
});

test('a re-centered window also finds the wrong key for a missed note around the shifted time', () => {
  const s = score([60, 64, 67]);
  // Every key 90 ms late; the middle one a semitone off.
  const rec = perform(s, { late: 90 }).map((e) => (e.type !== 'pedal' && e.pitch === 64 ? { ...e, pitch: 63 } : e));
  const raw = align(s, rec, 1, { maxOffsetBeats: 0.1 });
  assert.equal(byId(raw.notes, 'n1').wrongPitch, undefined);
  const centred = align(s, rec, 1, { maxOffsetBeats: 0.1, biasMs: 90 });
  assert.equal(byId(centred.notes, 'n1').wrongPitch, 63);
  assert.equal(byId(centred.notes, 'n0').status, 'played');
});

test('a wrong key a semitone away: missed with wrongPitch, the key listed as extra for it', () => {
  const s = score([60, 64, 67]);
  const rec = perform(s).map((e) => (e.type !== 'pedal' && e.pitch === 64 ? { ...e, pitch: 63 } : e));
  const { notes, extras } = align(s, rec, 1);
  const n1 = byId(notes, 'n1');
  assert.equal(n1.status, 'missed');
  assert.equal(n1.wrongPitch, 63);
  assert.deepEqual(extras.map((x) => [x.pitch, x.wrongFor]), [[63, 'n1']]);
});

test('one hand selected: the other hand is aligned but not reported, and not playing it is fine', () => {
  const rh = score([72, 74, 76], 1, 'r');
  const lh = score([48, 50, 52], 2, 'l');
  const both = [...rh, ...lh].sort((a, b) => a.onMs - b.onMs);
  const onlyRight = align(both, perform(rh), 1, { hands: 'right' });
  assert.equal(onlyRight.notes.length, 3);
  assert.ok(onlyRight.notes.every((n) => n.status === 'played'));
  const bothPlayed = align(both, perform(both), 1, { hands: 'right' });
  assert.equal(bothPlayed.extras.length, 0);
});

test('stopped early: notes after the stop are not reported as missed', () => {
  const s = score([60, 62, 64, 65, 67, 69]);
  const rec = perform(s.slice(0, 3));
  const { notes } = align(s, rec, 1, { untilMs: 1200 });
  assert.deepEqual(notes.map((n) => n.status), ['played', 'played', 'played']);
});

test('staccato vs legato durations', () => {
  const s = score([60, 62, 64, 65]);
  const stacc = align(s, perform(s, { hold: 0.3 }), 1).notes.map((n) => Math.round(n.durationPct!));
  const leg = align(s, perform(s, { hold: 1.05 }), 1).notes.map((n) => Math.round(n.durationPct!));
  assert.deepEqual(stacc, [30, 30, 30, 30]);
  assert.deepEqual(leg, [105, 105, 105, 105]);
});

test('pedal: flagged while held, release still measured; re-press closes a held key', () => {
  const rec: NoteEvent[] = [
    { type: 'on', pitch: 60, velocity: 50, t: 0 },
    { type: 'pedal', down: true, t: 100 },
    { type: 'off', pitch: 60, velocity: 0, t: 200 },
    { type: 'pedal', down: false, t: 900 },
    { type: 'on', pitch: 62, velocity: 50, t: 1000 },
    { type: 'on', pitch: 62, velocity: 50, t: 1300 },   // no off in between
  ];
  const p = keyPresses(rec);
  assert.deepEqual(p.map((x) => [x.pitch, x.on, x.off, x.pedal]), [
    [60, 0, 200, true], [62, 1000, 1300, false], [62, 1300, undefined, false],
  ]);
});

test('pedal changes: a stream of values counts once, and the pedal starts up', () => {
  const rec: NoteEvent[] = [
    { type: 'pedal', down: false, t: 0 },
    { type: 'pedal', down: true, t: 100 },
    { type: 'pedal', down: true, t: 110 },
    { type: 'pedal', down: false, t: 400 },
    { type: 'pedal', down: false, t: 410 },
  ];
  assert.deepEqual(pedalChanges(rec), [{ down: true, t: 100 }, { down: false, t: 400 }]);
});

test('pedal signs: each Ped. timed like a note onset, held until the next lift as % of its span', () => {
  // Ped. on every bar's downbeat (4 beats), * at its barline.
  const marks: PedalMark[] = [0, 1, 2].flatMap((bar) => [
    { id: `d${bar}`, down: true, t: bar * 4 * BEAT, beatMs: BEAT },
    { id: `u${bar}`, down: false, t: (bar + 1) * 4 * BEAT, beatMs: BEAT },
  ]).sort((a, b) => a.t - b.t || Number(a.down) - Number(b.down));
  const s = score(Array.from({ length: 12 }, () => 60));
  const rec: NoteEvent[] = [
    ...perform(s),
    { type: 'pedal', down: true, t: 50 },       // bar 0: down 50 ms late, lifted mid-bar,
    { type: 'pedal', down: false, t: 1050 },
    { type: 'pedal', down: true, t: 1070 },     // and down again: not in the score
    { type: 'pedal', down: false, t: 1990 },
    // bar 1: never pressed
    { type: 'pedal', down: true, t: 4100 },     // bar 2: +100 ms, lifted a beat early
    { type: 'pedal', down: false, t: 5500 },
  ];
  const a = align(s, rec, 1, { maxOffsetBeats: 0.3 }, marks);
  const got = Object.fromEntries(a.pedals.map((p) => [p.mark.id, [p.end?.id, p.deltaMs, p.heldMs, p.durationPct]]));
  assert.deepEqual(got, {
    d0: ['u0', 50, 1000, 50], d1: ['u1', undefined, undefined, undefined], d2: ['u2', 100, 1400, 70],
  });
  assert.deepEqual(a.pedalExtras, [{ atMs: 1070, heldMs: 920 }]);
  assert.equal(a.pedalReceived, true);
  // Every press, matched or not, for the line of where the pedal was down.
  assert.deepEqual(a.pedalDown.map((d) => d.on), [...rec].filter((e) => e.type === 'pedal' && e.down).map((e) => e.t));

  // Lifted far from the * (here 2 beats early): still a measured duration, not an extra.
  const early = align(s, [...perform(s), { type: 'pedal', down: true, t: 0 }, { type: 'pedal', down: false, t: 1000 }], 1, { maxOffsetBeats: 0.3 }, marks);
  assert.deepEqual([early.pedals[0].durationPct, early.pedalExtras], [50, []]);

  // Bar 1 alone: its Ped. only, not bar 2's on the closing barline.
  const sec = align(s, rec, 1, { maxOffsetBeats: 0.3, window: { startMs: 2000, endMs: 4000 } }, marks);
  assert.deepEqual(sec.pedals.map((p) => p.mark.id), ['d1']);
  assert.equal(align(s, perform(s), 1, {}, marks).pedalReceived, false);
});

test('latency: median offset of taps to clicks, ignoring a stray tap', () => {
  const clicks = [0, 667, 1333, 2000, 2667, 3333, 4000, 4667];
  const taps = [30, 700, 1360, 2031, 2690, 3370, 4025, 4700, 2300];
  const est = estimateLatency(clicks, taps)!;
  assert.ok(est.latencyMs >= 28 && est.latencyMs <= 34, String(est.latencyMs));
  assert.equal(est.taps, 8);
  assert.equal(estimateLatency(clicks, [30]), undefined);
});
