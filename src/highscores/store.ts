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
