import { align, runOffset } from '../engine/align.ts';
import { DEFAULT_SETTINGS, context, counts } from '../review/layers.ts';
import { TIMING_CRITERIA, WIDEST_WINDOW } from '../review/palettes.ts';
import type { PlayWindow } from '../score/section.ts';
import type { ExpectedEvent, NoteEvent, PedalMark, PlayedNote, PlayedPedal } from '../types.ts';

// High scores: Tempo runs of the whole piece, both hands, played to the end.
// Counted by one fixed rule, whatever the review strip is set to: always
// re-centered on the run's own offset, at both timing criteria. Pure: no DOM.

export type HighScoreRun = {
  id: string;
  scoreId: string;
  title: string;
  composer: string;
  bpm: number;            // the practice tempo the run was played at
  scoreBpm: number;       // the score's own tempo, for "% of"
  playedAt: string;       // ISO
  total: number;          // notes in the score, both hands
  within10: number;       // played within ±10 % of a beat (re-centered)
  within20: number;       // within ±20 %
  mistakes: number;       // missed + extra keys, at the ±20 % match window
  offsetMs: number | null;   // the re-center offset; null below OFFSET_MIN_NOTES timed notes
  // Not ranked, and missing from runs kept before they were counted:
  held90?: number;        // notes without pedal and not staccato, held ≥ 90 % of their written length
  unpedalled?: number;    // …out of this many
  onTop?: number;         // chords with a right-hand note whose highest note was the loudest
  chords?: number;        // …out of this many
  pedalHeld?: number;     // written pedal spans held down ≥ 85 % of the span (Ped. to its lift)
  pedalSpans?: number;    // …out of this many: the spans the score lifts
  pedalOnTime?: number;   // written Ped. with the pedal down within ±10 % of a beat (re-centered)
  pedalDowns?: number;    // …out of this many
  // The run itself, so every count can be worked out again later. Missing
  // from runs kept before 2026-12-20's change.
  run?: SavedRun;
};

// What scoreRun needs besides the score. untilMs: Infinity (null in JSON) when
// the run went to the end.
export type SavedRun = {
  recording: NoteEvent[];
  speed: number;
  untilMs: number | null;
  latencyMs: number;      // already applied to the recording; for the record
  window: Pick<PlayWindow, 'startMs' | 'endMs' | 'section'>;
};

export type RunCounts = Pick<HighScoreRun,
  'total' | 'within10' | 'within20' | 'mistakes' | 'offsetMs' | 'held90' | 'unpedalled' | 'onTop' | 'chords'
  | 'pedalHeld' | 'pedalSpans' | 'pedalOnTime' | 'pedalDowns'>;

export const PEDAL_HELD_PCT = 85;

// The written pedal spans that end in a lift, and how many of them the pedal
// was down for at least 85 % of. A span never pressed counts as not held; one
// still down when the run ended, as held.
export const PEDAL_DOWN_WITHIN = 0.1;

// Every written Ped., and how many the pedal went down for within ±10 % of a
// beat, re-centered like the notes (biasMs: the run's offset, real ms). A Ped.
// never pressed counts as not on time.
export function pedalDownCounts(pedals: PlayedPedal[], biasMs: number, speed: number) {
  const onTime = pedals.filter((p) => p.deltaMs !== undefined
    && Math.abs(p.deltaMs - biasMs) <= (PEDAL_DOWN_WITHIN * p.mark.beatMs) / speed);
  return { pedalOnTime: onTime.length, pedalDowns: pedals.length };
}

export function pedalCounts(pedals: PlayedPedal[]) {
  const spans = pedals.filter((p) => p.end);
  const held = spans.filter((p) => p.atMs !== undefined
    && (p.heldMs === undefined || (p.durationPct ?? 0) >= PEDAL_HELD_PCT));
  return { pedalHeld: held.length, pedalSpans: spans.length };
}

// Of the notes played: those without pedal and not staccato, and how many of
// them were held at least 90 % of their written length.
export function heldCounts(notes: PlayedNote[]) {
  const pct = notes.flatMap((n) => (n.status === 'played' && !n.pedal && !n.expected.staccato && n.durationPct !== undefined
    ? [n.durationPct] : []));
  return { held90: pct.filter((p) => p >= 90).length, unpedalled: pct.length };
}

// Notes played together (same written onset, two or more, one of them in the
// right hand): how often the highest was louder than every other.
export function voicingCounts(notes: PlayedNote[]) {
  const at = new Map<number, PlayedNote[]>();
  for (const n of notes) if (n.status === 'played') at.set(n.expected.onMs, [...(at.get(n.expected.onMs) ?? []), n]);
  let onTop = 0, chords = 0;
  for (const ns of at.values()) {
    if (ns.length < 2 || !ns.some((n) => n.expected.staff === 1)) continue;
    chords++;
    const top = ns.reduce((a, b) => (b.expected.pitch > a.expected.pitch ? b : a));
    if (ns.every((n) => n === top || n.velocity! < top.velocity!)) onTop++;
  }
  return { onTop, chords };
}

export function scoreRun(
  events: ExpectedEvent[],
  recording: NoteEvent[],
  speed: number,
  untilMs: number,
  window: Pick<PlayWindow, 'startMs' | 'endMs'>,
  pedals: PedalMark[] = [],
): RunCounts {
  const base = { hands: 'both' as const, untilMs, window };
  const offset = runOffset(align(events, recording, speed, { ...base, maxOffsetBeats: WIDEST_WINDOW }, pedals));
  const biasMs = offset.ms ?? 0;
  const at = (criterion: (typeof TIMING_CRITERIA)[number]) => {
    const a = align(events, recording, speed, { ...base, maxOffsetBeats: criterion.window, biasMs }, pedals);
    const s = { ...DEFAULT_SETTINGS, within: criterion.within, recenter: true };
    return { a, k: counts(a, s, context(a, s, speed, offset)) };
  };
  const [ten, twenty] = [0.1, 0.2].map((w) => at(TIMING_CRITERIA.find((t) => t.within === w)!));
  const extras = twenty.a.extras.filter((x) => !x.wrongFor).length;
  return {
    total: ten.k.total,
    within10: ten.k.within,
    within20: twenty.k.within,
    mistakes: twenty.k.missed + extras,
    offsetMs: offset.ms ?? null,
    // Played notes as the ±20 % alignment found them.
    ...heldCounts(twenty.a.notes),
    ...voicingCounts(twenty.a.notes),
    ...pedalCounts(twenty.a.pedals),
    ...pedalDownCounts(twenty.a.pedals, biasMs, speed),
  };
}

// The whole piece: no section, or one that covers every bar.
export const isWholePiece = (window: Pick<PlayWindow, 'section'>, measureCount: number) =>
  !window.section || (window.section.from === 0 && window.section.to === measureCount - 1);

// > 0 when a ranks above b: most within ±10 %, then ±20 %, then fewest
// mistakes, then the earlier run (a top run is replaced only by a better one).
export function better(a: HighScoreRun, b: HighScoreRun): number {
  return (a.within10 - b.within10) || (a.within20 - b.within20) || (b.mistakes - a.mistakes)
    || (a.playedAt < b.playedAt ? 1 : a.playedAt > b.playedAt ? -1 : 0);
}

const key = (r: HighScoreRun) => `${r.scoreId}@${r.bpm}`;

// The top run per score and bpm.
export function topRuns(runs: HighScoreRun[]): HighScoreRun[] {
  const top = new Map<string, HighScoreRun>();
  for (const r of runs) {
    const t = top.get(key(r));
    if (!t || better(r, t) > 0) top.set(key(r), r);
  }
  return [...top.values()];
}

export const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

// The line after a run: its count, and the top run at this bpm. `earlier`:
// any runs; only this score's at this bpm count.
export function verdict(earlier: HighScoreRun[], run: HighScoreRun): string {
  const head = `${run.bpm} bpm · ${run.within10} / ${run.total} within ±10 %`;
  const same = earlier.filter((r) => key(r) === key(run) && r.id !== run.id);
  if (same.length === 0) return `${head} · first full run at ${run.bpm} bpm`;
  const [top] = topRuns(same);
  return better(run, top) > 0
    ? `${head} · top (was ${top.within10}, ${shortDate(top.playedAt)})`
    : `${head} · top: ${top.within10} (${shortDate(top.playedAt)})`;
}
