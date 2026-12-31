// The flags collection and the files that `npm run flags` writes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFlagRows, missingName, toCsv, toDailyCsv } from '../scripts/flagReport.ts';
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
const clashLabels = [
  { key: 'neg', name: 'Neg diff' },
  { key: 'even', name: 'Dead even' },
];
const plain = { upAgainst: '', clashLabel: '' };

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
    clashLabels,
  );
  assert.deepEqual(rows, [
    { id: '2', name: 'Monkey D. Luffy', attribute: 'Strength', better: 1, worse: 2, matches: 2, ...plain },
    { id: '1', name: 'Akame', attribute: 'Strength', better: 0, worse: 2, matches: 1, ...plain },
    { id: '1', name: 'Akame', attribute: 'Speed', better: 1, worse: 0, matches: 1, ...plain },
    { id: '99', name: missingName, attribute: 'Speed', better: 1, worse: 0, matches: 1, ...plain },
  ]);
});

test('flags from a Clash get rows of their own for each opponent and label', () => {
  const against = (againstIds: string[], label: 'neg' | 'even') => ({ clash: { againstIds, label } });
  const rows = buildFlagRows(
    [
      { ...flag('1', 'speed', 'worse', 'g_a'), ...against(['2'], 'neg') },
      { ...flag('1', 'speed', 'worse', 'g_b'), ...against(['2'], 'neg') },
      { ...flag('1', 'speed', 'better', 'g_c'), ...against(['10', '2'], 'neg') },
      { ...flag('1', 'speed', 'better', 'g_d'), ...against(['2', '10'], 'neg') }, // the same two, in another order
      { ...flag('1', 'speed', 'worse', 'g_e'), ...against(['2'], 'even') },
      { ...flag('1', 'speed', 'worse', 'g_f'), clash: null },
      flag('1', 'speed', 'worse', 'g_g'), // saved before there was a Clash
    ],
    names,
    attributes,
    clashLabels,
  );
  const akame = { id: '1', name: 'Akame', attribute: 'Speed' };
  assert.deepEqual(rows, [
    { ...akame, better: 0, worse: 2, matches: 2, ...plain },
    { ...akame, better: 2, worse: 0, matches: 2, upAgainst: 'Ichigo "Berry" Kurosaki, Substitute & Monkey D. Luffy', clashLabel: 'Neg diff' },
    { ...akame, better: 0, worse: 2, matches: 2, upAgainst: 'Monkey D. Luffy', clashLabel: 'Neg diff' },
    { ...akame, better: 0, worse: 1, matches: 1, upAgainst: 'Monkey D. Luffy', clashLabel: 'Dead even' },
  ]);
  assert.equal(
    toCsv(rows.slice(1, 2)),
    'Id,Name,Attribute,Should be better,Should be worse,Matches,Up against,Clash label\r\n' +
      '1,Akame,Speed,2,0,2,"Ichigo ""Berry"" Kurosaki, Substitute & Monkey D. Luffy",Neg diff\r\n',
  );
});

test('the file: a header, and names with commas or quotes kept whole', () => {
  const rows = buildFlagRows([flag('10', 'speed', 'worse', 'g_a')], names, attributes, clashLabels);
  assert.equal(
    toCsv(rows),
    'Id,Name,Attribute,Should be better,Should be worse,Matches,Up against,Clash label\r\n10,"Ichigo ""Berry"" Kurosaki, Substitute",Speed,0,1,1,,\r\n',
  );
  assert.equal(toCsv([]), 'Id,Name,Attribute,Should be better,Should be worse,Matches,Up against,Clash label\r\n');
});

test('the daily questions: only where players disagree with the sheet, the most flagged first', () => {
  const stats = (characterId: string, attributeKey: string, counts: object) => ({ _id: `${characterId}:${attributeKey}`, characterId, attributeKey, ...counts });
  const csv = toDailyCsv(
    [
      stats('1', 'speed', { answers: 9 }),
      stats('2', 'speed', { answers: 8, lower: 5 }),
      stats('10', 'strength', { answers: 4, higher: 3, shouldBeHigher: 2 }),
      stats('99', 'speed', { answers: 4, higher: 1, shouldBeHigher: 0 }), // a flag that was taken back
    ],
    names,
    attributes,
  );
  assert.deepEqual(csv.split('\r\n'), [
    'Id,Name,Attribute,Answers,Ranked higher,Ranked lower,Should be higher,Should be lower',
    '10,"Ichigo ""Berry"" Kurosaki, Substitute",Strength,4,3,0,2,0',
    '2,Monkey D. Luffy,Speed,8,0,5,0,0',
    `99,${missingName},Speed,4,1,0,0,0`,
    '',
  ]);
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

  const clash = { againstIds: ['40', '41'], label: 'neg' as const };
  await store.save({ ...key, characterId: '12', attributeKey: 'speed', direction: 'worse', flaggedAt, clash: null });
  await store.save({ ...key, characterId: '12', attributeKey: 'speed', direction: 'better', flaggedAt, clash });
  await store.remove(key);
  assert.deepEqual(calls, [
    ['updateOne', key, { $set: { ...key, characterId: '12', attributeKey: 'speed', direction: 'worse', flaggedAt, clash: null } }, { upsert: true }],
    ['updateOne', key, { $set: { ...key, characterId: '12', attributeKey: 'speed', direction: 'better', flaggedAt, clash } }, { upsert: true }],
    ['deleteOne', key],
  ]);
});
