// The rules of a Bid war's rounds: bids, ties, coins, the pick, placing at once, time
// running out, suggestions, the anime on the face-down card, and players who drop or leave.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bidWarSettings } from '../../src/config/game.ts';
import { completeStep, findHint, setBid, suggestChoice } from '../../src/domain/bidWar.ts';
import { disconnectPlayer, expireGrace, leaveMatch, reconnectPlayer, resumeAfterRestart } from '../../src/domain/connection.ts';
import { unfilledAttributes, type DraftCharacter, type Match, type Round } from '../../src/domain/match.ts';
import { completeTurn, startMatch } from '../../src/domain/turns.ts';
import type { RoundChoice } from '@anime-draft/shared';
import { attributes, first, graceMs, makeCharacter, sequence, startTime, turnMs } from './helpers.ts';

const done = { ok: true, changed: true };
const nothing = { ok: true, changed: false };
const refused = (code: string) => ({ ok: false, code });

const pool = Array.from({ length: 30 }, (_, index) => makeCharacter(`c${index}`, index, index, index));

/** a against b, or a and b against c and d. With `first`, a's side is the first one and a and c have round 1. */
function start(count: 2 | 4 = 2, characters: DraftCharacter[] = pool, recentlyDealt: string[] = []): Match {
  const players = ['a', 'b', 'c', 'd'].slice(0, count).map((playerId, seat) => ({ playerId, seat, team: count === 4 ? (seat < 2 ? (1 as const) : (2 as const)) : null }));
  return startMatch({ mode: 'bid-war', players, attributes, pool: characters, turnSeconds: 10, recentlyDealt }, startTime, first);
}

function roundOf(match: Match): Round {
  assert.ok(match.round, 'expected a round');
  return match.round;
}

const lock = (match: Match, playerId: string, choice: RoundChoice, now = startTime, randomInt = first) =>
  completeStep(match, { source: 'manual', stepId: roundOf(match).stepId, playerId, choice }, now, randomInt);
const bid = (match: Match, playerId: string, amount: number, randomInt = first) => lock(match, playerId, { step: 'bid', amount }, startTime, randomInt);
const pick = (match: Match, playerId: string, card: 'open' | 'face-down') => lock(match, playerId, { step: 'pick', card });
const place = (match: Match, playerId: string, attributeKey: string) => lock(match, playerId, { step: 'place', attributeKey });
const timeOut = (match: Match, now: number, randomInt = first) => completeStep(match, { source: 'auto', stepId: roundOf(match).stepId }, now, randomInt);
const coins = (match: Match) => roundOf(match).sides.map((side) => side.coins);

test('a round: the higher bid pays and picks, the other side gets the other card, and both are placed at once', () => {
  const match = start();
  const round = roundOf(match);
  const { open, faceDown } = round;
  assert.notEqual(open.slug, faceDown.slug);
  assert.deepEqual([match.turn, round.number, round.stepId, round.step, coins(match)], [null, 1, 1, 'bid', [100, 100]]);

  assert.deepEqual(bid(match, 'a', 30), done);
  assert.equal(round.step, 'bid', 'it waits for the other side');
  assert.deepEqual(bid(match, 'b', 31), done);
  assert.deepEqual([round.step, round.stepId, round.isTie, coins(match)], ['pick', 2, false, [100, 69]], 'only the higher bid pays');

  assert.deepEqual(pick(match, 'a', 'open'), refused('NOT_YOUR_TURN'));
  assert.deepEqual(pick(match, 'b', 'face-down'), done);
  assert.deepEqual([round.step, round.stepId, round.taken], ['place', 3, 'face-down']);

  assert.deepEqual(place(match, 'a', 'speed'), done);
  assert.equal(match.selections.length, 0, 'nothing is placed before both have chosen');
  assert.deepEqual(place(match, 'b', 'speed'), done);
  assert.deepEqual(
    match.selections.map(({ turnId, playerId, attributeKey, character, source }) => [turnId, playerId, attributeKey, character.characterId, source]),
    [
      [2, 'a', 'speed', open.slug, 'manual'],
      [1, 'b', 'speed', faceDown.slug, 'manual'],
    ],
  );
  assert.deepEqual([roundOf(match).number, roundOf(match).stepId, coins(match)], [2, 4, [100, 69]]);
});

test('equal bids are decided by a coin flip, and its winner pays', () => {
  for (const [flip, winner] of [[0, 'a'], [1, 'b']] as const) {
    const match = start();
    bid(match, 'a', 20);
    bid(match, 'b', 20, sequence(flip));
    const round = roundOf(match);
    assert.equal(round.isTie, true);
    assert.equal(round.sides[round.first ?? 0].playerId, winner);
    assert.deepEqual(coins(match), winner === 'a' ? [80, 100] : [100, 80]);
  }
});

test('a bid must be coins the side has, can change until it is locked in, and never after', () => {
  const match = start();
  const { stepId } = roundOf(match);
  const set = (playerId: string, amount: number, step = stepId) => setBid(match, { stepId: step, playerId, amount });
  assert.deepEqual(set('a', 101), refused('BID_TOO_HIGH'));
  assert.deepEqual(bid(match, 'a', 101), refused('BID_TOO_HIGH'));
  assert.deepEqual(set('a', 40), done);
  assert.deepEqual(set('a', 40), nothing);
  assert.deepEqual(set('a', 10), done);
  assert.deepEqual(set('a', 10, 9), refused('TURN_ENDED'));
  assert.deepEqual(set('x', 10), refused('NOT_YOUR_TURN'));
  assert.deepEqual(bid(match, 'a', 100), done, 'all in');
  assert.deepEqual(bid(match, 'a', 100), nothing, 'the same click twice');
  assert.deepEqual(bid(match, 'a', 5), refused('ALREADY_LOCKED'));
  assert.deepEqual(set('a', 5), refused('ALREADY_LOCKED'));
  assert.deepEqual(place(match, 'b', 'iq'), refused('TURN_ENDED'), 'not this step');
  assert.deepEqual(completeTurn(match, { source: 'manual', turnId: 1, playerId: 'b', attributeKey: 'iq' }, startTime, first), refused('GAME_NOT_ACTIVE'));

  bid(match, 'b', 0);
  assert.deepEqual(completeStep(match, { source: 'manual', stepId, playerId: 'a', choice: { step: 'bid', amount: 100 } }, startTime, first), nothing, 'also after the step');
  assert.deepEqual(completeStep(match, { source: 'manual', stepId, playerId: 'a', choice: { step: 'bid', amount: 3 } }, startTime, first), refused('TURN_ENDED'));
});

test('time runs out: the last amount set counts, or 0, and the card and the slot are random', () => {
  const match = start();
  setBid(match, { stepId: 1, playerId: 'b', amount: 7 });
  assert.deepEqual(timeOut(match, startTime + turnMs - 1), refused('TURN_NOT_DUE'));
  let now = startTime + turnMs;
  assert.deepEqual(timeOut(match, now), done);
  const round = roundOf(match);
  assert.deepEqual([round.sides.map((side) => side.bid), round.first], [[0, 7], 1]);

  now += turnMs;
  assert.deepEqual(timeOut(match, now, sequence(1)), done);
  assert.equal(round.taken, 'face-down');

  // a has placed in time. Only b gets a random slot, the last of three.
  assert.deepEqual(place(match, 'a', 'speed'), done);
  now += turnMs;
  assert.deepEqual(timeOut(match, now, sequence(2)), done);
  assert.deepEqual(match.selections.map(({ playerId, attributeKey, source }) => [playerId, attributeKey, source]), [['a', 'speed', 'manual'], ['b', 'iq', 'auto']]);
});

test('a side with no coins is locked in at 0, and with none on either side the round starts at the pick', () => {
  const match = start();
  bid(match, 'a', 100);
  bid(match, 'b', 40);
  pick(match, 'a', 'open');
  place(match, 'a', 'iq');
  place(match, 'b', 'iq');
  let round = roundOf(match);
  assert.deepEqual(round.sides.map(({ isDone }) => isDone), [true, false]);
  assert.deepEqual(setBid(match, { stepId: 4, playerId: 'a', amount: 0 }), refused('ALREADY_LOCKED'));
  assert.deepEqual(bid(match, 'b', 100), done);
  assert.deepEqual([round.step, round.sides[round.first ?? 0].playerId, coins(match)], ['pick', 'b', [0, 0]]);
  pick(match, 'b', 'open');
  place(match, 'a', 'speed');
  place(match, 'b', 'speed');
  round = roundOf(match);
  assert.deepEqual([round.number, round.step, round.stepId, round.isTie], [3, 'pick', 8, true], 'a flip decides');
});

/** Plays rounds in full until this one starts. */
function playUntil(match: Match, number: number): void {
  while (roundOf(match).number < number) {
    const { sides } = roundOf(match);
    for (const { playerId } of sides) bid(match, playerId, 1);
    pick(match, sides[roundOf(match).first ?? 0].playerId, 'open');
    for (const { playerId } of sides) assert.deepEqual(place(match, playerId, unfilledAttributes(match, playerId)[0]?.key ?? ''), done);
  }
}

test('the match remembers who ran out of coins, once, with the round and the whole team', () => {
  const match = start(4);
  bid(match, 'a', 60);
  bid(match, 'c', 100); // more than a's, so c pays
  assert.deepEqual(match.broke, [{ playerId: 'c', round: 1 }, { playerId: 'd', round: 1 }]);
  pick(match, 'c', 'open');
  place(match, 'a', 'iq');
  place(match, 'c', 'iq');
  bid(match, 'b', 99);
  assert.equal(match.broke.length, 2, 'one coin left is not nothing');
  pick(match, 'b', 'open');
  place(match, 'b', 'speed');
  place(match, 'd', 'speed');
  bid(match, 'a', 1);
  assert.deepEqual(match.broke.slice(2), [{ playerId: 'a', round: 3 }, { playerId: 'b', round: 3 }]);

  // Equal bids of 0 cost nothing, so nobody runs out by them.
  const quiet = start();
  bid(quiet, 'a', 0);
  bid(quiet, 'b', 0);
  assert.deepEqual(quiet.broke, []);
});

test('in the last round the server places both cards after a short look, and the match ends', () => {
  const match = start();
  playUntil(match, 3);
  bid(match, 'a', 5);
  bid(match, 'b', 0);
  pick(match, 'a', 'face-down');
  const round = roundOf(match);
  assert.deepEqual(round.sides.map(({ isDone, slot }) => [isDone, slot]), [[true, 'iq'], [true, 'iq']]);
  assert.equal(round.deadlineAt, startTime + bidWarSettings.lastLookMs);
  disconnectPlayer(match, 'a', startTime);
  assert.notEqual(round.deadlineAt, null, 'there is nothing to wait for');
  assert.deepEqual(timeOut(match, round.deadlineAt ?? 0), done);
  assert.deepEqual([match.status, match.round, match.results?.endReason], ['finished', null, 'completed']);
  assert.deepEqual(match.selections.slice(-2).map(({ source }) => source), ['manual', 'manual'], 'nobody was too slow');
  assert.equal(new Set(match.selections.map(({ character }) => character.characterId)).size, 6, 'every card is a different character');
  assert.equal(new Set(match.selections.map(({ turnId }) => turnId)).size, 6);
});

test('in a team the two share the coins and take turns by round', () => {
  const match = start(4);
  const names = () => roundOf(match).sides.map(({ playerId }) => playerId);
  assert.deepEqual(names(), ['a', 'c']);
  assert.deepEqual(bid(match, 'b', 5), refused('NOT_YOUR_TURN'));
  playUntil(match, 2);
  assert.deepEqual(names(), ['b', 'd']);
  assert.deepEqual(coins(match), [99, 100]);
  playUntil(match, 3);
  assert.deepEqual(names(), ['a', 'c']);
});

test('a teammate suggests. Time running out uses a suggested card and slot, but never a suggested bid', () => {
  const match = start(4);
  const suggest = (playerId: string, choice: RoundChoice | null) => suggestChoice(match, { stepId: roundOf(match).stepId, playerId, choice });
  assert.deepEqual(suggest('a', { step: 'bid', amount: 5 }), refused('NOT_TEAMMATE'));
  assert.deepEqual(suggest('b', { step: 'pick', card: 'open' }), refused('TURN_ENDED'));
  assert.deepEqual(suggest('b', { step: 'bid', amount: 101 }), refused('BID_TOO_HIGH'));
  assert.deepEqual(suggest('b', null), nothing);
  assert.deepEqual(suggest('b', { step: 'bid', amount: 50 }), done);
  assert.deepEqual(suggest('b', { step: 'bid', amount: 50 }), nothing);
  bid(match, 'c', 0);
  assert.deepEqual(suggest('d', { step: 'bid', amount: 1 }), refused('ALREADY_LOCKED'));
  let now = startTime + turnMs;
  timeOut(match, now);
  const round = roundOf(match);
  assert.deepEqual([round.sides[0].bid, coins(match), round.sides[0].suggestion], [0, [100, 100], null]);

  assert.deepEqual(suggest('d', { step: 'pick', card: 'face-down' }), refused('NOT_YOUR_TURN'), 'their side doesn’t pick first');
  assert.deepEqual(suggest('b', { step: 'pick', card: 'face-down' }), done);
  now += turnMs;
  timeOut(match, now, first);
  assert.equal(round.taken, 'face-down');

  assert.deepEqual(suggest('b', { step: 'place', attributeKey: 'nose' }), refused('UNKNOWN_ATTRIBUTE'));
  assert.deepEqual(suggest('b', { step: 'place', attributeKey: 'iq' }), done);
  assert.deepEqual(suggest('d', { step: 'place', attributeKey: 'speed' }), done);
  assert.deepEqual(suggest('d', null), done);
  timeOut(match, now + turnMs, first);
  assert.deepEqual(match.selections.map(({ playerId, attributeKey }) => [playerId, attributeKey]), [['a', 'iq'], ['c', 'strength']]);

  assert.deepEqual(suggestChoice(start(2), { stepId: 1, playerId: 'b', choice: { step: 'bid', amount: 1 } }), refused('NOT_TEAMMATE'));
});

test('the clock stops while a step waits for someone who is away, once for each side', () => {
  const match = start();
  const round = roundOf(match);
  let now = startTime + 2_000;
  disconnectPlayer(match, 'a', now);
  assert.deepEqual([round.deadlineAt, round.pausedRemainingMs], [null, turnMs - 2_000]);
  assert.deepEqual(bid(match, 'b', 5), done, 'the other side can still lock in');
  now += 3_000;
  reconnectPlayer(match, 'a', now);
  assert.equal(round.deadlineAt, now + turnMs - 2_000);
  disconnectPlayer(match, 'a', now + 1_000);
  assert.equal(round.deadlineAt, now + turnMs - 2_000, 'only once in a step');

  // Both are away: the clock waits for the last of them.
  const other = start();
  const both = roundOf(other);
  disconnectPlayer(other, 'a', startTime);
  disconnectPlayer(other, 'b', startTime + 1_000);
  reconnectPlayer(other, 'a', startTime + 2_000);
  assert.equal(both.deadlineAt, null);
  reconnectPlayer(other, 'b', startTime + 3_000);
  assert.equal(both.deadlineAt, startTime + 3_000 + turnMs);

  // Someone who has locked in isn't waited for.
  const third = start();
  bid(third, 'a', 1);
  disconnectPlayer(third, 'a', startTime);
  assert.notEqual(roundOf(third).deadlineAt, null);
  // The next step does wait for them, from its start.
  bid(third, 'b', 0);
  assert.deepEqual([roundOf(third).step, roundOf(third).deadlineAt, roundOf(third).pausedRemainingMs], ['pick', null, turnMs]);
});

test('a player who forfeits loses 1 against 1, and in a team their teammate takes over with the full time', () => {
  const duel = start();
  disconnectPlayer(duel, 'a', startTime);
  expireGrace(duel, 'a', startTime + graceMs, first);
  assert.deepEqual([duel.status, duel.round, duel.results?.endReason, duel.results?.winnerIds], ['finished', null, 'walkover', ['b']]);

  const match = start(4);
  setBid(match, { stepId: 1, playerId: 'a', amount: 12 });
  suggestChoice(match, { stepId: 1, playerId: 'b', choice: { step: 'bid', amount: 50 } });
  const now = startTime + 5_000;
  leaveMatch(match, 'a', now, first);
  const round = roundOf(match);
  assert.deepEqual([round.sides[0].playerId, round.sides[0].bid, round.sides[0].suggestion], ['b', 12, null], 'the amount is the team’s');
  assert.equal(round.deadlineAt, now + turnMs);
  playUntil(match, 3);
  assert.deepEqual(roundOf(match).sides.map(({ playerId }) => playerId), ['b', 'c'], 'b has every round now');

  // One who has already locked in takes nothing back, and gets no new time.
  bid(match, 'c', 9);
  const { deadlineAt } = roundOf(match);
  leaveMatch(match, 'c', now, first);
  assert.deepEqual([roundOf(match).sides[1].playerId, roundOf(match).sides[1].bid, roundOf(match).sides[1].isDone], ['d', 9, true]);
  assert.equal(roundOf(match).deadlineAt, deadlineAt);
  leaveMatch(match, 'd', now, first);
  assert.deepEqual([match.status, match.results?.endReason], ['finished', 'walkover']);
});

test('after a restart the step waits, keeps what was set, and starts again with its full time', () => {
  const match = start();
  setBid(match, { stepId: 1, playerId: 'a', amount: 33 });
  bid(match, 'b', 5);
  resumeAfterRestart(match, startTime);
  const round = roundOf(match);
  assert.equal(round.deadlineAt, null);
  reconnectPlayer(match, 'b', startTime + 1_000);
  assert.equal(round.deadlineAt, null, 'it waits for a, who hasn’t locked in');
  reconnectPlayer(match, 'a', startTime + 2_000);
  assert.equal(round.deadlineAt, startTime + 2_000 + turnMs);
  assert.deepEqual(round.sides.map((side) => [side.bid, side.isDone]), [[33, false], [5, true]]);
});

// --- The anime on the face-down card ----------------------------------------------

/** What the card says in a later round, given how many characters of each anime haven't appeared yet. */
function hintFor(anime: string, unseen: Record<string, number>): string | null {
  const characters = Object.entries(unseen).flatMap(([name, count]) => Array.from({ length: count }, (_, index) => ({ ...makeCharacter(`${name}${index}`, 1, 1, 1), anime: name })));
  const faceDown = characters.find((character) => character.anime === anime);
  assert.ok(faceDown);
  const appeared = Array.from({ length: 9 }, (_, index) => ({ ...makeCharacter(`gone${index}`, 1, 1, 1), anime }));
  const deck = characters.map(({ slug }) => slug).filter((slug) => slug !== faceDown.slug);
  return findHint({ ...start(), pool: [...characters, ...appeared], deck }, faceDown, 3);
}

test('the face-down card names its anime only while it could be 5 or more characters', () => {
  assert.equal(hintFor('X', { X: 5, Y: 20 }), 'X', 'characters that have appeared don’t count');
  assert.equal(hintFor('X', { X: 4, Y: 20, Z: 3 }), null);
  assert.equal(hintFor('Y', { X: 4, Y: 20, Z: 3 }), 'Y');
  // "?" for X alone would say that it is the only X left, so the next smallest joins it.
  assert.equal(hintFor('X', { X: 1, Y: 20, Z: 8 }), null);
  assert.equal(hintFor('Z', { X: 1, Y: 20, Z: 8 }), null);
  assert.equal(hintFor('Y', { X: 1, Y: 20, Z: 8 }), 'Y');
});

test('in the first rounds of a rematch, characters that the deck keeps away from its start don’t count', () => {
  // The face-down cards are x0, x1 and x2. The deck stays in this order, because `first` shuffles nothing.
  const of = (anime: string, count: number) => Array.from({ length: count }, (_, index) => ({ ...makeCharacter(`${anime}${index}`, 1, 1, 1), anime }));
  const [xs, ys] = [of('x', 8), of('y', 30)];
  const characters = ys.flatMap((y, index) => [y, ...xs.slice(index, index + 1)]);
  const hintsAfter = (recentlyDealt: string[]) => {
    const match = start(2, characters, recentlyDealt);
    return [1, 2, 3].map((number) => {
      playUntil(match, number);
      const { faceDown, hint } = roundOf(match);
      assert.equal(faceDown.slug, `x${number - 1}`);
      return hint;
    });
  };
  assert.deepEqual(hintsAfter([]), ['x', 'x', 'x'], 'a first match keeps nothing away');
  // The match before ended with four of the x. So only x0 to x3 can be the first card, which
  // is too few. The deck's first 5 cards end before the face-down card of round 3.
  assert.deepEqual(hintsAfter(['x4', 'x5', 'x6', 'x7', 'y29']), [null, null, 'x']);
  // Only the last 5 are kept away, however many more the match remembers.
  assert.deepEqual(hintsAfter(['x3', 'x4', 'x5', 'x6', 'x7', 'y25', 'y26', 'y27', 'y28', 'y29']), ['x', 'x', 'x']);
});
