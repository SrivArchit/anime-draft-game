// "This feels wrong" with real connections. The harness checks every message,
// replies included, for ratings, weights, token hashes and the deck.

import assert from 'node:assert/strict';
import { codeOf, done, finishMatch, firstOf, lastState, makeRoom } from './players.ts';
import { socketTest, type World } from './socketTest.ts';

/** The saved flags without their time, which the fake clock decides. */
const savedFlags = ({ flags }: World) => flags.flags.map(({ flaggedAt, ...flag }) => flag);

socketTest('a player flags picks on any team, changes one, and takes one back. The reply only says it was saved', async (world) => {
  const { host, guests } = await finishMatch(world, 'Archit', 'Rin');
  const rin = firstOf(guests);
  const room = world.server.rooms.findRoom(host.session.roomCode)!;
  const gameId = room.gameId!;
  const { selections } = lastState(host);
  const mine = selections.find(({ playerId }) => playerId === host.session.playerId)!;
  const hers = selections.find(({ playerId }) => playerId === rin.session.playerId)!;
  const versionBefore = room.version;
  const messagesBefore = rin.client.messages.length;

  // The reply is exactly "saved": no rating, and nothing about one.
  assert.deepEqual(await host.client.ask('flag_pick', { turnId: hers.turnId, direction: 'worse' }), done);
  assert.deepEqual(await host.client.ask('flag_pick', { turnId: mine.turnId, direction: 'better' }), done);
  assert.deepEqual(await rin.client.ask('flag_pick', { turnId: hers.turnId, direction: 'better' }), done);
  // Without a Clash, a flag has nothing about one.
  const pickOf = ({ turnId, attributeKey, character }: typeof mine) => ({ characterId: character.characterId, attributeKey, gameId, turnId, clash: null });
  assert.deepEqual(savedFlags(world), [
    { ...pickOf(hers), direction: 'worse', seat: 0 },
    { ...pickOf(mine), direction: 'better', seat: 0 },
    { ...pickOf(hers), direction: 'better', seat: 1 },
  ]);
  assert.ok(world.flags.flags.every(({ flaggedAt }) => flaggedAt.getTime() === world.clock.now));

  // One flag per player per pick: a second one replaces the first, and null takes it back.
  assert.deepEqual(await host.client.ask('flag_pick', { turnId: hers.turnId, direction: 'better' }), done);
  assert.deepEqual(await host.client.ask('flag_pick', { turnId: mine.turnId, direction: null }), done);
  assert.deepEqual(await host.client.ask('flag_pick', { turnId: mine.turnId, direction: null }), done, 'taking back nothing is fine');
  assert.deepEqual(savedFlags(world), [
    { ...pickOf(hers), direction: 'better', seat: 0 },
    { ...pickOf(hers), direction: 'better', seat: 1 },
  ]);

  // Flags are kept apart from the match: nobody else hears about them.
  await rin.client.flush();
  assert.equal(room.version, versionBefore);
  assert.equal(rin.client.messages.length, messagesBefore + 2, 'only her own reply and the flush');
  assert.ok(world.flags.flags.every((flag) => !JSON.stringify(flag).includes('Archit') && !JSON.stringify(flag).includes('Rin')), 'no names');
});

socketTest('only a pick that was made, only on the results page, and only by a player of that match', async (world) => {
  const table = await makeRoom(world, 'Archit', 'Rin');
  assert.deepEqual(await table.host.client.ask('start_game'), done);
  assert.equal(codeOf(await table.host.client.ask('flag_pick', { turnId: 1, direction: 'worse' })), 'NOT_ON_RESULTS', 'not during the match');

  const { host } = await finishMatch(world, 'Sora', 'Kai');
  const lastTurn = lastState(host).selections.at(-1)!.turnId;
  assert.equal(codeOf(await host.client.ask('flag_pick', { turnId: lastTurn + 1, direction: 'worse' })), 'UNKNOWN_PICK');
  assert.equal(codeOf(await host.client.ask('flag_pick', { turnId: 1, direction: 'sideways' })), 'INVALID_PAYLOAD');
  assert.equal(codeOf(await host.client.ask('flag_pick', { turnId: 1 })), 'INVALID_PAYLOAD');
  assert.equal(codeOf(await host.client.ask('flag_pick', { turnId: 1, direction: 'worse', rating: 5 })), 'INVALID_PAYLOAD');

  // Someone in no room, or in another room, can't flag this match.
  const stranger = await world.connect();
  assert.equal(codeOf(await stranger.ask('flag_pick', { turnId: 1, direction: 'worse' })), 'NOT_IN_ROOM');
  assert.equal(codeOf(await table.host.client.ask('flag_pick', { turnId: lastTurn, direction: 'worse' })), 'NOT_ON_RESULTS');
  assert.deepEqual(world.flags.flags, []);
});

socketTest('a flag that the database refuses is not saved, and the log has only the error name and code', async (world) => {
  const { host } = await finishMatch(world, 'Archit', 'Rin');
  world.flags.failNext();
  assert.equal(codeOf(await host.client.ask('flag_pick', { turnId: 1, direction: 'worse' })), 'NOT_SAVED');
  assert.deepEqual(world.flags.flags, []);
  assert.deepEqual(world.errors.splice(0), ['Saving a flag failed. MongoNetworkError']);
  assert.deepEqual(await host.client.ask('flag_pick', { turnId: 1, direction: 'worse' }), done, 'trying again works');
  assert.equal(world.flags.flags.length, 1);
});
