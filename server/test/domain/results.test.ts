import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leaveMatch } from '../../src/domain/connection.ts';
import type { DraftCharacter, Match } from '../../src/domain/match.ts';
import { startMatch } from '../../src/domain/turns.ts';
import { attributes, currentTurn, first, makeCharacter, makeMatch, pick, sequence, startTime } from './helpers.ts';

const keys = ['strength', 'speed', 'iq'];

/** Everyone picks strength, then speed, then iq, always from their own character in the pool. */
function playWithOwnCharacter(pool: DraftCharacter[]): Match {
  const match = makeMatch(pool.length, { pool });
  for (const [round, key] of keys.entries()) {
    for (const seat of pool.keys()) {
      const isLastSeat = seat === pool.length - 1;
      assert.equal(currentTurn(match).character, pool[seat]);
      pick(match, key, startTime, sequence(isLastSeat ? 0 : seat + 1));
      assert.equal(match.turn === null, isLastSeat && round === keys.length - 1);
    }
  }
  return match;
}

test('the score is the sum of rating times weight, and the highest wins', () => {
  const { results } = playWithOwnCharacter([makeCharacter('low', 10, 20, 30), makeCharacter('high', 90, 80, 70)]);
  assert.equal(results?.endReason, 'completed');
  assert.deepEqual(results?.winnerIds, ['b']);
  assert.deepEqual(
    results?.ranking.map(({ playerId, rank, score }) => [playerId, rank, score]),
    [
      ['b', 1, 90 * 50 + 80 * 30 + 70 * 20],
      ['a', 2, 10 * 50 + 20 * 30 + 30 * 20],
    ],
  );
});

test('equal scores from different ratings are a draw, and the next rank is skipped', () => {
  // 60*50 + 50*30 + 50*20 and 50*50 + 60*30 + 60*20 are both 5500.
  const { results } = playWithOwnCharacter([
    makeCharacter('weak', 1, 1, 1),
    makeCharacter('strong', 60, 50, 50),
    makeCharacter('quick', 50, 60, 60),
  ]);
  assert.deepEqual(results?.winnerIds, ['b', 'c']);
  assert.deepEqual(
    results?.ranking.map(({ playerId, rank, score }) => [playerId, rank, score]),
    [
      ['b', 1, 5500],
      ['c', 1, 5500],
      ['a', 3, 100],
    ],
  );
});

test('best and weakest pick compare with the pool average, not the raw rating', () => {
  // Pool averages: strength 90, speed 30, iq 50.
  const { results } = playWithOwnCharacter([makeCharacter('a', 88, 50, 50), makeCharacter('b', 92, 10, 50)]);
  // a: (88-90)*50 = -100, (50-30)*30 = 600, 0. Strength gives the most points, but speed is the best pick.
  const a = results?.ranking.find(({ playerId }) => playerId === 'a');
  assert.equal(a?.bestAttribute, 'speed');
  assert.equal(a?.weakestAttribute, 'strength');
});

test('tied best and weakest picks go to the attribute listed first', () => {
  // For player a, strength is (40*3 - 80)*50 = 2000 and iq is (66*3 - 98)*20 = 2000: a tie.
  // With averages of 80/3 and 98/3, rounding would make iq look slightly better.
  const match = playWithOwnCharacter([
    makeCharacter('a', 40, 50, 66),
    makeCharacter('b', 20, 50, 16),
    makeCharacter('c', 20, 50, 16),
  ]);
  assert.deepEqual(match.poolTotals, { strength: 80, speed: 150, iq: 98 });
  assert.equal(match.poolSize, 3);
  assert.ok((66 - 98 / 3) * 20 > (40 - 80 / 3) * 50);
  assert.equal(match.results?.ranking.find(({ playerId }) => playerId === 'a')?.bestAttribute, 'strength');

  // Everyone has the same character, so every pick is exactly average.
  const same = [makeCharacter('x', 70, 70, 70), makeCharacter('y', 70, 70, 70)];
  for (const entry of playWithOwnCharacter(same).results?.ranking ?? []) {
    assert.equal(entry.bestAttribute, 'strength');
    assert.equal(entry.weakestAttribute, 'strength');
  }
});

test('forfeited players come last, with no rank or score', () => {
  const match = makeMatch(3);
  pick(match, 'strength');
  leaveMatch(match, 'a', startTime, first);
  while (match.turn) pick(match, keys.find((key) => canPick(match, key)) ?? '');

  assert.equal(match.results?.endReason, 'completed');
  assert.deepEqual(match.results?.winnerIds, ['b', 'c']);
  assert.deepEqual(match.results?.ranking.at(-1), {
    playerId: 'a',
    rank: null,
    score: null,
    bestAttribute: null,
    weakestAttribute: null,
    roundsWon: null,
  });
});

test('a walkover winner has no score or pick labels, even with a full profile', () => {
  const match = makeMatch(2);
  for (const key of ['strength', 'strength', 'speed', 'speed', 'iq']) pick(match, key); // a is full
  leaveMatch(match, 'b', startTime, first);

  const nothing = { score: null, bestAttribute: null, weakestAttribute: null, roundsWon: null };
  assert.deepEqual(match.results, {
    endReason: 'walkover',
    winnerIds: ['a'],
    ranking: [
      { playerId: 'a', rank: 1, ...nothing },
      { playerId: 'b', rank: null, ...nothing },
    ],
    teams: null,
    rounds: null,
    luckOrSkill: null,
  });
});

test('changing a weight after the start does not change a live match', () => {
  const config = structuredClone(attributes);
  const players = [
    { playerId: 'a', seat: 0 },
    { playerId: 'b', seat: 1 },
  ];
  const pool = [makeCharacter('hero', 60, 50, 40)];
  const match = startMatch({ players, attributes: config, pool, turnSeconds: 10 }, startTime, first);
  for (const attribute of config) attribute.weight = 1;
  assert.deepEqual(match.attributes, attributes);
});

const canPick = (match: Match, key: string) =>
  !match.selections.some(({ playerId, attributeKey }) => playerId === match.turn?.playerId && attributeKey === key);
