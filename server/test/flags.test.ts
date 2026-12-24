// The flags collection and the file that `npm run flags` writes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFlagRows, missingName, toCsv } from '../scripts/flagReport.ts';
import { createMongoFlagStore, type Flag, type FlagsCollection } from '../src/persistence/flagStore.ts';

const attributes = [
  { key: 'strength', name: 'Strength' },
  { key: 'speed', name: 'Speed' },
];
const names = new Map([
  ['1', 'Akame'],
  ['2', 'Monkey D. Luffy'],
  ['10', 'Ichigo "Berry" Kurosaki, Substitute'],
]);
const flag = (characterId: string, attributeKey: string, direction: Flag['direction'], gameId: string) => ({ characterId, attributeKey, direction, gameId });

test('the rows: most-flagged first, then from more matches, with both directions counted apart', () => {
  const rows = buildFlagRows(
    [
      flag('1', 'speed', 'better', 'g_a'),
      flag('2', 'strength', 'worse', 'g_a'),
      flag('2', 'strength', 'worse', 'g_b'),
      flag('2', 'strength', 'better', 'g_b'),
      flag('1', 'strength', 'worse', 'g_a'),
      flag('1', 'strength', 'worse', 'g_a'),
      flag('99', 'speed', 'better', 'g_c'),
    ],
    names,
    attributes,
  );
  assert.deepEqual(rows, [
    { id: '2', name: 'Monkey D. Luffy', attribute: 'Strength', better: 1, worse: 2, matches: 2 },
    { id: '1', name: 'Akame', attribute: 'Strength', better: 0, worse: 2, matches: 1 },
    { id: '1', name: 'Akame', attribute: 'Speed', better: 1, worse: 0, matches: 1 },
    { id: '99', name: missingName, attribute: 'Speed', better: 1, worse: 0, matches: 1 },
  ]);
});

test('the file: a header, and names with commas or quotes kept whole', () => {
  const rows = buildFlagRows([flag('10', 'speed', 'worse', 'g_a')], names, attributes);
  assert.equal(
    toCsv(rows),
    'Id,Name,Attribute,Should be better,Should be worse,Matches\r\n10,"Ichigo ""Berry"" Kurosaki, Substitute",Speed,0,1,1\r\n',
  );
  assert.equal(toCsv([]), 'Id,Name,Attribute,Should be better,Should be worse,Matches\r\n');
});

test('MongoDB: one flag per player per pick, replaced by a new one, and deleted when taken back', async () => {
  const calls: unknown[][] = [];
  const collection = {
    updateOne: async (...args: unknown[]) => void calls.push(['updateOne', ...args]),
    deleteOne: async (...args: unknown[]) => void calls.push(['deleteOne', ...args]),
  } as unknown as FlagsCollection;
  const store = createMongoFlagStore(collection);
  const flaggedAt = new Date(1_000);
  const key = { gameId: 'g_a', turnId: 7, seat: 1 };

  await store.save({ ...key, characterId: '12', attributeKey: 'speed', direction: 'worse', flaggedAt });
  await store.remove(key);
  assert.deepEqual(calls, [
    ['updateOne', key, { $set: { ...key, characterId: '12', attributeKey: 'speed', direction: 'worse', flaggedAt } }, { upsert: true }],
    ['deleteOne', key],
  ]);
});
