import type { Session } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate as nextTick } from 'node:timers/promises';
import { attributes, roomTimes, saving, timing } from '../../src/config/game.ts';
import { buildCatalogue } from '../../src/persistence/characterCatalogue.ts';
import { createMongoMatchStore } from '../../src/persistence/matchStore.ts';
import { savedMatchSchema } from '../../src/persistence/savedMatch.ts';
import { createMatchSaver, type MatchStore } from '../../src/rooms/matchSaver.ts';
import { createRoomService } from '../../src/rooms/roomService.ts';
import { makeFakeClock } from './fakeClock.ts';
import { makeFakeCollection, makeManualStore } from './fakeStores.ts';
import { noLuck } from './noLuck.ts';

const catalogue = buildCatalogue(
  Array.from({ length: 12 }, (_, index) => ({
    slug: `naruto-${index}`,
    name: `Naruto ${index}`,
    title: 'The Tester',
    anime: 'Naruto',
    imageUrl: 'https://example.com/a.png',
    ratings: Object.fromEntries(attributes.map(({ key }) => [key, 40 + index])),
    ratingVersion: 1,
  })),
);

/** A real room service and a real saver, with a store that the test controls. */
function setUp(t: TestContext, store: MatchStore) {
  const logs: string[] = [];
  t.mock.method(console, 'error', (...parts: unknown[]) => void logs.push(parts.map(String).join(' ')));
  const game = makeFakeClock();
  // The saver has its own clock, so a test can move one without the other.
  const saverClock = makeFakeClock();
  let nextNumber = 0;
  let states = 0;
  const saver = createMatchSaver({ store, now: () => game.now, schedule: saverClock.schedule });

  const service = createRoomService({
    catalogue,
    attributes,
    now: () => game.now,
    schedule: game.schedule,
    randomInt: (max) => {
      nextNumber += 1;
      return nextNumber % max;
    },
    saver,
    luck: noLuck,
    events: { roomChanged: () => void (states += 1), notice: () => {}, roomClosed: () => {}, leftOut: () => {}, failed: () => {} },
  });

  const host = service.createRoom({ username: 'Archit' });
  assert.ok(host.ok);
  const { room } = host;
  const guest = service.joinRoom({ roomCode: room.roomCode, username: 'Rin' });
  assert.ok(guest.ok);
  const sessions: Session[] = [host.session, guest.session];

  const start = () => assert.deepEqual(service.startGame(host.session), { ok: true });
  /** The active player picks their first free attribute. */
  function pick() {
    const turn = room.match?.turn;
    assert.ok(turn);
    const filled = room.match?.selections.filter(({ playerId }) => playerId === turn.playerId).map((s) => s.attributeKey);
    const attributeKey = attributes.find(({ key }) => !filled?.includes(key))?.key ?? '';
    const member = { roomCode: room.roomCode, playerId: turn.playerId };
    return service.selectAttribute(member, { turnId: turn.turnId, attributeKey });
  }
  return { service, saver, room, sessions, start, pick, game, saverClock, logs, countStates: () => states };
}

function at<T>(items: T[], index: number): T {
  const item = items.at(index);
  assert.ok(item !== undefined, `expected an item at ${index}`);
  return item;
}

const unreachable = () => Object.assign(new Error('no server'), { name: 'MongoServerSelectionError' });

// --- What is saved ------------------------------------------------------------

test('a match is saved from its start, and a lobby never is', async (t) => {
  const { store, saves } = makeManualStore();
  const { room, sessions, start } = setUp(t, store);
  await nextTick();
  assert.equal(saves.length, 0);

  start();
  const { details } = at(saves, 0);
  assert.equal(details.status, 'in_progress');
  assert.equal(details.version, room.version);
  assert.ok(room.match?.turn?.character);
  assert.equal(details.turn?.character?.characterId, room.match.turn.character.slug);
  assert.deepEqual(details.turn?.character?.ratings, room.match.turn.character.ratings);
  assert.deepEqual(details.players.map(({ username, seat }) => [username, seat]), [['Archit', 0], ['Rin', 1]]);

  // The hash is stored, and the token itself never is.
  const text = JSON.stringify(details);
  for (const { token } of sessions) assert.ok(!text.includes(token));
  assert.deepEqual(details.players.map(({ tokenHash }) => tokenHash), room.players.map(({ tokenHash }) => tokenHash));
});

test('a finished match is saved with its picks, results and expiry date', async (t) => {
  const { collection, find } = makeFakeCollection();
  const { room, start, pick, game, logs } = setUp(t, createMongoMatchStore(collection));
  start();
  for (let turn = 0; turn < 2 * attributes.length; turn += 1) {
    game.now += 1_000;
    assert.deepEqual(pick(), { ok: true });
    await nextTick();
    const saved = find(room.gameId ?? '');
    assert.equal(saved?.version, room.version);
    assert.equal(saved?.selections.length, turn + 1);
  }

  const saved = find(room.gameId ?? '');
  assert.ok(saved);
  assert.deepEqual([saved.status, saved.endReason, saved.turn], ['finished', 'completed', null]);
  assert.deepEqual(saved.winnerIds, room.match?.results?.winnerIds);
  assert.deepEqual(saved.results, room.match?.results?.ranking);
  assert.deepEqual(saved.poolTotals, room.match?.poolTotals);
  assert.equal(saved.completedAt?.getTime(), game.now);
  assert.equal(saved.expiresAt?.getTime(), game.now + 30 * 24 * 60 * 60 * 1_000);
  assert.deepEqual(logs, []);
});

test('the record must fit its schema exactly', async (t) => {
  const { store, saves } = makeManualStore();
  const { start } = setUp(t, store);
  start();
  const { details } = at(saves, 0);
  assert.equal(savedMatchSchema.safeParse(details).success, true);
  assert.equal(savedMatchSchema.safeParse({ ...details, extra: 1 }).success, false);
  assert.equal(savedMatchSchema.safeParse({ ...details, turn: null }).success, false);
  assert.equal(savedMatchSchema.safeParse({ ...details, status: 'finished' }).success, false);
  assert.equal(savedMatchSchema.safeParse({ ...details, poolTotals: { strength: 1.5 } }).success, false);
  assert.equal(savedMatchSchema.safeParse({ ...details, xpDue: true }).success, false, 'a match that goes on owes nobody XP');
  // A match saved before there was XP has neither of these.
  const { xpDue, broke, ...older } = details;
  assert.deepEqual([xpDue, broke], [false, []]);
  const read = savedMatchSchema.parse(older);
  assert.deepEqual([read.xpDue, read.broke], [false, []]);
});

// --- The queue ----------------------------------------------------------------

test('one save runs at a time, and the next one has the newest state', async (t) => {
  const { store, saves } = makeManualStore();
  const { room, start, pick } = setUp(t, store);
  start();
  for (let picks = 0; picks < 3; picks += 1) assert.deepEqual(pick(), { ok: true });
  await nextTick();
  assert.equal(saves.length, 1);

  at(saves, 0).finish();
  await nextTick();
  assert.deepEqual(saves.map(({ details }) => details.selections.length), [0, 3]);
  assert.equal(at(saves, 1).details.version, room.version);

  at(saves, 1).finish();
  await nextTick();
  assert.equal(saves.length, 2, 'nothing has changed, so nothing is saved');
});

test('players get every update while a save hangs', (t) => {
  const { store } = makeManualStore();
  const { start, pick, countStates } = setUp(t, store);
  start();
  const before = countStates();
  for (let picks = 0; picks < 5; picks += 1) assert.deepEqual(pick(), { ok: true });
  assert.equal(countStates() - before, 5);
});

test('a failed save is tried again after 1, 2, 4, 8, 16 and then every 30 seconds', async (t) => {
  const { store, saves } = makeManualStore();
  const { room, start, pick, saverClock } = setUp(t, store);
  start();
  for (const [index, seconds] of [1, 2, 4, 8, 16, 30, 30].entries()) {
    at(saves, index).fail(unreachable());
    await nextTick();
    assert.deepEqual(pick(), { ok: true }); // a change doesn't skip the wait
    saverClock.advance(seconds * 1_000 - 1);
    assert.equal(saves.length, index + 1);
    saverClock.advance(1);
    assert.equal(saves.length, index + 2);
    assert.equal(at(saves, -1).details.version, room.version); // always the newest state
  }

  // After a save works, the waits start from 1 second again.
  at(saves, -1).finish();
  await nextTick();
  pick();
  at(saves, -1).fail(unreachable());
  await nextTick();
  assert.deepEqual(saverClock.pending(), [saving.firstRetryMs]);
});

test('a save that hangs counts as failed after 5 seconds, and the queue goes on', async (t) => {
  const { store, saves } = makeManualStore();
  const { room, start, pick, saverClock, logs } = setUp(t, store);
  start();
  pick();
  saverClock.advance(saving.timeLimitMs - 1);
  await nextTick();
  assert.deepEqual(logs, []);

  saverClock.advance(1);
  await nextTick();
  assert.deepEqual(logs, [`Room ${room.roomCode} could not save the match: SaveTimeoutError`]);
  saverClock.advance(saving.firstRetryMs);
  assert.equal(saves.length, 2);
  assert.equal(at(saves, 1).details.version, room.version);
});

test('a save that hung and lands late does not overwrite a newer one', async (t) => {
  const { collection, find, waiting } = makeFakeCollection({ landAtOnce: false });
  const { room, start, pick, saverClock } = setUp(t, createMongoMatchStore(collection));
  start();
  const oldVersion = room.version;
  saverClock.advance(saving.timeLimitMs);
  await nextTick();
  pick();
  saverClock.advance(saving.firstRetryMs);
  assert.equal(waiting.length, 2);

  at(waiting, 1)(); // the newer save lands first
  await nextTick();
  at(waiting, 0)(); // then the old one
  await nextTick();
  const saved = find(room.gameId ?? '');
  assert.ok(room.version > oldVersion);
  assert.equal(saved?.version, room.version);
  assert.equal(saved?.selections.length, 1);
});

test('each room has its own queue', async (t) => {
  const { store, saves } = makeManualStore();
  const { service, start } = setUp(t, store);
  start(); // this room's save hangs
  const host = service.createRoom({ username: 'Kai' });
  assert.ok(host.ok);
  service.joinRoom({ roomCode: host.room.roomCode, username: 'Sora' });
  service.startGame(host.session);
  assert.deepEqual(saves.map(({ details }) => details.roomCode).at(-1), host.room.roomCode);
});

// --- Rooms that are gone ------------------------------------------------------

test('retrying stops once the room is gone from memory', async (t) => {
  const { store, saves } = makeManualStore();
  const { service, sessions, room, start, game, saverClock } = setUp(t, store);
  start();
  at(saves, 0).fail(unreachable());
  await nextTick();
  assert.deepEqual(service.leaveRoom(at(sessions, 0)), { ok: true }); // a walkover ends the match
  game.advance(roomTimes.endedMatchMs);
  assert.equal(saverClock.pending().length, 1, 'still trying while the room is open');

  service.closeExpiredRooms();
  assert.equal(service.findRoom(room.roomCode), undefined);
  assert.deepEqual(saverClock.pending(), []);
  saverClock.advance(10 * 60_000);
  assert.equal(saves.length, 1);
});

test('a save that fails after its room is gone is not tried again', async (t) => {
  const { store, saves } = makeManualStore();
  const { service, sessions, start, game, saverClock } = setUp(t, store);
  start();
  service.leaveRoom(at(sessions, 0));
  game.advance(roomTimes.endedMatchMs);
  service.closeExpiredRooms();
  at(saves, 0).fail(unreachable());
  await nextTick();
  assert.deepEqual(saverClock.pending(), []);
  assert.equal(saves.length, 1);
});

test('a match that breaks is marked abandoned, and its half-changed state is not saved', async (t) => {
  const { store, saves, abandoned } = makeManualStore();
  const { service, room, start, pick } = setUp(t, store);
  start();
  const { version } = room;
  assert.ok(room.match);
  room.match.deck = ['not-in-the-pool']; // the next turn can't deal a character
  assert.deepEqual(pick(), { ok: false, code: 'SERVER_ERROR' });
  assert.equal(service.findRoom(room.roomCode), undefined);
  await nextTick();
  assert.equal(abandoned.length, 0, 'the first save is still running');

  at(saves, 0).finish();
  await nextTick();
  assert.deepEqual(abandoned.map(({ details }) => [details.gameId, details.version]), [[room.gameId, version + 1]]);
  assert.equal(saves.length, 1);
});

// --- Shutting down ------------------------------------------------------------

/** Starts saving everything, and tells whether it is done yet. */
function finishSaving(saver: ReturnType<typeof setUp>['saver']) {
  const progress = { isDone: false };
  void saver.saveAll().then(() => (progress.isDone = true));
  return progress;
}

test('shutting down waits for the running save and then saves the newest state', async (t) => {
  const { store, saves } = makeManualStore();
  const { saver, room, start, pick } = setUp(t, store);
  start();
  pick();
  const progress = finishSaving(saver);
  at(saves, 0).finish();
  await nextTick();
  assert.deepEqual([saves.length, at(saves, 1).details.version, progress.isDone], [2, room.version, false]);
  at(saves, 1).finish();
  await nextTick();
  assert.equal(progress.isDone, true);
});

test('shutting down does not wait for the next retry', async (t) => {
  const { store, saves } = makeManualStore();
  const { saver, start } = setUp(t, store);
  start();
  at(saves, 0).fail(unreachable());
  await nextTick();
  const progress = finishSaving(saver);
  assert.equal(saves.length, 2);
  at(saves, 1).finish();
  await nextTick();
  assert.equal(progress.isDone, true);
});

test('shutting down tries several times in its 10 seconds, also when the database has been away for long', async (t) => {
  const { store, saves } = makeManualStore();
  const { saver, start, saverClock } = setUp(t, store);
  start();
  for (let failures = 0; failures < 8; failures += 1) {
    at(saves, -1).fail(unreachable());
    await nextTick();
    saverClock.advance(saving.longestRetryMs); // by now it tries only every 30 seconds
  }

  const progress = finishSaving(saver);
  at(saves, -1).fail(unreachable());
  await nextTick();
  const tries = saves.length;
  saverClock.advance(saving.firstRetryMs);
  assert.equal(saves.length, tries + 1, 'the next try comes after a second, not after 30');
  at(saves, -1).finish();
  await nextTick();
  assert.equal(progress.isDone, true);
});

test('shutting down gives up after 10 seconds and names the rooms it could not save', async (t) => {
  const { store } = makeManualStore();
  const { saver, room, start, saverClock, logs } = setUp(t, store);
  start();
  const progress = finishSaving(saver);
  saverClock.advance(saving.shutdownLimitMs - 1);
  await nextTick();
  assert.equal(progress.isDone, false);
  saverClock.advance(1);
  await nextTick();
  assert.equal(progress.isDone, true);
  assert.equal(logs.at(-1), `Not every match was saved before the server stopped: ${room.roomCode}`);
  assert.deepEqual(saverClock.pending(), []);
});

test('shutting down with nothing to save is done at once', async (t) => {
  const { saver } = setUp(t, makeManualStore().store);
  const progress = finishSaving(saver);
  await nextTick();
  assert.equal(progress.isDone, true);
});

// --- Failures stay harmless and private ---------------------------------------

test('a failed save logs no ratings, weights or token hashes', async (t) => {
  const { store, saves } = makeManualStore();
  const { room, start, logs } = setUp(t, store);
  start();
  // MongoDB puts the whole document into some of its errors.
  const everything = JSON.stringify(at(saves, 0).details);
  for (const name of ['ratings', 'poolTotals', 'weight', 'tokenHash']) assert.ok(everything.includes(`"${name}":`), name);
  const error = Object.assign(new Error(everything), { name: 'MongoServerError', code: 121, document: everything });
  at(saves, 0).fail(error);
  await nextTick();
  assert.deepEqual(logs, [`Room ${room.roomCode} could not save the match: MongoServerError (code 121)`]);
});

test('a record with a bad field logs only the name of the field', async (t) => {
  const { store, saves } = makeManualStore();
  const { room, start, pick, logs } = setUp(t, store);
  start();
  at(saves, 0).finish();
  await nextTick();
  assert.ok(room.match);
  room.match.poolTotals.strength = 987_654.5;
  assert.deepEqual(pick(), { ok: true });
  await nextTick();
  const problem = 'The record has a problem at: poolTotals.strength';
  assert.deepEqual(logs, [`Room ${room.roomCode} could not save the match: ${problem}`]);
  assert.equal(saves.length, 1);
});

test('a store that throws at once does not reach the game', async (t) => {
  const { store } = makeManualStore();
  const broken: MatchStore = {
    ...store,
    save: () => {
      throw new Error('broken on purpose');
    },
  };
  const { service, room, start, pick, game } = setUp(t, broken);
  start();
  assert.deepEqual(pick(), { ok: true });
  game.advance(10_000 + 5_000 + timing.turnBufferMs); // an automatic pick works too
  await nextTick();
  assert.equal(room.match?.selections.length, 2);
  assert.ok(service.findRoom(room.roomCode));
});

// --- A rematch ----------------------------------------------------------------------

test('a finished match is stored before its rematch, even if its last save failed at first', async (t) => {
  const { collection, documents } = makeFakeCollection();
  const mongoStore = createMongoMatchStore(collection);
  const connection = { isDown: false };
  const written: string[] = [];
  let firstGameId: string | null = null;
  const store: MatchStore = {
    ...mongoStore,
    async save(record) {
      if (connection.isDown) throw unreachable();
      await mongoStore.save(record);
      written.push(`${record._id === firstGameId ? 'first' : 'rematch'} ${record.status}`);
    },
  };
  const { service, room, sessions, start, pick, saverClock, logs } = setUp(t, store);

  start();
  firstGameId = room.gameId;
  for (let turn = 1; turn < 2 * attributes.length; turn += 1) assert.deepEqual(pick(), { ok: true });
  await nextTick();
  connection.isDown = true;
  assert.deepEqual(pick(), { ok: true }); // the last pick ends the match, but its save fails
  assert.equal(room.match?.status, 'finished');
  // Both vote, which ends the vote. Those saves fail too.
  for (const session of sessions) assert.deepEqual(service.castVote(session, { choiceId: at(sessions, 0).playerId }), { ok: true });
  assert.notEqual(room.vote?.endedAt, null);
  await nextTick();

  for (const session of sessions) assert.deepEqual(service.setRematchReady(session, { ready: true }), { ok: true });
  assert.deepEqual(service.startRematch(at(sessions, 0)), { ok: true });
  assert.deepEqual(pick(), { ok: true });
  written.length = 0;

  connection.isDown = false;
  saverClock.advance(saving.firstRetryMs); // the one retry after the failed save
  for (let tick = 0; tick < 10; tick += 1) await nextTick();
  // Until the first write, the stored first match still said in_progress, and a live
  // rematch with the same room code would have been refused.
  assert.deepEqual(logs, [`Room ${room.roomCode} could not save the match: MongoServerSelectionError`]);
  assert.deepEqual(written, ['first finished', 'rematch in_progress']);
  const stored = [...documents.values()].map(({ status, roomCode, matchNumber }) => [status, roomCode, matchNumber]);
  assert.deepEqual(stored, [
    ['finished', room.roomCode, 1],
    ['in_progress', room.roomCode, 2],
  ]);
});

test('the status line hears how long the newest save took, and how many failed since it last asked', async (t) => {
  const { store, saves } = makeManualStore();
  const { saver, start, pick, game, saverClock } = setUp(t, store);
  assert.deepEqual(saver.takeReport(), { last: null, failed: 0 });
  start();
  game.now += 400;
  at(saves, 0).finish();
  await nextTick();
  assert.deepEqual(saver.takeReport(), { last: { tookMs: 400, endedAt: game.now, ok: true }, failed: 0 });

  pick();
  game.now += 1_000;
  at(saves, 1).fail(unreachable());
  await nextTick();
  saverClock.advance(saving.firstRetryMs);
  at(saves, 2).fail(unreachable());
  await nextTick();
  const report = saver.takeReport();
  assert.equal(report.failed, 2);
  assert.equal(report.last?.ok, false);
  assert.equal(saver.takeReport().failed, 0, 'each failure is counted once');
});
