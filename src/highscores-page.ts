// The best whole runs per song and tempo, from this browser's IndexedDB.
import './style.css';
import './highscores.css';
import { topRuns, type HighScoreRun } from './highscores/rank.ts';
import { exportJson, importJson, listRuns } from './highscores/store.ts';

const app = document.querySelector<HTMLElement>('#app')!;
app.innerHTML = `
  <header class="bar">
    <div class="row">
      <span class="group l"><h1>High scores</h1></span>
      <span class="m">
        <div class="seg" id="view" role="radiogroup" aria-label="Runs">
          <button data-view="top" role="radio">Top runs</button>
          <button data-view="all" role="radio">All runs</button>
        </div>
      </span>
      <span class="group r">
        <button id="import">Import…</button>
        <input id="importFile" type="file" accept=".json,application/json" hidden />
        <button id="download">Download</button>
      </span>
    </div>
  </header>
  <p class="status">Tempo runs of the whole piece, both hands, played to the end;
  re-centered on each run's own offset. The top run at a tempo has the most notes
  within ±10 %, then ±20 %, then the fewest mistakes (missed + extra keys).
  Not ranked: notes without pedal and not staccato held at least 90 % of
  their length, written pedals pressed within ±20 % of a beat, written pedal
  spans with the pedal down at least 85 % of the span, and chords whose highest note was the loudest. Each run keeps its
  recording, so these can be counted again.</p>
  <p id="importStatus" class="status" hidden></p>
  <div id="list" class="hs-list"></div>
`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
let view: 'top' | 'all' = 'top';
let runs: HighScoreRun[] = [];

// 18 Dec 2026, 14:05
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const pct = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);
const cell = (tag: 'td' | 'th', text: string, className = '') =>
  Object.assign(document.createElement(tag), { textContent: text, className });
const count = (n: number, total: number) => {
  const td = cell('td', String(n), 'num');
  td.append(Object.assign(document.createElement('small'), { textContent: ` ${pct(n, total)} %` }));
  return td;
};

// Not ranked: "x / y", or — for runs kept before these were counted, or none to count.
const outOf = (n: number | undefined, of: number | undefined, what: string) => {
  const td = cell('td', n === undefined || !of ? '—' : `${n} / ${of}`, 'num');
  td.title = of === undefined ? 'Not counted for this run' : `${what}: ${of}`;
  return td;
};

function render() {
  for (const b of document.querySelectorAll<HTMLButtonElement>('#view button')) {
    b.setAttribute('aria-checked', String(b.dataset.view === view));
  }
  const list = $('list');
  if (runs.length === 0) {
    list.replaceChildren(cell('td', 'No runs yet. A Tempo run of a whole piece, both hands, played to the end, shows up here.', 'empty'));
    return;
  }
  const tops = new Set(topRuns(runs));
  const songs = new Map<string, HighScoreRun[]>();
  for (const r of runs) songs.set(r.scoreId, [...(songs.get(r.scoreId) ?? []), r]);
  // Each song under its latest title.
  const latest = (rs: HighScoreRun[]) => rs.reduce((a, b) => (b.playedAt > a.playedAt ? b : a));
  const blocks = [...songs.values()].sort((a, b) => latest(a).title.localeCompare(latest(b).title));

  list.replaceChildren(...blocks.map((rs) => {
    const { title, composer } = latest(rs);
    const shown = (view === 'top' ? rs.filter((r) => tops.has(r)) : rs)
      // Fastest first; within a tempo, newest first.
      .sort((a, b) => (b.bpm - a.bpm) || b.playedAt.localeCompare(a.playedAt));
    const section = document.createElement('section');
    const h = document.createElement('h2');
    h.textContent = title;
    if (composer) h.append(Object.assign(document.createElement('small'), { textContent: ` ${composer}` }));
    const table = document.createElement('table');
    const head = table.createTHead().insertRow();
    head.append(...['Tempo', 'Date', 'Notes', '±10 %', '±20 %', 'Mistakes', 'Held ≥ 90 %', 'Pedal down ±20 %', 'Pedal ≥ 85 %', 'Melody on top'].map((t, i) => cell('th', t, i > 1 ? 'num' : '')));
    const body = table.createTBody();
    for (const r of shown) {
      const tr = body.insertRow();
      if (view === 'all' && tops.has(r)) { tr.className = 'top'; tr.title = 'Top run at this tempo'; }
      tr.append(
        cell('td', `${r.bpm} bpm · ${pct(r.bpm, r.scoreBpm)} %`),
        cell('td', when(r.playedAt)),
        cell('td', String(r.total), 'num'),
        count(r.within10, r.total), count(r.within20, r.total),
        cell('td', String(r.mistakes), 'num'),
        outOf(r.held90, r.unpedalled, 'Notes without pedal and not staccato'),
        outOf(r.pedalOnTime, r.pedalDowns, 'Written pedal downs'),
        outOf(r.pedalHeld, r.pedalSpans, 'Written pedal spans'),
        outOf(r.onTop, r.chords, 'Chords with a right-hand note'),
      );
    }
    section.append(h, table);
    return section;
  }));
}

async function load() {
  try {
    runs = await listRuns();
  } catch (err) {
    $('list').textContent = `Could not open the high scores: ${(err as Error).message}`;
    return;
  }
  render();
}

for (const b of document.querySelectorAll<HTMLButtonElement>('#view button')) {
  b.onclick = () => { view = b.dataset.view as typeof view; render(); };
}

$('download').onclick = async () => {
  const url = URL.createObjectURL(new Blob([await exportJson()], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), {
    href: url, download: `piano-trainer high scores ${new Date().toISOString().slice(0, 10)}.json`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// A Download file, from this device or another: merged in.
const importFile = $<HTMLInputElement>('importFile');
$('import').onclick = () => importFile.click();
importFile.onchange = async () => {
  const file = importFile.files?.[0];
  importFile.value = '';
  if (!file) return;
  const out = $('importStatus');
  out.hidden = false;
  try {
    const n = await importJson(await file.text());
    out.textContent = `${file.name}: ${n} run${n === 1 ? '' : 's'} imported.`;
    await load();
  } catch (err) {
    out.textContent = `${file.name}: not imported, ${(err as Error).message}.`;
  }
};

// Back from the trainer's tab: a run just played shows up.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void load(); });
void load();
