import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spans } from '../src/score/pedalLines.ts';
import type { PedalMark } from '../src/types.ts';

const mark = (id: string, down: boolean, t: number): PedalMark => ({ id, down, t, beatMs: 500, line: true });

test('bracket spans: a hook at each end, a notch where an up and a down share a sign', () => {
  // Ped. at 0, changes at 1500 and 3000, lifted at 4500; then Ped. at 6000 to 7500.
  const marks = [
    mark('a', true, 0), mark('b', false, 1500), mark('b', true, 1500), mark('c', false, 3000), mark('c', true, 3000),
    mark('d', false, 4500), mark('e', true, 6000), mark('f', false, 7500),
  ];
  assert.deepEqual(spans(marks, 9000), [
    { from: 0, to: 1500, fromChange: false, toChange: true },
    { from: 1500, to: 3000, fromChange: true, toChange: true },
    { from: 3000, to: 4500, fromChange: true, toChange: false },
    { from: 6000, to: 7500, fromChange: false, toChange: false },
  ]);
});

test('bracket spans: an up and a down at one time but separate signs are no notch; never lifted runs to the end', () => {
  const marks = [mark('a', true, 0), mark('b', false, 1500), mark('c', true, 1500)];
  assert.deepEqual(spans(marks, 3000), [
    { from: 0, to: 1500, fromChange: false, toChange: false },
    { from: 1500, to: 3000, fromChange: false, toChange: false },
  ]);
});
