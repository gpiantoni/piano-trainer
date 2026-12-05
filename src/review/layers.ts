import { OFFSET_MIN_NOTES, type Alignment } from '../engine/align.ts';
import type { PlayedNote, PlayedPedal } from '../types.ts';
import { NOT_MEASURED, RAMP, TIMING_CRITERIA, TIMING_LOG_KNEE } from './palettes.ts';

// PlayedNote -> colour, legend and one-line summary, per review layer.
// Measurements on one shared ramp; the only line drawn is the timing criterion
// the user picked.

export type Layer = 'notes' | 'duration' | 'velocity';

export type ReviewSettings = {
  layer: Layer;
  within: number;          // timing criterion, one of TIMING_CRITERIA's; sets the match window too
  timingLog: boolean;
  durationMax: number;     // %
  velocityRange: VelocityRange;  // the ramp's ends: fixed, or fitted to this run
  recenter: boolean;       // centre the match window and timing's zero on this run's own offset
};

export const DEFAULT_SETTINGS: ReviewSettings = {
  layer: 'notes', within: 0.1,
  timingLog: false, durationMax: 150, velocityRange: 'full', recenter: false,
};

// The fixed velocity ramps, % of MIDI 127: all of it, or where nearly all of a
// run's keys land (25–75 covers 98 % of the 2026-12-05 Waltz run). Softer or
// louder takes the end colour. Or 'fit': this run's 5th to 95th percentile.
export const VELOCITY_RANGES = { full: [0, 100], middle: [25, 75] } as const;
export type VelocityRange = keyof typeof VELOCITY_RANGES | 'fit';

// marks: positions on the ramp to draw a line at (the timing criterion's edges).
export type Legend = { gradient: string; ticks: { at: number; label: string }[]; marks?: number[] };

const GRADIENT = `linear-gradient(in oklab to right, ${RAMP.join(', ')})`;

// The match window paired with the criterion: also the timing ramp's ± range.
export const windowOf = (s: ReviewSettings) =>
  (TIMING_CRITERIA.find((t) => t.within === s.within) ?? TIMING_CRITERIA[0]).window;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const mix = (a: string, b: string, bShare: number) =>
  bShare <= 0 ? a : bShare >= 1 ? b : `color-mix(in oklab, ${b} ${(bShare * 100).toFixed(1)}%, ${a})`;

function ramp(stops: string[], x: number): string {
  const pos = clamp01(x) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(pos));
  return mix(stops[i], stops[i + 1], pos - i);
}

const quantile = (xs: number[], q: number) => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q, lo = Math.floor(pos);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (pos - lo);
};

// Timing: signed position in [-1, 1]. Full colour at the match window's edge,
// so every played note falls on the ramp.
function timingScale(pct: number, s: ReviewSettings): number {
  const k = TIMING_LOG_KNEE, range = windowOf(s) * 100;
  const v = s.timingLog
    ? (Math.sign(pct) * Math.log1p(Math.abs(pct) / k)) / Math.log1p(range / k)
    : pct / range;
  return Math.max(-1, Math.min(1, v));
}

// This run's own typical timing offset (see runOffset), measured before the
// match window: ms is undefined below OFFSET_MIN_NOTES timed notes.
export type Offset = { ms: number | undefined; notes: number };

export type Context = {
  velocityLo: number;
  velocityHi: number;
  speed: number;
  beatMs?: number;          // one beat in real ms at the run's speed, at the start
  offset: Offset;
  biasMs: number;           // offset.ms when re-center is on and there's enough data; 0 otherwise
  follow: boolean;          // a Follow run: no missed notes, an untimed first chord, no re-center
};

export function context(a: Alignment, s: ReviewSettings, speed: number, offset: Offset, follow = false): Context {
  const first = a.notes[0]?.expected.beatMs;
  const beatMs = first ? first / speed : undefined;
  const v = a.notes.flatMap((n) => (n.velocityPct === undefined ? [] : [n.velocityPct]));
  const fixed = VELOCITY_RANGES[s.velocityRange === 'fit' ? 'full' : s.velocityRange] ?? VELOCITY_RANGES.full;
  let velocityLo: number = fixed[0], velocityHi: number = fixed[1];
  if (s.velocityRange === 'fit' && v.length >= 2) {
    const lo = quantile(v, 0.05), hi = quantile(v, 0.95);
    if (hi - lo < 2) { velocityLo = Math.max(0, lo - 5); velocityHi = Math.min(100, hi + 5); }
    else { velocityLo = lo; velocityHi = hi; }
  }
  const biasMs = s.recenter && !follow ? offset.ms ?? 0 : 0;
  return { velocityLo, velocityHi, speed, beatMs, offset, biasMs, follow };
}

// A timing offset from the (re-centered) zero: ms, and % of its beat.
function timingOf(deltaMs: number, beatMs: number, c: Context): { ms: number; pct: number } {
  const ms = deltaMs - c.biasMs;
  return { ms, pct: (ms / (beatMs / c.speed)) * 100 };
}
const timing = (n: PlayedNote, c: Context) => timingOf(n.deltaMs!, n.expected.beatMs, c);
const pedalTiming = (p: PlayedPedal, c: Context) => timingOf(p.deltaMs!, p.mark.beatMs, c);

// Where a played note sits on the current layer's [0, 1] ramp, or undefined
// if this layer doesn't measure it (e.g. a grace note has no durationPct).
// Shared by colorFor (the notehead colour) and distribution (the strip plot),
// so the dots always line up with the ramp under them.
function position(n: PlayedNote, s: ReviewSettings, c: Context): number | undefined {
  switch (s.layer) {
    case 'notes':
      return n.deltaMs === undefined ? undefined : (timingScale(timing(n, c).pct, s) + 1) / 2;
    case 'duration':
      return n.durationPct === undefined ? undefined : n.durationPct / s.durationMax;
    case 'velocity':
      return (n.velocityPct! - c.velocityLo) / (c.velocityHi - c.velocityLo);
  }
}

export function colorFor(n: PlayedNote, s: ReviewSettings, c: Context): string {
  if (n.status !== 'played') return NOT_MEASURED;
  const pos = position(n, s, c);
  return pos === undefined ? NOT_MEASURED : ramp(RAMP, pos);
}

// A played note further from the (re-centered) score time than the criterion.
export function outside(n: PlayedNote, s: ReviewSettings, c: Context): 'early' | 'late' | undefined {
  if (n.status !== 'played' || n.deltaMs === undefined) return undefined;
  const { pct } = timing(n, c);
  if (Math.abs(pct) <= s.within * 100) return undefined;
  return pct < 0 ? 'early' : 'late';
}


// Every played note, positioned on the same [0, 1] axis as the layer's ramp:
// a strip plot to draw directly over it, one row per hand where the layer
// splits them.
export type DistRow = { label?: string; xs: number[] };

function distribution(a: Alignment, s: ReviewSettings, c: Context): DistRow[] {
  const xs = (notes: PlayedNote[]) => notes
    .filter((n) => n.status === 'played')
    .flatMap((n) => { const pos = position(n, s, c); return pos === undefined ? [] : [clamp01(pos)]; });
  const rh = a.notes.filter((n) => n.expected.staff === 1), lh = a.notes.filter((n) => n.expected.staff === 2);
  // Velocity: the two hands often aim for different dynamics.
  if (s.layer === 'velocity' && xs(rh).length && xs(lh).length) return [{ label: 'RH', xs: xs(rh) }, { label: 'LH', xs: xs(lh) }];
  return [{ xs: xs(a.notes) }];
}

const signed = (x: number, digits = 0) => `${x > 0 ? '+' : x < 0 ? '−' : '±'}${Math.abs(x).toFixed(digits)}`;

// The layer's ramps, each with its strip plot above it.
export type Panel = { legend: Legend; rows: DistRow[] };

export function panels(a: Alignment, s: ReviewSettings, c: Context): Panel[] {
  switch (s.layer) {
    case 'notes':
      return [{ legend: legend('timing', s, c), rows: distribution(a, s, c) }];
    default:
      return [{ legend: legend(s.layer, s, c), rows: distribution(a, s, c) }];
  }
}

function legend(layer: 'timing' | 'duration' | 'velocity', s: ReviewSettings, c: Context): Legend {
  switch (layer) {
    case 'timing': {
      const r = windowOf(s) * 100, w = s.within * 100;
      const values = [-r, -w, 0, w, r];
      return {
        gradient: GRADIENT,
        marks: [-w, w].map((v) => (timingScale(v, s) + 1) / 2),
        // In % of a beat, also say how many ms that is at this speed.
        ticks: values.map((v) => {
          const ms = c.beatMs ? `\n${Math.round((Math.abs(v) / 100) * c.beatMs)} ms` : '';
          return { at: (timingScale(v, s) + 1) / 2, label: v === 0 ? 'on time' : `${signed(v, Math.abs(v) < 10 ? 1 : 0)} %${ms}` };
        }),
      };
    }
    case 'duration': {
      const step = s.durationMax > 150 ? 50 : 25;
      const ticks = [];
      for (let v = 0; v <= s.durationMax; v += step) ticks.push({ at: v / s.durationMax, label: `${v} %` });
      return { gradient: GRADIENT, ticks };
    }
    case 'velocity': {
      const { velocityLo: lo, velocityHi: hi } = c;
      const ticks = [0, 0.25, 0.5, 0.75, 1].map((at) => ({ at, label: `${Math.round(lo + (hi - lo) * at)} %` }));
      return { gradient: GRADIENT, ticks };
    }
  }
}

const fmtMedian = (xs: number[], f: (x: number) => string) => (xs.length ? f(quantile(xs, 0.5)) : '—');

function byHand(notes: PlayedNote[], value: (n: PlayedNote) => number | undefined, f: (x: number) => string): string {
  const all = notes.flatMap((n) => { const v = value(n); return v === undefined ? [] : [v]; });
  const parts = [`median ${fmtMedian(all, f)}`];
  const rh = notes.filter((n) => n.expected.staff === 1).flatMap((n) => { const v = value(n); return v === undefined ? [] : [v]; });
  const lh = notes.filter((n) => n.expected.staff === 2).flatMap((n) => { const v = value(n); return v === undefined ? [] : [v]; });
  if (rh.length && lh.length) parts.push(`RH ${fmtMedian(rh, f)}`, `LH ${fmtMedian(lh, f)}`);
  return parts.join(' · ');
}

// The run's own offset, and whether the window and timing are centred on it.
function offsetPart(s: ReviewSettings, c: Context): string[] {
  if (c.follow) return [];
  const { ms, notes } = c.offset;
  if (ms === undefined) return s.recenter ? [`re-center needs ≥ ${OFFSET_MIN_NOTES} timed notes (${notes})`] : [];
  const pct = c.beatMs ? `${signed((ms / c.beatMs) * 100, 1)} % ` : '';
  return [`${s.recenter ? 're-centered on' : 'run offset'} ${pct}(${signed(Math.round(ms))} ms)`];
}

const withinLabel = (s: ReviewSettings) => `within ±${Math.round(s.within * 100)} %`;

// Counted over every note in the report, missed ones included: the match
// window is wider than the criterion, so "within" is not already a given.
// Untimed notes (Follow's first chord) are neither within, early nor late.
export function counts(a: Alignment, s: ReviewSettings, c: Context) {
  let within = 0, early = 0, late = 0, missed = 0, untimed = 0;
  for (const n of a.notes) {
    if (n.status !== 'played') { missed++; continue; }
    if (n.deltaMs === undefined) { untimed++; continue; }
    const o = outside(n, s, c);
    if (o === 'early') early++;
    else if (o === 'late') late++;
    else within++;
  }
  return { within, early, late, missed, untimed, total: a.notes.length };
}


export function summary(a: Alignment, s: ReviewSettings, c: Context): string {
  const played = a.notes.filter((n) => n.status === 'played');
  switch (s.layer) {
    case 'notes': {
      const k = counts(a, s, c);
      const wrong = a.notes.filter((n) => n.wrongPitch !== undefined).length;
      const extras = a.extras.filter((x) => !x.wrongFor).length;
      const parts = [`${k.within} / ${k.total} ${withinLabel(s)}`, `${k.early} early`, `${k.late} late`];
      if (c.follow) {
        parts.push(`${extras} wrong key${extras === 1 ? '' : 's'}`);
      } else parts.push(`${k.missed} missed${wrong ? ` (${wrong} wrong key)` : ''}`, `${extras} extra`);
      // Follow: no median, the counts say it.
      const timed = played.filter((n) => n.deltaMs !== undefined);
      if (timed.length && !c.follow) {
        const fmt = (ns: PlayedNote[]) => {
          const t = ns.map((n) => timing(n, c));
          return `${signed(quantile(t.map((x) => x.pct), 0.5))} % (${signed(quantile(t.map((x) => x.ms), 0.5))} ms)`;
        };
        const rh = timed.filter((n) => n.expected.staff === 1);
        const lh = timed.filter((n) => n.expected.staff === 2);
        parts.push(`median ${fmt(timed)}`);
        if (rh.length && lh.length) parts.push(`RH ${fmt(rh)}`, `LH ${fmt(lh)}`);
      }
      return [...parts, ...offsetPart(s, c)].join(' · ');
    }
    case 'duration':
      return [byHand(played, (n) => n.durationPct, (x) => `${x.toFixed(0)} %`), ...pedalParts(a, s, c)].join(' · ');
    case 'velocity':
      return byHand(played, (n) => n.velocityPct, (x) => `${x.toFixed(0)} %`);
  }
}

// The written pedal, after the notes' durations: how many went down, when,
// and how long they stayed down. Nothing where the score has no pedal signs.
function pedalParts(a: Alignment, s: ReviewSettings, c: Context): string[] {
  if (!a.pedals.length) return [];
  const down = a.pedals.filter((p) => p.atMs !== undefined);
  const t = down.filter((p) => p.deltaMs !== undefined).map((p) => pedalTiming(p, c));
  const held = down.flatMap((p) => (p.durationPct === undefined ? [] : [p.durationPct]));
  const parts = [`pedal down ${down.length} / ${a.pedals.length}`];
  if (t.length) parts.push(`${t.filter((x) => Math.abs(x.pct) <= s.within * 100).length} ${withinLabel(s)}`);
  if (t.length) parts.push(`median ${signed(quantile(t.map((x) => x.pct), 0.5))} % (${signed(quantile(t.map((x) => x.ms), 0.5))} ms)`);
  if (held.length) parts.push(`held ${quantile(held, 0.5).toFixed(0)} %`);
  parts.push(`${a.pedalExtras.length} extra`);
  if (!a.pedalReceived) parts.push('no pedal signal from the piano');
  return parts;
}

const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const pitchName = (p: number) => `${NAMES[p % 12]}${Math.floor(p / 12) - 1}`;

// Everything about one note at once, for the tap popover.
export function describe(n: PlayedNote, s: ReviewSettings, c: Context): string {
  const name = pitchName(n.expected.pitch);
  if (n.status !== 'played') {
    return n.wrongPitch !== undefined ? `${name} · missed (played ${pitchName(n.wrongPitch)})` : `${name} · missed`;
  }
  const parts = [
    name,
    n.restart === 'first' ? 'clock started here' : ((t) => `${signed(t.ms)} ms (${signed(t.pct)} % of beat)`)(timing(n, c)),
    ...(n.restart === 'outside' ? ['clock restarted here'] : []),
    n.heldMs === undefined ? 'still held' : `held ${n.heldMs.toFixed(0)} ms (${n.durationPct?.toFixed(0) ?? '—'} %)`,
    `vel ${n.velocityPct!.toFixed(0)} %`,
  ];
  if (n.pedal) parts.push('pedal');
  const o = outside(n, s, c);
  if (o) parts.push(`outside ±${Math.round(s.within * 100)} % (${o})`);
  return parts.join(' · ');
}

// One written pedal span, for the tap popover: when the pedal went down, how
// long it stayed down, and when it came up against where the score lifts it
// (re-centered, like the down).
export function describePedal(p: PlayedPedal, c: Context): string {
  if (p.atMs === undefined) return 'pedal didn\'t go down';
  const t = pedalTiming(p, c);
  const parts = [`pedal down ${signed(t.ms)} ms (${signed(t.pct)} % of beat)`];
  if (p.heldMs === undefined) parts.push('still down');
  else {
    parts.push(`held ${p.heldMs.toFixed(0)} ms${p.durationPct === undefined ? '' : ` (${p.durationPct.toFixed(0)} % of the written span)`}`);
    if (p.end) {
      const up = p.atMs + p.heldMs - c.biasMs - p.end.t / c.speed;
      parts.push(`up ${Math.abs(up).toFixed(0)} ms ${up < 0 ? 'early' : 'late'}`);
    }
  }
  return parts.join(' · ');
}
