import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leaveMatch } from '../../src/domain/connection.ts';
import { completeTurn, startMatch } from '../../src/domain/turns.ts';
import {
  attributes,
  currentCard,
  currentTurn,
  first,
  makeCharacter,
  makeMatch,
  pick,
  pickAll,
  sequence,
  startTime,
  timeOut,
  turnMs,
} from './helpers.ts';

test('a match starts with the lowest seat, whatever order the players arrive in', () => {
  const players = [
    { playerId: 'late', seat: 2 },
    { playerId: 'host', seat: 0 },
  ];
  const pool = [makeCharacter('hero', 60, 50, 40)];
  const match = startMatch({ players, attributes, pool, turnSeconds: 10 }, startTime, first);

  assert.equal(match.status, 'in_progress');
  assert.equal(currentTurn(match).playerId, 'host');
  assert.equal(currentTurn(match).turnId, 1);
  assert.equal(currentTurn(match).deadlineAt, startTime + 11_500);
});

test('a match cannot start with one player, no characters or a missing rating', () => {
  const pool = [makeCharacter('hero', 60, 50, 40)];
  const players = [
    { playerId: 'a', seat: 0 },
    { playerId: 'b', seat: 1 },
  ];
  const setup = { players, attributes, pool, turnSeconds: 10 };
  const unrated = { ...makeCharacter('unrated', 0, 0, 0), ratings: { strength: 10 } };

  assert.throws(() => startMatch({ ...setup, players: players.slice(0, 1) }, startTime, first), /2 players/);
  assert.throws(() => startMatch({ ...setup, pool: [] }, startTime, first), /one character/);
  assert.throws(() => startMatch({ ...setup, pool: [unrated] }, startTime, first), /no rating for speed/);
});

test('players take turns in seat order, and the turnId goes up by one', () => {
  const match = makeMatch(3);
  const order: string[] = [];
  for (const key of ['strength', 'strength', 'strength', 'speed']) {
    order.push(`${currentTurn(match).turnId}${currentTurn(match).playerId}`);
    pickAll(match, key);
  }
  assert.deepEqual(order, ['1a', '2b', '3c', '4a']);
});

test('a pick records the character, the rating and the source', () => {
  const match = makeMatch(2);
  pick(match, 'speed', startTime + 500);
  assert.deepEqual(match.selections, [
    {
      turnId: 1,
      playerId: 'a',
      attributeKey: 'speed',
      character: { characterId: 'hero', name: 'HERO', title: 'The Tester', anime: 'Test Anime', imageUrl: 'https://example.com/hero.png' },
      source: 'manual',
      rating: 50,
      ratingVersion: 1,
      pickedAt: startTime + 500,
    },
  ]);
});

test('each turn deals the next character from the deck, and a used-up deck is shuffled again', () => {
  const pool = ['one', 'two', 'three'].map((slug) => makeCharacter(slug, 1, 1, 1));
  // The random numbers 2 and 1 shuffle the first deck into three, one, two.
  const match = makeMatch(2, { pool, randomInt: sequence(2, 1) });
  assert.deepEqual(match.deck, ['one', 'two']);
  const dealt: string[] = [];
  for (const key of ['strength', 'strength', 'speed', 'speed', 'iq', 'iq']) {
    dealt.push(currentCard(match).slug);
    pick(match, key);
  }
  // In a group of 3, the second deck doesn't start with the last one dealt, which was two.
  assert.deepEqual(dealt, ['three', 'one', 'two', 'one', 'three', 'two']);
  assert.deepEqual(match.recentlyDealt, ['one', 'two', 'one', 'three', 'two'], 'the last 5');
});

test('a pick takes no random numbers until the deck runs out', () => {
  const pool = ['one', 'two', 'three'].map((slug) => makeCharacter(slug, 1, 1, 1));
  const match = makeMatch(2, { pool });
  const broken = () => assert.fail('no random number was needed');
  pick(match, 'strength', startTime, broken);
  pick(match, 'strength', startTime, broken);
  assert.throws(() => pick(match, 'speed', startTime, broken), /no random number was needed/);
});

test('a forfeited player is skipped', () => {
  const match = makeMatch(3);
  leaveMatch(match, 'b', startTime, first);
  pickAll(match, 'strength');
  assert.equal(currentTurn(match).playerId, 'c');
  pickAll(match, 'strength');
  assert.equal(currentTurn(match).playerId, 'a');
});

test('a full player is skipped', () => {
  const match = makeMatch(3);
  pickAll(match, 'strength', 'strength', 'strength', 'speed', 'speed', 'speed');
  // Normal play fills everyone in the same round, so give player b their last pick early.
  const earlier = match.selections.find(({ playerId }) => playerId === 'b');
  assert.ok(earlier);
  match.selections.push({ ...earlier, attributeKey: 'iq' });

  pickAll(match, 'iq');
  assert.equal(currentTurn(match).playerId, 'c');
});

test('every wrong pick gets its own error and changes nothing', () => {
  const match = makeMatch(2);
  pickAll(match, 'strength', 'strength'); // now it is turn 3, player a
  const before = structuredClone(match);
  const send = (turnId: number, playerId: string, attributeKey: string) =>
    completeTurn(match, { source: 'manual', turnId, playerId, attributeKey }, startTime, first);

  assert.deepEqual(send(1, 'a', 'speed'), { ok: false, code: 'TURN_ENDED' });
  assert.deepEqual(send(4, 'a', 'speed'), { ok: false, code: 'TURN_ENDED' });
  assert.deepEqual(send(3, 'b', 'speed'), { ok: false, code: 'NOT_YOUR_TURN' });
  assert.deepEqual(send(3, 'a', 'luck'), { ok: false, code: 'UNKNOWN_ATTRIBUTE' });
  assert.deepEqual(send(3, 'a', 'strength'), { ok: false, code: 'ATTRIBUTE_FILLED' });
  assert.deepEqual(match, before);
});

test('a repeated pick is harmless', () => {
  const match = makeMatch(2);
  const request = { source: 'manual', turnId: 1, playerId: 'a', attributeKey: 'speed' } as const;
  assert.deepEqual(completeTurn(match, request, startTime, first), { ok: true, changed: true });
  assert.deepEqual(completeTurn(match, request, startTime, first), { ok: true, changed: false });
  assert.equal(match.selections.length, 1);
  assert.equal(currentTurn(match).turnId, 2);
});

test('repeating the last pick of the match is harmless, but a new pick is refused', () => {
  const match = makeMatch(2);
  pickAll(match, 'strength', 'strength', 'speed', 'speed', 'iq', 'iq');
  assert.equal(match.status, 'finished');

  const last = { source: 'manual', turnId: 6, playerId: 'b', attributeKey: 'iq' } as const;
  assert.deepEqual(completeTurn(match, last, startTime, first), { ok: true, changed: false });
  assert.deepEqual(completeTurn(match, { ...last, attributeKey: 'speed' }, startTime, first), {
    ok: false,
    code: 'GAME_NOT_ACTIVE',
  });
});

test('a timeout picks a random attribute from the unfilled ones only', () => {
  const match = makeMatch(2);
  pickAll(match, 'strength', 'strength'); // player a has speed and iq left

  const asked: number[] = [];
  const result = timeOut(match, startTime + turnMs, (max) => {
    asked.push(max);
    return max - 1;
  });
  assert.deepEqual(result, { ok: true, changed: true });
  assert.equal(asked[0], 2); // it chose between two attributes, not three
  assert.equal(match.selections.at(-1)?.attributeKey, 'iq');
  assert.equal(match.selections.at(-1)?.source, 'auto');
});

test('when a click and the timeout meet, only the first one counts', () => {
  const clickFirst = makeMatch(2);
  pick(clickFirst, 'speed', startTime + turnMs);
  const lateTimer = completeTurn(clickFirst, { source: 'auto', turnId: 1 }, startTime + turnMs, first);
  assert.deepEqual(lateTimer, { ok: false, code: 'TURN_ENDED' });
  assert.equal(clickFirst.selections.length, 1);

  const timerFirst = makeMatch(2);
  timeOut(timerFirst, startTime + turnMs); // picks strength
  const lateClick = { source: 'manual', turnId: 1, playerId: 'a', attributeKey: 'speed' } as const;
  assert.deepEqual(completeTurn(timerFirst, lateClick, startTime + turnMs, first), { ok: false, code: 'TURN_ENDED' });
  assert.equal(timerFirst.selections.length, 1);
});

test('a timer that fires early is refused', () => {
  const match = makeMatch(2);
  assert.deepEqual(timeOut(match, startTime + turnMs - 1), { ok: false, code: 'TURN_NOT_DUE' });
  assert.equal(match.selections.length, 0);
});
