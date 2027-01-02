// Levels, ranks and days, as the plan has them.

import { levelSchema, rankKeySchema, titleKeySchema } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ranks, titles } from '../../src/config/game.ts';
import { dayOf, describeLevel, levelOf, rankOf, startOfLevel } from '../../src/xp/levels.ts';

test('every level starts at its XP, and not one sooner', () => {
  const starts = { 1: 0, 2: 50, 3: 150, 5: 500, 10: 2_250, 20: 9_500, 50: 61_250 };
  for (const [level, xp] of Object.entries(starts)) {
    assert.equal(startOfLevel(Number(level)), xp);
    assert.equal(levelOf(xp), Number(level));
    if (xp > 0) assert.equal(levelOf(xp - 1), Number(level) - 1);
  }
  assert.equal(levelOf(startOfLevel(300)), 300, 'there is no highest level');
});

test('a rank comes with its level and stays until the next one', () => {
  const rankAt = (level: number) => rankOf(startOfLevel(level));
  const first = { rookie: 1, challenger: 5, rival: 10, ace: 15, captain: 20, master: 30, legend: 40, mythic: 50 };
  assert.deepEqual(Object.keys(first), rankKeySchema.options);
  for (const [rank, level] of Object.entries(first)) assert.equal(rankAt(level), rank);
  const last = { rookie: 4, challenger: 9, rival: 14, ace: 19, captain: 29, master: 39, legend: 49, mythic: 200 };
  for (const [rank, level] of Object.entries(last)) assert.equal(rankAt(level), rank);
});

test('the level bar lies between this level and the next one', () => {
  assert.deepEqual(describeLevel(0), { level: 1, rank: 'rookie', xp: 0, from: 0, to: 50 });
  assert.deepEqual(describeLevel(520), { level: 5, rank: 'challenger', xp: 520, from: 500, to: 750 });
  for (let xp = 0; xp < 5_000; xp += 10) assert.deepEqual(levelSchema.parse(describeLevel(xp)), describeLevel(xp));
});

test('a new day starts at midnight in India, whatever the server’s own clock says', () => {
  assert.equal(dayOf(new Date('2027-01-05T18:29:59.999Z')), '2027-01-05');
  assert.equal(dayOf(new Date('2027-01-05T18:30:00Z')), '2027-01-06');
  assert.equal(dayOf(new Date('2026-12-31T20:00:00Z')), '2027-01-01');
});

test('every rank and title that can be sent has a name, and nothing else does', () => {
  assert.deepEqual(ranks.map(({ key }) => key), rankKeySchema.options);
  // All but the secret one, whose name is only in .env.
  assert.deepEqual([...titles.map(({ key }) => key), 'secret'], titleKeySchema.options);
  assert.equal(ranks[0]?.from, 1);
  assert.ok(ranks.every(({ from }, index) => index === 0 || from > (ranks[index - 1]?.from ?? 0)));
});
