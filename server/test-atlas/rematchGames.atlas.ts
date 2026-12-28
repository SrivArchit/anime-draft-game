// A rematch saves a second match with the same room code. This checks, against real
// MongoDB on Atlas, that the unique index on the room code allows that, and still
// refuses two live matches with one code. It also checks that a Bid war's secret bid is
// saved, though it has no version of its own. Uses a new throwaway database on the same
// cluster, never the game's own, and deletes it afterwards. Not part of npm test,
// because it needs the network:
//
//   npm run test:atlas -w server

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import mongoose from 'mongoose';
import { attributes } from '../src/config/game.ts';
import { readMongoUri } from '../src/config/env.ts';
import { buildCatalogue } from '../src/persistence/characterCatalogue.ts';
import { createGameIndexes, createMongoMatchStore } from '../src/persistence/matchStore.ts';
import type { SavedMatch } from '../src/persistence/savedMatch.ts';
import { loadRooms } from '../src/rooms/loadRooms.ts';
import { createLuckTable } from '../src/rooms/luckTable.ts';
import { createMatchSaver } from '../src/rooms/matchSaver.ts';
import type { Room } from '../src/rooms/room.ts';
import { createRoomService, type RoomService } from '../src/rooms/roomService.ts';
import { scheduleWithTimeout } from '../src/sockets/socketServer.ts';

const throwaway = `anime-draft-throwaway-${Date.now()}`;

/** The database the game uses: the name in MONGODB_URI, or MongoDB's default. */
const gameDatabase = () => new URL(readMongoUri().replace(/^mongodb(\+srv)?:/, 'http:')).pathname.slice(1) || 'test';

/** Every write and the final delete go through this, so nothing can touch the game's database. */
function assertThrowaway(): void {
  assert.equal(mongoose.connection.name, throwaway);
  assert.notEqual(mongoose.connection.name, gameDatabase());
}

// Made-up characters, so no real rating is ever written anywhere. A Bid war needs 30.
const catalogue = buildCatalogue(
  Array.from({ length: 40 }, (_, index) => ({
    slug: `test-${index}`,
    name: `Test ${index}`,
    title: '',
    anime: 'Naruto',
    imageUrl: 'https://example.com/a.png',
    ratings: Object.fromEntries(attributes.map(({ key }) => [key, 40 + index])),
    ratingVersion: 1,
  })),
);

before(async () => {
  await mongoose.connect(readMongoUri(), { dbName: throwaway, serverSelectionTimeoutMS: 15_000 });
  assertThrowaway();
  await createGameIndexes(); // the same indexes as the game's database
});

after(async () => {
  // A test that failed halfway may still have saves waiting. They would go on forever.
  for (const { saver, service } of servers) {
    service.stop();
    await saver.saveAll();
  }
  try {
    if (mongoose.connection.readyState === mongoose.ConnectionStates.connected) {
      assertThrowaway();
      await mongoose.connection.dropDatabase();
      const { databases } = await mongoose.connection.db!.admin().listDatabases({ nameOnly: true });
      assert.ok(!databases.some(({ name }) => name === throwaway), 'the throwaway database is gone');
      console.log(`Deleted the throwaway database ${throwaway}.`);
    }
  } finally {
    await mongoose.disconnect();
  }
});

const servers: { saver: ReturnType<typeof createMatchSaver>; service: RoomService }[] = [];

/** The first number decides the room code. Both tests share one database, and live matches there can't share a code. */
function startServer(firstNumber: number) {
  assertThrowaway();
  const store = createMongoMatchStore();
  const saver = createMatchSaver({ store, now: Date.now, schedule: scheduleWithTimeout });
  const failed = (action: string, error: unknown) => assert.fail(`${action}: ${error}`);
  // Knows at once how strong random cards are, because this match is over at once too.
  const luck = createLuckTable({ randomInt: () => 0, sets: 10, runSoon: (run) => run(), failed });
  let next = firstNumber;
  const service = createRoomService({
    catalogue,
    attributes,
    now: Date.now,
    schedule: scheduleWithTimeout,
    randomInt: (max) => {
      next += 1;
      return next % max;
    },
    saver,
    luck,
    events: { roomChanged: () => {}, notice: () => {}, roomClosed: () => {}, leftOut: () => {}, failed },
  });
  servers.push({ saver, service });
  return { store, saver, service };
}

function playToTheEnd(service: RoomService, room: Room): void {
  while (room.match?.turn) {
    const { turnId, playerId } = room.match.turn;
    const filled = room.match.selections.filter((pick) => pick.playerId === playerId).map((pick) => pick.attributeKey);
    const attributeKey = attributes.find(({ key }) => !filled.includes(key))?.key ?? '';
    assert.deepEqual(service.selectAttribute({ roomCode: room.roomCode, playerId }, { turnId, attributeKey }), { ok: true });
  }
}

test('Atlas stores a rematch next to the finished match with the same room code', async () => {
  const { store, saver, service } = startServer(0);
  const host = service.createRoom({ username: 'Archit' });
  assert.ok(host.ok);
  const { room } = host;
  const guest = service.joinRoom({ roomCode: room.roomCode, username: 'Rin' });
  assert.ok(guest.ok);
  assert.deepEqual(service.startGame(host.session), { ok: true });
  playToTheEnd(service, room);
  const firstGameId = room.gameId;

  // The results, and with them the rematch, come once everyone has voted.
  for (const { session } of [host, guest]) assert.deepEqual(service.castVote(session, { choiceId: host.session.playerId }), { ok: true });
  for (const { session } of [host, guest]) assert.deepEqual(service.setRematchReady(session, { ready: true }), { ok: true });
  assert.deepEqual(service.startRematch(host.session), { ok: true });
  assert.notEqual(room.gameId, firstGameId);
  await saver.saveAll();

  assertThrowaway();
  const games = mongoose.connection.collection('games');
  const stored = await games.find({ roomCode: room.roomCode }).sort({ matchNumber: 1 }).toArray();
  assert.deepEqual(
    stored.map(({ _id, status, matchNumber }) => [_id, status, matchNumber]),
    [
      [firstGameId, 'finished', 1],
      [room.gameId, 'in_progress', 2],
    ],
  );
  assert.equal(stored[0]?.luckOrSkill?.sides.length, 2, 'the finished match has its "Luck or skill?"');

  // The index still refuses a second live match with the same code.
  const [, rematch] = stored;
  assert.ok(rematch);
  await assert.rejects(
    games.insertOne({ ...rematch, _id: 'g_another_live_one' as never }),
    (error: Error & { code?: number }) => error.code === 11000,
  );

  // A restart brings back only the newest match of the room.
  const rooms = await loadRooms({ store, catalogue, now: Date.now() });
  const loaded = rooms.filter(({ roomCode }) => roomCode === room.roomCode);
  assert.deepEqual(loaded.map(({ gameId, matchNumber }) => [gameId, matchNumber]), [[room.gameId, 2]]);
});

test('Atlas keeps the newest secret bid of a Bid war, and a slow old save never undoes it', async () => {
  const { store, saver, service } = startServer(100);
  const host = service.createRoom({ username: 'Archit' });
  assert.ok(host.ok);
  const { room } = host;
  assert.ok(service.joinRoom({ roomCode: room.roomCode, username: 'Rin' }).ok);
  assert.deepEqual(service.updateSettings(host.session, { mode: 'bid-war', maxPlayers: 2 }), { ok: true });
  assert.deepEqual(service.startGame(host.session), { ok: true });
  await saver.saveAll();

  assertThrowaway();
  const games = mongoose.connection.collection<SavedMatch>('games');
  const read = async () => {
    const record = await games.findOne({ _id: room.gameId ?? '' });
    assert.ok(record?.round);
    return { record, version: record.version, bid: record.round.sides.find(({ playerId }) => playerId === host.session.playerId)?.bid };
  };
  const before = await read();
  assert.equal(before.bid, 0);

  // The other side could count new versions, so a bid being set doesn't get one.
  const stepId = room.match?.round?.stepId ?? 0;
  assert.deepEqual(service.setBid(host.session, { stepId, amount: 37 }), { ok: true });
  await saver.saveAll();
  const after = await read();
  assert.deepEqual([after.version, after.bid], [before.version, 37]);

  // The save from before the bid arrives late.
  await store.save(before.record);
  assert.equal((await read()).bid, 37);

  // Locking in gets a new version, as everyone sees it.
  assert.deepEqual(service.lockChoice(host.session, { stepId, choice: { step: 'bid', amount: 38 } }), { ok: true });
  await saver.saveAll();
  const locked = await read();
  assert.deepEqual([locked.version > after.version, locked.bid], [true, 38]);
  await store.save(after.record);
  assert.equal((await read()).bid, 38);

  const rooms = await loadRooms({ store, catalogue, now: Date.now() });
  const loaded = rooms.find(({ gameId }) => gameId === room.gameId);
  assert.deepEqual(loaded?.match?.round?.sides.map(({ playerId, bid, isDone }) => [playerId === host.session.playerId, bid, isDone]).sort(), [[false, 0, false], [true, 38, true]]);
});
