// Rematches with real connections. The harness checks every message for ratings,
// weights, token hashes and the deck.

import assert from 'node:assert/strict';
import { codeOf, comeBack, done, drop, enter, finishMatch, firstOf, lastState, playerIn, playToTheEnd, type Player } from './players.ts';
import { socketTest } from './socketTest.ts';

const getReady = async ({ client }: Player, ready = true) => assert.deepEqual(await client.ask('set_rematch_ready', { ready }), done);

socketTest('two players play a rematch, and everyone sees who is ready as it happens', async (world) => {
  const { host, guests, players } = await finishMatch(world, 'Archit', 'Rin');
  const rin = firstOf(guests);
  const results = lastState(host).results;

  await getReady(rin);
  await host.client.flush();
  assert.deepEqual(lastState(host).rematch?.readyIds, [rin.session.playerId]);
  assert.deepEqual(lastState(host).results, results, 'the results stay on screen');

  await getReady(host);
  assert.deepEqual(await host.client.ask('start_rematch'), done);
  for (const player of players) await player.client.flush();
  for (const player of players) {
    const state = lastState(player);
    assert.deepEqual([state.status, state.matchNumber, state.rematch, state.selections], ['in_progress', 2, null, []]);
  }

  await playToTheEnd(world, players);
  const ended = lastState(rin);
  assert.deepEqual([ended.status, ended.matchNumber], ['finished', 2]);
  assert.deepEqual(ended.rematch?.readyIds, []);
});

socketTest('four players, one not ready: the rematch starts without them, and they keep their results', async (world) => {
  const { host, guests, players } = await finishMatch(world, 'Archit', 'Rin', 'Sora', 'Kai');
  const [rin, sora, kai] = guests;
  assert.ok(rin && sora && kai);
  await getReady(host);
  await getReady(rin);
  await getReady(kai);
  await sora.client.flush();
  const soraResults = lastState(sora);

  assert.deepEqual(await host.client.ask('start_rematch'), done);
  for (const player of players) await player.client.flush();
  assert.deepEqual(sora.client.endings(), [{ reason: 'REMATCH_STARTED' }]);
  // Sora got nothing about the new match, so their last state is still the results.
  assert.deepEqual(lastState(sora), soraResults);
  const state = lastState(host);
  assert.deepEqual(state.players.map(({ username }) => username), ['Archit', 'Rin', 'Kai']);
  assert.deepEqual(state.players.map(({ seat }) => seat), [0, 1, 2]);

  // The seat is free, and the old token no longer opens it.
  const returning = await world.connect(sora.session);
  await returning.flush();
  assert.deepEqual(returning.endings(), [{ reason: 'INVALID_SESSION' }]);
  // The same connection can make a new room.
  await enter(sora.client, 'create_room', { username: 'Sora' });
});

socketTest('Start pressed twice at once creates only one match', async (world) => {
  const { host, guests } = await finishMatch(world, 'Archit', 'Rin');
  await getReady(host);
  await getReady(firstOf(guests));
  const replies = await Promise.all([host.client.ask('start_rematch'), host.client.ask('start_rematch')]);
  assert.deepEqual(replies.map(codeOf).sort(), ['GAME_ALREADY_STARTED', undefined]);
  await host.client.flush();
  assert.equal(lastState(host).matchNumber, 2);
  const starts = host.client.states().filter(({ status, matchNumber }) => status === 'in_progress' && matchNumber === 2);
  assert.equal(new Set(starts.map(({ turn }) => turn?.turnId)).size, 1);
});

socketTest('a reload while ready keeps the player ready, with their seat held for 2 minutes', async (world) => {
  const { host, guests } = await finishMatch(world, 'Archit', 'Rin');
  const rin = firstOf(guests);
  await getReady(rin);
  await drop(world, rin);
  assert.deepEqual(
    [playerIn(world, rin.session)?.connection, playerIn(world, rin.session)?.graceRemainingMs],
    ['reconnecting', 120_000],
  );
  world.clock.advance(90_000);

  const back = await comeBack(world, rin.session);
  assert.deepEqual(back.state.rematch?.readyIds, [rin.session.playerId]);
  await getReady(host);
  assert.deepEqual(await host.client.ask('start_rematch'), done);
  await back.client.flush();
  assert.equal(lastState(back).matchNumber, 2);
});

socketTest('only the host may change the rematch settings, and everyone sees them', async (world) => {
  const { host, guests } = await finishMatch(world, 'Archit', 'Rin');
  const rin = firstOf(guests);
  assert.equal(codeOf(await rin.client.ask('update_lobby_settings', { turnSeconds: 20 })), 'NOT_HOST');
  assert.deepEqual(await host.client.ask('update_lobby_settings', { turnSeconds: 20, animeCategories: ['bleach'] }), done);
  await rin.client.flush();
  const state = lastState(rin);
  assert.deepEqual(state.rematch?.settings, { mode: 'normal', howToWin: 'highest-score', maxPlayers: 4, turnSeconds: 20, animeCategories: ['bleach'] });
  assert.equal(state.settings.turnSeconds, 15, 'the finished match keeps its own settings');
});
