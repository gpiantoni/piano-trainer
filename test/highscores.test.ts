import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OFFSET_MIN_NOTES } from '../src/engine/align.ts';
import { better, heldCounts, pedalCounts, pedalDownCounts, isWholePiece, scoreRun, topRuns, verdict, voicingCounts, type HighScoreRun } from '../src/highscores/rank.ts';
import { staccatoIds } from '../src/score/timeline.ts';
import type { ExpectedEvent, NoteEvent, PedalMark, PlayedNote, PlayedPedal, Staff } from '../src/types.ts';

// Quarter notes at 120 bpm (beat = 500 ms), a scale up and down so pitches repeat sparsely.
const BEAT = 500;
const N = OFFSET_MIN_NOTES + 10;
const notes: ExpectedEvent[] = Array.from({ length: N }, (_, i) => ({
  id: `n${i}`, tiedIds: [], pitch: 48 + (i % 24), staff: i % 2 ? 2 : 1,
  onMs: i * BEAT, offMs: (i + 1) * BEAT, beatMs: BEAT, measure: Math.floor(i / 4),
}));
const WHOLE = { startMs: 0, endMs: N * BEAT };

// Each note at its time plus `late(i)` ms; `skip` leaves notes out.
function perform(late: (i: number) => number, skip = new Set<number>()): NoteEvent[] {
  return notes.flatMap((e, i): NoteEvent[] => skip.has(i) ? [] : [
    { type: 'on', pitch: e.pitch, velocity: 64, t: e.onMs + late(i) },
    { type: 'off', pitch: e.pitch, velocity: 0, t: e.onMs + late(i) + 400 },
  ]).sort((a, b) => a.t - b.t);
}

test('a steady lag counts as within once re-centered', () => {
  const k = scoreRun(notes, perform(() => 80), 1, Infinity, WHOLE);
  assert.equal(k.total, N);
  assert.equal(k.within10, N);
  assert.equal(k.within20, N);
  assert.equal(k.mistakes, 0);
  assert.equal(k.offsetMs, 80);
});

test('±10 % counts no more than ±20 %; mistakes are missed plus extra', () => {
  // Every third note 75 ms late (15 % of a beat): within ±20 % only.
  const rec = perform((i) => (i % 3 === 0 ? 75 : 0), new Set([5, 6]));
  rec.push({ type: 'on', pitch: 100, velocity: 64, t: 10_000 }, { type: 'off', pitch: 100, velocity: 0, t: 10_100 });
  const k = scoreRun(notes, rec, 1, Infinity, WHOLE);
  assert.equal(k.offsetMs, 0);
  assert.ok(k.within10 <= k.within20);
  assert.equal(k.within20, N - 2);
  assert.equal(k.within10, N - 2 - notes.filter((_, i) => i % 3 === 0 && i !== 6).length);
  assert.equal(k.mistakes, 3);
});

const run = (p: Partial<HighScoreRun>): HighScoreRun => ({
  id: 'x', scoreId: 's', title: 'T', composer: '', bpm: 80, scoreBpm: 100, playedAt: '2026-12-18T10:00:00Z',
  total: 100, within10: 40, within20: 60, mistakes: 5, offsetMs: 0, ...p,
});

test('ranking: ±10 %, then ±20 %, then fewer mistakes, then earlier', () => {
  assert.ok(better(run({ within10: 41, within20: 0 }), run({})) > 0);
  assert.ok(better(run({ within20: 61, mistakes: 20 }), run({})) > 0);
  assert.ok(better(run({ mistakes: 4 }), run({})) > 0);
  assert.ok(better(run({ playedAt: '2026-12-17T10:00:00Z' }), run({})) > 0);
  assert.equal(better(run({}), run({})), 0);
});

test('topRuns: one per score and bpm', () => {
  const runs = [
    run({ id: 'a', within10: 40 }), run({ id: 'b', within10: 45 }),
    run({ id: 'c', bpm: 90, within10: 10 }), run({ id: 'd', scoreId: 't', within10: 1 }),
  ];
  assert.deepEqual(topRuns(runs).map((r) => r.id).sort(), ['b', 'c', 'd']);
});

test('whole piece: no section, or every bar', () => {
  assert.ok(isWholePiece({}, 17));
  assert.ok(isWholePiece({ section: { from: 0, to: 16 } }, 17));
  assert.ok(!isWholePiece({ section: { from: 0, to: 15 } }, 17));
  assert.ok(!isWholePiece({ section: { from: 1, to: 16 } }, 17));
});

test('verdict: first run, new top, not the top', () => {
  const top = run({ id: 'a', within10: 45 });
  const other = run({ id: 'z', bpm: 90, within10: 99 });
  assert.equal(verdict([other], run({ id: 'n' })), '80 bpm · 40 / 100 within ±10 % · first full run at 80 bpm');
  assert.equal(verdict([top, other], run({ id: 'n', within10: 50 })), '80 bpm · 50 / 100 within ±10 % · top (was 45, 18 Dec)');
  assert.equal(verdict([top], run({ id: 'n' })), '80 bpm · 40 / 100 within ±10 % · top: 45 (18 Dec)');
  // A tie is not a new top: the earlier run stays.
  assert.equal(verdict([top], run({ id: 'n', within10: 45, playedAt: '2026-12-20T10:00:00Z' })),
    '80 bpm · 45 / 100 within ±10 % · top: 45 (18 Dec)');
});

test('staccato: on a note, or on a chord for all its notes', () => {
  const mei = `
    <note xml:id="a" dur="4"><artic xml:id="x1" artic="stacc" /></note>
    <note xml:id="b" dur="4" />
    <note xml:id="c" dur="4"><accid accid="s" /></note>
    <chord xml:id="ch" dur="4"><artic xml:id="x2" artic="stacciss" /><note xml:id="d" /><note xml:id="e" /></chord>
    <chord xml:id="ch2" dur="4"><note xml:id="f"><artic artic="acc" /></note><note xml:id="g" /></chord>`;
  assert.deepEqual([...staccatoIds(mei)].sort(), ['a', 'd', 'e']);
});

const played = (p: { pitch: number; staff?: Staff; onMs?: number; velocity?: number; durationPct?: number; pedal?: boolean; staccato?: boolean; missed?: boolean }): PlayedNote => ({
  expected: { id: `${p.pitch}@${p.onMs ?? 0}`, tiedIds: [], pitch: p.pitch, onMs: p.onMs ?? 0, offMs: 500, staff: p.staff ?? 1, beatMs: 500, measure: 0, staccato: p.staccato },
  status: p.missed ? 'missed' : 'played', velocity: p.velocity ?? 64, durationPct: p.durationPct, pedal: p.pedal ?? false,
});

test('held ≥ 90 %: only notes played without pedal and not staccato', () => {
  const k = heldCounts([
    played({ pitch: 60, durationPct: 95 }), played({ pitch: 62, durationPct: 90 }), played({ pitch: 64, durationPct: 70 }),
    played({ pitch: 65, durationPct: 40, pedal: true }), played({ pitch: 67, durationPct: 30, staccato: true }),
    played({ pitch: 69 }),                               // still held at the end: no duration
    played({ pitch: 71, missed: true }),
  ]);
  assert.deepEqual(k, { held90: 2, unpedalled: 3 });
});

test('melody on top: the highest note strictly the loudest, chords with a right-hand note', () => {
  const k = voicingCounts([
    played({ pitch: 72, velocity: 80, onMs: 0 }), played({ pitch: 48, staff: 2, velocity: 50, onMs: 0 }),       // on top
    played({ pitch: 72, velocity: 60, onMs: 500 }), played({ pitch: 67, velocity: 60, onMs: 500 }),             // a tie: not
    played({ pitch: 74, velocity: 50, onMs: 1000 }), played({ pitch: 50, staff: 2, velocity: 70, onMs: 1000 }), // left hand louder
    played({ pitch: 55, staff: 2, velocity: 70, onMs: 1500 }), played({ pitch: 52, staff: 2, onMs: 1500 }),    // left hand only: not a chord here
    played({ pitch: 76, onMs: 2000 }),                                                                         // one note
    played({ pitch: 79, onMs: 2500, velocity: 90 }), played({ pitch: 60, staff: 2, onMs: 2500, missed: true }),  // the other missed
  ]);
  assert.deepEqual(k, { onTop: 1, chords: 3 });
});

test('pedal ≥ 85 %: spans the score lifts, held down at least 85 % of the span', () => {
  const mark = (t: number, down: boolean): PedalMark => ({ id: `p${t}${down}`, down, t, beatMs: 500 });
  const span = (p: Partial<PlayedPedal>): PlayedPedal => ({ mark: mark(0, true), end: mark(1500, false), ...p });
  const k = pedalCounts([
    span({ atMs: 0, heldMs: 1350, durationPct: 90 }),     // held
    span({ atMs: 0, heldMs: 1275, durationPct: 85 }),     // just held
    span({ atMs: 0, heldMs: 1200, durationPct: 80 }),     // not
    span({ atMs: 0, heldMs: 1800, durationPct: 120 }),    // too long still counts as held
    span({}),                                             // never pressed
    span({ atMs: 0 }),                                    // still down at the end of the run
    { mark: mark(9000, true), atMs: 9000 },               // the score never lifts it: not counted
  ]);
  assert.deepEqual(k, { pedalHeld: 4, pedalSpans: 6 });
});

test('pedal down ±20 %: every written Ped., re-centered', () => {
  const mark: PedalMark = { id: 'p', down: true, t: 0, beatMs: 500 };
  const down = (deltaMs?: number): PlayedPedal => ({ mark, ...(deltaMs === undefined ? {} : { atMs: deltaMs, deltaMs }) });
  // Beat 500 ms at speed 1: ±100 ms around the 50 ms offset.
  const k = pedalDownCounts([down(50), down(150), down(-50), down(151), down(-51), down()], 50, 1);
  assert.deepEqual(k, { pedalOnTime: 3, pedalDowns: 6 });
});
