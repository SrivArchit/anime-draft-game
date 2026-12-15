import assert from 'node:assert/strict';
import { test } from 'node:test';
import { disconnectPlayer, expireGrace, leaveMatch, reconnectPlayer } from '../../src/domain/connection.ts';
import { findPlayer } from '../../src/domain/match.ts';
import { currentTurn, first, graceMs, makeMatch, pick, pickAll, startTime, timeOut, turnMs } from './helpers.ts';

test('the turn pauses when its player drops, and continues with the time that was left', () => {
  const match = makeMatch(2);
  disconnectPlayer(match, 'a', startTime + 4_000);
  assert.equal(findPlayer(match, 'a').connection, 'reconnecting');
  assert.equal(findPlayer(match, 'a').graceEndsAt, startTime + 4_000 + graceMs);
  assert.equal(currentTurn(match).deadlineAt, null);
  assert.equal(currentTurn(match).pausedRemainingMs, turnMs - 4_000);

  // A timer set before the pause has the right turnId, but must not end the turn.
  assert.deepEqual(timeOut(match, startTime + turnMs), { ok: false, code: 'TURN_NOT_DUE' });

  reconnectPlayer(match, 'a', startTime + 9_000);
  assert.equal(findPlayer(match, 'a').graceEndsAt, null);
  assert.equal(currentTurn(match).deadlineAt, startTime + 9_000 + turnMs - 4_000);
  assert.deepEqual(timeOut(match, startTime + turnMs), { ok: false, code: 'TURN_NOT_DUE' });
});

test('a turn pauses only once', () => {
  const match = makeMatch(2);
  disconnectPlayer(match, 'a', startTime + 1_000);
  reconnectPlayer(match, 'a', startTime + 2_000);
  const { deadlineAt } = currentTurn(match);
  assert.ok(deadlineAt);

  disconnectPlayer(match, 'a', startTime + 3_000);
  assert.equal(currentTurn(match).deadlineAt, deadlineAt);
  assert.deepEqual(timeOut(match, deadlineAt), { ok: true, changed: true });
});

test('when a waiting player drops, the current turn carries on', () => {
  const match = makeMatch(3);
  disconnectPlayer(match, 'b', startTime);
  assert.equal(currentTurn(match).playerId, 'a');
  assert.equal(currentTurn(match).deadlineAt, startTime + turnMs);

  expireGrace(match, 'b', startTime + graceMs, first);
  assert.equal(findPlayer(match, 'b').status, 'forfeited');
  assert.equal(currentTurn(match).turnId, 1);
});

test('a turn that reaches a reconnecting player starts paused, and that uses its pause', () => {
  const match = makeMatch(2);
  disconnectPlayer(match, 'b', startTime);
  pick(match, 'strength', startTime + 1_000);
  assert.equal(currentTurn(match).playerId, 'b');
  assert.equal(currentTurn(match).deadlineAt, null);
  assert.equal(currentTurn(match).pausedRemainingMs, turnMs);

  reconnectPlayer(match, 'b', startTime + 5_000);
  disconnectPlayer(match, 'b', startTime + 6_000);
  assert.equal(currentTurn(match).deadlineAt, startTime + 5_000 + turnMs);
});

test('when the 10 seconds run out on their turn, the turn ends with no pick', () => {
  const match = makeMatch(3);
  disconnectPlayer(match, 'a', startTime);
  assert.deepEqual(expireGrace(match, 'a', startTime + graceMs, first), { ok: true, changed: true });
  assert.equal(findPlayer(match, 'a').status, 'forfeited');
  assert.equal(findPlayer(match, 'a').forfeitedAt, startTime + graceMs);
  assert.equal(match.selections.length, 0);
  assert.equal(currentTurn(match).playerId, 'b');
  assert.equal(currentTurn(match).turnId, 2);
  assert.deepEqual(reconnectPlayer(match, 'a', startTime + graceMs), { ok: false, code: 'FORFEITED' });
});

test('an old grace timer never forfeits a player who returned', () => {
  const match = makeMatch(2);
  disconnectPlayer(match, 'a', startTime);
  reconnectPlayer(match, 'a', startTime + 5_000);
  assert.deepEqual(expireGrace(match, 'a', startTime + graceMs, first), { ok: true, changed: false });

  // They drop again, so the old timer now finds a newer countdown.
  disconnectPlayer(match, 'a', startTime + 6_000);
  assert.deepEqual(expireGrace(match, 'a', startTime + graceMs, first), { ok: false, code: 'GRACE_NOT_OVER' });
  assert.equal(findPlayer(match, 'a').status, 'active');
});

test('repeated disconnects and reconnects change nothing', () => {
  const match = makeMatch(2);
  assert.deepEqual(reconnectPlayer(match, 'a', startTime), { ok: true, changed: false });
  disconnectPlayer(match, 'a', startTime);
  assert.deepEqual(disconnectPlayer(match, 'a', startTime + 5_000), { ok: true, changed: false });
  assert.equal(findPlayer(match, 'a').graceEndsAt, startTime + graceMs);
});

test('leaving forfeits at once, and the last player left wins by walkover', () => {
  const match = makeMatch(3);
  leaveMatch(match, 'a', startTime, first);
  assert.equal(findPlayer(match, 'a').status, 'forfeited');
  assert.equal(match.status, 'in_progress');

  leaveMatch(match, 'c', startTime, first);
  assert.equal(match.status, 'finished');
  assert.equal(match.turn, null);
  assert.equal(match.results?.endReason, 'walkover');
  assert.deepEqual(match.results?.winnerIds, ['b']);
});

test('a lone player who is reconnecting wins only if they return', () => {
  const start = () => {
    const match = makeMatch(2);
    disconnectPlayer(match, 'b', startTime);
    leaveMatch(match, 'a', startTime + 1_000, first);
    assert.equal(match.status, 'in_progress');
    return match;
  };

  const returned = start();
  reconnectPlayer(returned, 'b', startTime + 2_000);
  assert.equal(returned.results?.endReason, 'walkover');
  assert.deepEqual(returned.results?.winnerIds, ['b']);

  const lost = start();
  expireGrace(lost, 'b', startTime + graceMs, first);
  assert.equal(lost.status, 'abandoned');
  assert.equal(lost.results?.endReason, 'abandoned');
  assert.deepEqual(lost.results?.winnerIds, []);
});

test('a player with a full profile keeps their place if they drop or leave', () => {
  for (const goAway of [disconnectPlayer, leaveMatch]) {
    const match = makeMatch(2);
    pickAll(match, 'strength', 'strength', 'speed', 'speed', 'iq'); // a is full, b needs iq
    goAway(match, 'a', startTime, first);
    assert.equal(findPlayer(match, 'a').status, 'active');
    assert.equal(findPlayer(match, 'a').connection, 'offline');
    assert.equal(findPlayer(match, 'a').graceEndsAt, null);

    pickAll(match, 'iq');
    assert.equal(match.results?.endReason, 'completed');
    assert.deepEqual(match.results?.winnerIds, ['a', 'b']);
  }
});

test('a lone player who is offline with a full profile wins at once', () => {
  const match = makeMatch(2);
  pickAll(match, 'strength', 'strength', 'speed', 'speed', 'iq');
  disconnectPlayer(match, 'a', startTime);
  leaveMatch(match, 'b', startTime, first);
  assert.equal(match.results?.endReason, 'walkover');
  assert.deepEqual(match.results?.winnerIds, ['a']);
});

test('an auto-pick that fills a reconnecting player cancels their countdown', () => {
  const match = makeMatch(2);
  pickAll(match, 'strength', 'strength', 'speed', 'speed'); // a needs iq
  disconnectPlayer(match, 'a', startTime);
  reconnectPlayer(match, 'a', startTime);
  const { deadlineAt } = currentTurn(match);
  assert.ok(deadlineAt);
  disconnectPlayer(match, 'a', deadlineAt - 1_000); // the pause is used, so the clock keeps running

  timeOut(match, deadlineAt);
  assert.equal(findPlayer(match, 'a').connection, 'offline');
  assert.deepEqual(expireGrace(match, 'a', deadlineAt + graceMs, first), { ok: true, changed: false });
  assert.equal(findPlayer(match, 'a').status, 'active');
});

test('nobody forfeits once the match is over', () => {
  const match = makeMatch(2);
  pickAll(match, 'strength', 'strength', 'speed', 'speed', 'iq', 'iq');
  const results = structuredClone(match.results);

  leaveMatch(match, 'a', startTime, first);
  disconnectPlayer(match, 'b', startTime);
  reconnectPlayer(match, 'b', startTime);
  assert.equal(findPlayer(match, 'a').status, 'active');
  assert.equal(findPlayer(match, 'b').connection, 'connected');
  assert.deepEqual(match.results, results);
});
