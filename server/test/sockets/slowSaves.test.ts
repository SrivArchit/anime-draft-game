// Nothing in the game waits for the database. Here every save takes 10 seconds, twice the
// time limit, as it can over a slow home connection. Every pick, card, skip and emoji must
// still reach every player at once: before the clock moves, so before any save could land.
// Once the database answers again, the newest state is stored.

import type { RoomState } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { setImmediate as nextTick } from 'node:timers/promises';
import { buildCatalogue } from '../../src/persistence/characterCatalogue.ts';
import { done, lastState, makeRoom, viewOf, type Player } from './players.ts';
import { makeCharacters, socketTest, type Reply, type World } from './socketTest.ts';

const saveMs = 10_000;

/**
 * Sends one request and checks that every player has its result at once. The clock stands
 * still meanwhile, so no save can have landed, and the stored match must be older.
 */
async function reachesEveryone(world: World, players: Player[], what: string, send: () => Promise<Reply>, hasArrived: (player: Player) => boolean) {
  const { roomCode } = players[0]!.session;
  const clockBefore = world.clock.now;
  const started = performance.now();
  assert.deepEqual(await send(), done, what);
  for (const { client } of players) await client.flush();
  for (const player of players) assert.ok(hasArrived(player), `${what} reached ${player.session.playerId} at once`);
  assert.equal(world.clock.now, clockBefore);
  assert.ok((world.findSaved(roomCode)?.version ?? 0) < viewOf(world, roomCode).version, `${what} was sent before it was saved`);
  assert.ok(performance.now() - started < 2_000, `${what} took ${Math.round(performance.now() - started)}ms`);
}

const picksIn = (state: RoomState) => state.selections.length;
const whoseTurn = (world: World, players: Player[]) => {
  const turn = world.server.rooms.findRoom(players[0]!.session.roomCode)?.match?.turn;
  const player = players.find(({ session }) => session.playerId === turn?.playerId);
  assert.ok(turn && player, 'expected a turn');
  return { turn, player };
};

/** An emoji reaches everyone at once. Each player may send one every 2 seconds, and the clock stands still, so each sends one. */
async function react(world: World, players: Player[], sender: Player, emoji: string) {
  const counts = players.map(({ client }) => client.reactions().length);
  await reachesEveryone(world, players, `the emoji ${emoji}`, () => sender.client.ask('send_reaction', { emoji }), (player) => player.client.reactions().length > counts[players.indexOf(player)]!);
}

/**
 * Lets the database answer again. The slow saves time out first, and each is tried again,
 * so this runs until the newest state is stored. Only the time-outs may be logged.
 */
async function letSavesLand(world: World, roomCode: string) {
  for (let second = 0; second < 120; second += 1) {
    if (world.findSaved(roomCode)?.version === viewOf(world, roomCode).version) break;
    world.clock.advance(1_000);
    await nextTick();
  }
  assert.equal(world.findSaved(roomCode)?.version, viewOf(world, roomCode).version, 'the newest state is stored in the end');
  assert.ok(world.errors.length > 0, 'saves that take 10 seconds time out');
  for (const error of world.errors) assert.match(error, /^Room \w+ could not save the match: SaveTimeoutError$/);
  world.errors.length = 0;
}

socketTest('with saves that take 10 seconds, every pick, emoji, Clash skip and the results reach every player at once', async (world) => {
  const { host, players, roomCode } = await makeRoom(world, 'Archit', 'Rin', 'Kabir');
  assert.deepEqual(await host.client.ask('update_lobby_settings', { howToWin: 'clash' }), done);
  assert.deepEqual(await host.client.ask('start_game'), done);

  for (let picks = 1; picks <= 10 * players.length; picks += 1) {
    const { turn, player } = whoseTurn(world, players);
    const free = lastState(player).turn?.availableAttributes[0] ?? '';
    await reachesEveryone(world, players, `pick ${picks}`, () => player.client.ask('select_attribute', { turnId: turn.turnId, attributeKey: free }), (each) => picksIn(lastState(each)) === picks);
    if (picks === 5) await react(world, players, players[0]!, '🔥');
  }
  for (const player of players) assert.equal(lastState(player).status, 'clash');
  await react(world, players, players[1]!, '😱');

  // Skipping the Clash: once everyone has, the results open for all.
  for (const [index, skipper] of players.entries()) {
    const isLast = index === players.length - 1;
    await reachesEveryone(world, players, `skip ${index + 1}`, () => skipper.client.ask('skip_clash'), (each) => {
      const state = lastState(each);
      return isLast ? state.status === 'finished' && state.results !== null : state.clash?.skippedIds.length === index + 1;
    });
  }
  await letSavesLand(world, roomCode);
}, { saveMs });

// Naruto has more than the 30 open cards.
const megaCatalogue = buildCatalogue([...makeCharacters('Naruto', 36, 827_364_001), ...makeCharacters('Bleach', 12, 918_273_001)]);

socketTest(
  'with saves that take 10 seconds, every card taken in a Mega draft reaches every player at once',
  async (world) => {
    const { host, players, roomCode } = await makeRoom(world, 'Archit', 'Rin');
    assert.deepEqual(await host.client.ask('update_lobby_settings', { mode: 'mega-draft', maxPlayers: 2, animeCategories: ['naruto'] }), done);
    assert.deepEqual(await host.client.ask('start_game'), done);
    world.clock.advance(15_000); // the look at the cards, while the first saves time out
    await nextTick();
    for (const { client } of players) await client.flush();

    for (let picks = 1; picks <= 10 * players.length; picks += 1) {
      const { turn, player } = whoseTurn(world, players);
      const state = lastState(player);
      const taken = new Set(state.selections.map(({ character }) => character.characterId));
      const characterId = state.openCards?.find((card) => !taken.has(card.characterId))?.characterId ?? '';
      const attributeKey = state.turn?.availableAttributes[0] ?? '';
      await reachesEveryone(world, players, `card ${picks}`, () => player.client.ask('take_card', { turnId: turn.turnId, characterId, attributeKey }), (each) => picksIn(lastState(each)) === picks);
      if (picks === 3) await react(world, players, players[1]!, '👏');
    }
    for (const player of players) assert.equal(lastState(player).status, 'finished', 'a Mega draft has no vote');
    await letSavesLand(world, roomCode);
  },
  { catalogue: megaCatalogue, saveMs },
);
