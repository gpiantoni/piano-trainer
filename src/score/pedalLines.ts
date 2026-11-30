import type { PedalMark } from '../types.ts';
import type { CursorMap } from './cursor.ts';

// The pedal drawn over the rendered score, in its container's pixels.
//
// A bracket line (MuseScore's line pedal: a hook where it starts and ends, a
// notch where one pedal meets the next) is drawn here rather than by verovio,
// which draws only the first bracket of such a score and no notches. Ped. / *
// signs stay verovio's. Under either, the Pedal review layer draws where the
// pedal was actually down: a grey line, a gap where it was up.

const NS = 'http://www.w3.org/2000/svg';

// Per line of music, in px: one staff space, the written bracket's height, and
// the played line's height.
export type PedalRow = { sp: number; bracket: number; played: number };

export const hasBracket = (marks: PedalMark[]) => marks.some((m) => m.line);

// Below each line's lowest note (ledger lines included): the bracket, if the
// score has one, then the played line. For Ped. / * the played line goes under
// the signs instead.
export function pedalRows(container: HTMLElement, cursorMap: CursorMap, bracket: boolean): PedalRow[] {
  const base = container.getBoundingClientRect();
  const bottom = (els: Iterable<Element>) =>
    Math.max(-Infinity, ...[...els].map((el) => el.getBoundingClientRect().bottom - base.top));
  return cursorMap.systems.map((sys) => {
    const staff = sys.el.querySelector('g.staff');
    const lines = staff ? [...staff.querySelectorAll(':scope > path')].map((p) => p.getBoundingClientRect()) : [];
    const sp = lines.length >= 5
      ? (Math.max(...lines.map((r) => r.top)) - Math.min(...lines.map((r) => r.top))) / (lines.length - 1)
      : 8;
    const ink = Math.max(sys.bottom, bottom(sys.el.querySelectorAll('g.staff')));
    if (bracket) {
      const y = ink + 2 * sp;
      return { sp, bracket: y, played: y + 1.3 * sp };
    }
    const signs = bottom(sys.el.querySelectorAll('g.pedal'));
    return { sp, bracket: NaN, played: Math.max(ink, signs) + 1.1 * sp };
  });
}

// A transparent layer over the whole score, for lines in its pixels.
export function overlay(container: HTMLElement, className: string): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.classList.add('pedal-lines', className);
  svg.setAttribute('width', String(container.clientWidth));
  svg.setAttribute('height', String(container.scrollHeight));
  return svg;
}

function line(svg: SVGSVGElement, x1: number, y1: number, x2: number, y2: number, cls: string) {
  const l = document.createElementNS(NS, 'line');
  l.setAttribute('x1', String(x1)); l.setAttribute('y1', String(y1));
  l.setAttribute('x2', String(x2)); l.setAttribute('y2', String(y2));
  l.classList.add(cls);
  svg.append(l);
  return l;
}

// The written pedal as spans in score ms: from a down to the next up. A change
// is an up and a down sharing an id and a time.
export type Span = { from: number; to: number; fromChange: boolean; toChange: boolean };

export function spans(marks: PedalMark[], endMs: number): Span[] {
  const out: Span[] = [];
  let open: { t: number; id: string; change: boolean } | undefined;
  let lastUp: PedalMark | undefined;
  for (const m of marks) {
    if (!m.down) {
      if (open) out.push({ from: open.t, to: m.t, fromChange: open.change, toChange: false });
      open = undefined;
      lastUp = m;
    } else {
      const change = !!lastUp && lastUp.id === m.id && lastUp.t === m.t;
      if (change && out.length) out.at(-1)!.toChange = true;
      if (open) out.push({ from: open.t, to: m.t, fromChange: open.change, toChange: false });   // two downs: close the first
      open = { t: m.t, id: m.id, change };
    }
  }
  if (open && endMs > open.t) out.push({ from: open.t, to: endMs, fromChange: open.change, toChange: false });
  return out;
}

// The bracket: a line under each span, a hook up at a start or an end, an
// up-and-down notch at a change. A span crossing a line break just stops at
// the end of one line and goes on at the start of the next.
export function drawBracket(svg: SVGSVGElement, marks: PedalMark[], endMs: number, cursorMap: CursorMap, rows: PedalRow[]) {
  for (const s of spans(marks.filter((m) => m.line), endMs)) {
    const parts = cursorMap.segments(s.from, s.to);
    parts.forEach((p, i) => {
      const row = rows[p.system];
      if (!row) return;
      const y = row.bracket, h = 1.2 * row.sp, w = 0.9 * row.sp;
      const draw = (x1: number, y1: number, x2: number, y2: number) =>
        (line(svg, x1, y1, x2, y2, 'written').style.strokeWidth = `${Math.max(1, 0.12 * row.sp)}px`);
      const first = i === 0, last = i === parts.length - 1;
      draw(first && s.fromChange ? p.x0 + w : p.x0, y, last && s.toChange ? p.x1 - w : p.x1, y);
      if (first) s.fromChange ? draw(p.x0, y - h, p.x0 + w, y) : draw(p.x0, y - h, p.x0, y);
      if (last) s.toChange ? draw(p.x1 - w, y, p.x1, y - h) : draw(p.x1, y, p.x1, y - h);
    });
  }
}

// Where the pedal was down, as [from, to] in score ms.
export function drawPlayed(svg: SVGSVGElement, down: { from: number; to: number }[], cursorMap: CursorMap, rows: PedalRow[]) {
  for (const d of down) {
    for (const p of cursorMap.segments(d.from, d.to)) {
      const row = rows[p.system];
      if (!row || p.x1 - p.x0 < 1) continue;   // a sliver where a stretch just touches a line
      line(svg, p.x0, row.played, p.x1, row.played, 'played').style.strokeWidth = `${0.45 * row.sp}px`;
    }
  }
}
