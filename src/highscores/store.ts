import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { HighScoreRun } from './rank.ts';

// High-score runs, counts only, in their own database: the library's needs no
// upgrade, so a tab still open on it never blocks this one.

interface HighScoreSchema extends DBSchema {
  runs: { key: string; value: HighScoreRun };
}

let db: Promise<IDBPDatabase<HighScoreSchema>> | undefined;

function open() {
  db ??= openDB<HighScoreSchema>('piano-trainer-highscores', 1, {
    upgrade(d) { d.createObjectStore('runs', { keyPath: 'id' }); },
  });
  return db;
}

export const listRuns = async () => (await open()).getAll('runs');
export const addRun = async (r: HighScoreRun) => { await (await open()).put('runs', r); };

export async function exportJson(): Promise<string> {
  return JSON.stringify({ exportedAt: new Date().toISOString(), runs: await listRuns() }, null, 1);
}

// A Download file back in, or any { runs: [...] }. A run with an id already
// here replaces it, so importing the same file twice adds nothing. Returns how
// many runs it held.
export async function importJson(text: string): Promise<number> {
  const data: unknown = JSON.parse(text);
  const list = Array.isArray(data) ? data : (data as { runs?: unknown })?.runs;
  if (!Array.isArray(list)) throw new Error('no runs in this file');
  const str = ['id', 'scoreId', 'title', 'playedAt'] as const;
  const num = ['bpm', 'scoreBpm', 'total', 'within10', 'within20', 'mistakes'] as const;
  const runs = list.map((r, i): HighScoreRun => {
    if (str.some((k) => typeof r?.[k] !== 'string') || num.some((k) => typeof r?.[k] !== 'number')) {
      throw new Error(`run ${i + 1} is not a high-score run`);
    }
    return { composer: '', offsetMs: null, ...r };
  });
  const tx = (await open()).transaction('runs', 'readwrite');
  await Promise.all([...runs.map((r) => tx.store.put(r)), tx.done]);
  return runs.length;
}
