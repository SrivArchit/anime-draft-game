import type { RoomState } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributes } from '../../src/config/game.ts';
import { everyoneLeft, everyoneReturned, hasSession, kill, pick, setUp, timeLimit, voteAll, waitFor, type Page } from './restartTest.ts';

/** What a restart may never change. */
const seatsOf = ({ players, hostId, settings }: RoomState) => ({
  hostId,
  settings,
  players: players.map(({ playerId, username, seat, status }) => ({ playerId, username, seat, status })),
});

test('a server killed during a turn brings back every seat, pick and character', timeLimit, async (t) => {
  const { start, open, makeMatch, untilSaved } = await setUp(t);
  const first = await start();
  const everyone = await makeMatch(first.port, 'Archit', 'Rin', 'Sora', 'Kai');
  const players = everyone.slice(0, 3);
  const [archit, rin, sora] = players;
  const kai = everyone[3];
  assert.ok(archit && rin && sora && kai);

  // Everyone picks once, Kai forfeits, and Archit picks again. Then it is Rin's turn.
  for (let picks = 0; picks < 4; picks += 1) await pick(everyone);
  const kaiSession = kai.session();
  assert.ok((await kai.ask('leave_room')).ok);
  await waitFor('Kai to forfeit', () => players.every((page) => page.state().players[3]?.status === 'forfeited'));
  await pick(players);
  const before = archit.state();
  assert.ok(before.turn);
  assert.equal(before.turn.playerId, rin.session().playerId);
  assert.equal(before.selections.length, 5);

  await untilSaved(players);
  await kill(first.child);
  await everyoneLeft(everyone);
  kai.socket.disconnect();
  rin.socket.disconnect(); // Rin's page comes back last
  const others = [archit, sora];
  const triesBefore = others.map((page) => page.failedTries());

  // Loading takes a second. Pages that try during it must not lose their session.
  const second = await start(first.port, { loadDelayMs: 1_000 });
  const countConnected = (page: Page) => page.state().players.filter((p) => p.connection === 'connected').length;
  await waitFor('two players to return', () =>
    others.every((page) => hasSession(page) && page.socket.connected && page.state().version > before.version && countConnected(page) === 2),
  );
  for (const [index, page] of others.entries()) {
    assert.ok(page.failedTries() > (triesBefore[index] ?? 0), 'expected this page to try while the port was closed');
  }

  // The turn waits for Rin, with full time and up to 60 seconds to return.
  const waiting = archit.state();
  assert.deepEqual([waiting.turn?.paused, waiting.turn?.remainingMs], [true, 20_000]);
  const graceLeft = waiting.players[1]?.graceRemainingMs ?? 0;
  assert.ok(graceLeft > 45_000 && graceLeft <= 60_000, `Rin has ${graceLeft} ms`);

  rin.socket.connect();
  await everyoneReturned(players);
  for (const page of players) {
    const after = page.state();
    assert.deepEqual(seatsOf(after), seatsOf(before));
    assert.deepEqual(after.selections, before.selections);
    assert.deepEqual(after.turn?.character, before.turn.character);
    assert.deepEqual([after.turn?.turnId, after.turn?.playerId], [before.turn.turnId, before.turn.playerId]);
    assert.deepEqual(after.turn?.availableAttributes, before.turn.availableAttributes);
    assert.ok((after.turn?.remainingMs ?? 0) > 18_000, 'the turn starts again with full time');
    assert.deepEqual(page.endings, [], 'nobody may get session_ended');
  }

  // The token is still the only way in, and Kai stays out.
  const late = open(second.port, kaiSession);
  await waitFor('the answer to Kai', () => late.endings.length > 0);
  assert.deepEqual(late.endings, [{ reason: 'FORFEITED' }]);
  const thief = open(second.port, { ...rin.session(), token: kaiSession.token });
  await waitFor('the answer to the thief', () => thief.endings.length > 0);
  assert.deepEqual(thief.endings, [{ reason: 'INVALID_SESSION' }]);

  // The match plays on to its results.
  while (archit.state().status === 'in_progress') await pick(players);
  await voteAll(players);
  const { results, selections } = archit.state();
  assert.equal(results?.endReason, 'completed');
  assert.equal(selections.length, 3 * attributes.length + 1);
  assert.equal(results?.ranking.length, 4);
});
