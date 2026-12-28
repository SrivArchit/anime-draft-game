// When "Luck or skill?" shows: only with the results, also after a restart, and never at the
// cost of the results themselves. The numbers are checked in domain/luckOrSkill.test.ts.

import type { RoomState, Session } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributes } from '../../src/config/game.ts';
import { createRoomService } from '../../src/rooms/roomService.ts';
import { seededRandom } from '../domain/simulateMatch.ts';
import { makeFakeClock } from './fakeClock.ts';
import { noSaver } from './fakeStores.ts';
import { noLuck } from './noLuck.ts';
import { makeCatalogue, modeKeys, openTables, type Table, type Tables } from './randomTables.ts';

const names = ['Archit', 'Rin', 'Kabir', 'Meera'];
/** How strong random cards are is known after this long, on the test's clock. */
const untilKnown = 3_000;

type Setup = { mode?: string; howToWin?: string; players?: number; seed?: number };

/** A match that has just started. */
async function start({ mode = 'normal', howToWin = 'highest-score', players = 2, seed = 1 }: Setup = {}) {
  const random = seededRandom(seed);
  const catalogue = makeCatalogue(() => random(101));
  const world = await openTables({ random, matchRandom: seededRandom(seed + 1), catalogue, luckStepMs: untilKnown / 2 });
  const table = world.open(names.slice(0, players));
  const [host] = table.seats;
  assert.ok(host);
  const settings = { mode, howToWin, maxPlayers: players, turnSeconds: 20 };
  assert.deepEqual(world.ask(host, { event: 'update_lobby_settings', payload: settings }), { ok: true });
  assert.deepEqual(world.ask(host, { event: 'start_game', payload: {} }), { ok: true });
  return { world, table, random };
}

/** Everyone plays what the page offers them, for as long as the match has this status. */
async function playWhile(status: RoomState['status'], { world, table, random }: { world: Tables; table: Table; random: (max: number) => number }) {
  while (table.state.status === status) {
    const seats = [...table.seats].sort(() => random(3) - 1); // or one teammate would suggest forever
    if (!seats.some((seat) => world.play(table, seat))) await world.wait(500);
  }
}

const savedOf = (world: Tables, { state }: Table) =>
  [...world.documents.values()].find(({ roomCode, matchNumber }) => roomCode === state.roomCode && matchNumber === state.matchNumber);

test('Normal: the vote holds it back, and the results show and save it', async () => {
  const game = await start({ players: 3 });
  const { world, table } = game;
  await world.wait(untilKnown);
  await playWhile('in_progress', game);
  assert.deepEqual([table.state.status, table.state.results], ['voting', null]);
  await playWhile('voting', game);

  const { results } = table.state;
  assert.ok(results?.luckOrSkill);
  assert.deepEqual(results.luckOrSkill.sides.map(({ playerIds }) => playerIds), results.ranking.map(({ playerId }) => [playerId]));
  assert.ok(results.luckOrSkill.sides.every(({ luck }) => luck !== null));
  await world.settle();
  assert.deepEqual(savedOf(world, table)?.luckOrSkill, results.luckOrSkill);
});

test('a Clash holds it back until its last round is over', async () => {
  const game = await start({ howToWin: 'clash' });
  const { world, table } = game;
  await world.wait(untilKnown);
  await playWhile('in_progress', game);
  assert.deepEqual([table.state.status, table.state.results], ['clash', null]);
  await playWhile('clash', game);
  assert.ok(table.state.results?.luckOrSkill);
});

test('every mode has it, and only cards that were dealt can be lucky', async () => {
  for (const mode of modeKeys) {
    const game = await start({ mode, players: 4 });
    const { world, table } = game;
    await world.wait(untilKnown);
    await playWhile('in_progress', game);
    await playWhile('voting', game);
    const sides = table.state.results?.luckOrSkill?.sides;
    assert.equal(sides?.length, mode === 'normal' ? 4 : 2, mode);
    const isDealt = mode === 'normal' || mode === 'team-duel';
    assert.ok(sides?.every(({ luck }) => (luck !== null) === isDealt), mode);
  }
});

test('when the random cards are not ready yet, the results come first and it is added a moment later', async () => {
  const game = await start({ mode: 'team-duel', players: 4 });
  const { world, table } = game;
  await playWhile('in_progress', game); // no time passes, so nothing is worked out yet
  assert.equal(table.state.status, 'finished');
  assert.equal(table.state.results?.luckOrSkill, null);
  const { version, ...before } = table.state;

  await world.wait(untilKnown);
  const { version: laterVersion, ...after } = table.state;
  assert.equal(laterVersion, version + 1);
  assert.ok(after.results?.luckOrSkill);
  assert.deepEqual({ ...after, results: { ...after.results, luckOrSkill: null } }, before, 'nothing else changed');
  await world.settle();
  assert.deepEqual(savedOf(world, table)?.luckOrSkill, after.results.luckOrSkill);
});

test('when it comes too late, it changes nothing in the next match', async () => {
  const game = await start({ mode: 'team-duel', players: 4 });
  const { world, table } = game;
  await playWhile('in_progress', game);
  for (const seat of table.seats) assert.deepEqual(world.ask(seat, { event: 'set_rematch_ready', payload: { ready: true } }), { ok: true });
  const [host] = table.seats;
  assert.ok(host);
  assert.deepEqual(world.ask(host, { event: 'start_rematch', payload: {} }), { ok: true });
  const { version } = table.state;
  await world.wait(untilKnown);
  assert.deepEqual([table.state.version, table.state.matchNumber, table.state.results], [version, 2, null]);

  // The next match gets its own.
  await playWhile('in_progress', game);
  assert.ok(table.state.results?.luckOrSkill);
});

test('it needs no database: a restart brings it back, and a match goes on to have one', async () => {
  const game = await start({ mode: 'team-duel', players: 4 });
  const { world, table } = game;
  const comeBack = () => {
    for (const seat of table.seats) world.comeBack(table, seat);
  };
  await world.restart();
  comeBack();
  await world.wait(untilKnown);
  await playWhile('in_progress', game);
  const shown = table.state.results?.luckOrSkill;
  assert.ok(shown, 'after a restart in the middle of the match');

  await world.restart();
  comeBack();
  assert.deepEqual(table.state.results?.luckOrSkill, shown, 'after a restart on the results page');
});

test('a server that stops before the random cards are ready shows the results without it', async () => {
  const game = await start({ mode: 'team-duel', players: 4 });
  const { world, table } = game;
  await playWhile('in_progress', game);
  assert.equal(table.state.results?.luckOrSkill, null);
  await world.restart();
  for (const seat of table.seats) world.comeBack(table, seat);
  await world.wait(untilKnown);
  assert.equal(table.state.status, 'finished');
  assert.equal(table.state.results?.luckOrSkill, null);
});

test('a match that was saved before there was a "Luck or skill?" still opens', async () => {
  const game = await start({ mode: 'mega-draft' });
  const { world, table } = game;
  await playWhile('in_progress', game);
  assert.ok(table.state.results?.luckOrSkill);
  await world.settle();
  const saved = savedOf(world, table);
  assert.ok(saved && 'luckOrSkill' in saved);
  delete saved.luckOrSkill;
  await world.restart({ isCrash: true });
  assert.equal(table.state.status, 'finished');
  assert.equal(table.state.results?.luckOrSkill, null);
});

test('there is none after a walkover. When a player of three left early, the other two still have it', async () => {
  const two = await start();
  await two.world.wait(untilKnown);
  const [, leaver] = two.table.seats;
  assert.ok(leaver);
  two.world.leave(two.table, leaver);
  assert.equal(two.table.state.results?.endReason, 'walkover');
  assert.equal(two.table.state.results.luckOrSkill, null);

  const three = await start({ players: 3 });
  await three.world.wait(untilKnown);
  const [, second] = three.table.seats;
  assert.ok(second);
  three.world.leave(three.table, second);
  await playWhile('in_progress', three);
  await playWhile('voting', three);
  const { results } = three.table.state;
  assert.equal(results?.endReason, 'completed');
  assert.deepEqual(results.ranking.map(({ rank }) => rank === null), [false, false, true]);
  const finishers = results.ranking.slice(0, 2).map(({ playerId }) => [playerId]);
  assert.deepEqual(results.luckOrSkill?.sides.map(({ playerIds }) => playerIds), finishers);
  assert.ok(results.luckOrSkill.sides.every(({ luck }) => luck !== null));
});

test('a mistake while working it out never costs the players their results', () => {
  const clock = makeFakeClock();
  const failures: string[] = [];
  const luck = { ...noLuck, whenKnown: () => assert.fail('broken on purpose') };
  const service = createRoomService({
    ...{ catalogue: makeCatalogue(() => 50), attributes, now: () => clock.now, schedule: clock.schedule, randomInt: seededRandom(1), saver: noSaver, luck },
    events: { roomChanged: () => {}, notice: () => {}, roomClosed: () => {}, leftOut: () => {}, failed: (action, error) => void failures.push(`${action}: ${(error as Error).message}`) },
  });
  const host = service.createRoom({ username: 'Archit' });
  assert.ok(host.ok);
  const { room } = host;
  const guest = service.joinRoom({ roomCode: room.roomCode, username: 'Rin' });
  assert.ok(guest.ok);
  const sessions: Session[] = [host.session, guest.session];
  assert.deepEqual(service.startGame(host.session), { ok: true });
  while (room.match?.turn) {
    const { turnId, playerId } = room.match.turn;
    const filled = room.match.selections.filter((pick) => pick.playerId === playerId).length;
    assert.deepEqual(service.selectAttribute({ roomCode: room.roomCode, playerId }, { turnId, attributeKey: attributes[filled]!.key }), { ok: true });
  }
  assert.deepEqual(failures, ['Explaining a result: broken on purpose']);
  assert.ok(room.vote && room.match?.results, 'the vote goes on as always');
  for (const session of sessions) assert.deepEqual(service.castVote(session, { choiceId: host.session.playerId }), { ok: true });
  assert.ok(room.rematch);
  assert.equal(room.match.results.luckOrSkill, null);
});
