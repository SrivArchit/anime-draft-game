// Emoji reactions over real connections. The harness checks that every reaction holds
// only who sent which emoji, and checks every message for ratings and weights as usual.

import assert from 'node:assert/strict';
import { reactions } from '../../src/config/game.ts';
import { codeOf, done, lastState, makeRoom, playAllPicks, voteToTheEnd, type Player } from './players.ts';
import { socketTest } from './socketTest.ts';

const send = ({ client }: Player, emoji: string) => client.ask('send_reaction', { emoji });

async function flushAll(players: Player[]): Promise<void> {
  for (const { client } of players) if (client.isConnected()) await client.flush();
}

/** What each player has received since the start, as "who emoji". */
const seenBy = (player: Player, names: Map<string, string>) =>
  player.client.reactions().map(({ playerId, emoji }) => `${names.get(playerId) ?? '?'} ${emoji}`);

socketTest('reactions: everyone gets who sent which emoji, at most one every 2 seconds each, and nothing else changes', async (world) => {
  const { players, roomCode } = await makeRoom(world, 'Archit', 'Rin', 'Kabir');
  const [archit, rin] = players as [Player, Player, Player];
  const names = new Map(players.map(({ session, state }) => [session.playerId, state.players.find(({ playerId }) => playerId === session.playerId)?.username ?? '']));

  // Not in the lobby.
  assert.equal(codeOf(await send(archit, '😂')), 'GAME_NOT_ACTIVE');

  assert.deepEqual(await archit.client.ask('start_game'), done);
  await flushAll(players);
  const statesBefore = players.map(({ client }) => client.states().length);
  const savedBefore = JSON.stringify(world.findSaved(roomCode));

  assert.deepEqual(await send(archit, '😂'), done);
  // Each player has their own 2 seconds.
  assert.deepEqual(await send(rin, '🔥'), done);
  assert.equal(codeOf(await send(archit, '😱')), 'RATE_LIMITED');
  world.clock.advance(reactions.gapMs - 1);
  assert.equal(codeOf(await send(archit, '😱')), 'RATE_LIMITED');
  world.clock.advance(1);
  assert.deepEqual(await send(archit, '😱'), done);

  // Only the six, and only the emoji itself.
  for (const emoji of ['🙂', 'lol', '😂😂', ' 😂', 'x'.repeat(17), '']) {
    world.clock.advance(reactions.gapMs);
    assert.equal(codeOf(await send(archit, emoji)), 'INVALID_PAYLOAD', JSON.stringify(emoji));
  }
  assert.equal(codeOf(await archit.client.ask('send_reaction', { emoji: '😂', name: 'Archit' })), 'INVALID_PAYLOAD');
  assert.equal(codeOf(await archit.client.ask('send_reaction', { emoji: 5 })), 'INVALID_PAYLOAD');

  await flushAll(players);
  for (const player of players) assert.deepEqual(seenBy(player, names), ['Archit 😂', 'Rin 🔥', 'Archit 😱']);
  // A reaction changes no room_state and nothing saved.
  assert.deepEqual(players.map(({ client }) => client.states().length), statesBefore);
  assert.equal(JSON.stringify(world.findSaved(roomCode)), savedBefore);

  // During the vote and on the results too.
  await playAllPicks(world, players);
  assert.equal(lastState(archit).status, 'voting');
  world.clock.advance(reactions.gapMs);
  assert.deepEqual(await send(rin, '👏'), done);
  await voteToTheEnd(world, players);
  assert.equal(lastState(archit).status, 'finished');
  world.clock.advance(reactions.gapMs);
  assert.deepEqual(await send(rin, '😭'), done);
  await flushAll(players);
  assert.deepEqual(seenBy(archit, names).slice(-2), ['Rin 👏', 'Rin 😭']);
});

socketTest('reactions: during a Clash, only to the same room, and not from a player who left', async (world) => {
  const first = await makeRoom(world, 'Archit', 'Rin');
  const other = await makeRoom(world, 'Mei', 'Kabir');
  const [archit, rin] = first.players as [Player, Player];
  assert.deepEqual(await archit.client.ask('update_lobby_settings', { howToWin: 'clash' }), done);
  assert.deepEqual(await archit.client.ask('start_game'), done);
  assert.deepEqual(await other.host.client.ask('start_game'), done);
  await playAllPicks(world, first.players);
  assert.equal(lastState(archit).status, 'clash');

  assert.deepEqual(await send(rin, '💀'), done);
  await flushAll([...first.players, ...other.players]);
  assert.deepEqual(archit.client.reactions(), [{ playerId: rin.session.playerId, emoji: '💀' }]);
  for (const player of other.players) assert.deepEqual(player.client.reactions(), [], 'another room got it');

  // Leaving the results page: that connection is out of the room.
  world.clock.advance(reactions.gapMs);
  assert.deepEqual(await rin.client.ask('skip_clash'), done);
  assert.deepEqual(await archit.client.ask('skip_clash'), done);
  assert.equal(lastState(archit).status, 'finished');
  assert.deepEqual(await rin.client.ask('leave_room'), done);
  assert.equal(codeOf(await send(rin, '😂')), 'NOT_IN_ROOM');

  // A player who forfeited by leaving a match can't either.
  const [mei, kabir] = other.players as [Player, Player];
  assert.deepEqual(await kabir.client.ask('leave_room'), done);
  assert.equal(codeOf(await send(kabir, '😂')), 'NOT_IN_ROOM');
  assert.deepEqual(await send(mei, '😂'), done);
});
