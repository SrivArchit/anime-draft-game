import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setImmediate as nextTick } from 'node:timers/promises';
import { attributes, clashTiming, roomTimes, timing } from '../../src/config/game.ts';
import { unfilledAttributes, type DraftCharacter } from '../../src/domain/match.ts';
import { buildCatalogue, type CharacterCatalogue } from '../../src/persistence/characterCatalogue.ts';
import { createMongoMatchStore } from '../../src/persistence/matchStore.ts';
import type { SavedMatch } from '../../src/persistence/savedMatch.ts';
import { loadRooms } from '../../src/rooms/loadRooms.ts';
import { createMatchSaver } from '../../src/rooms/matchSaver.ts';
import { buildRoomState } from '../../src/rooms/publicView.ts';
import type { Room } from '../../src/rooms/room.ts';
import { createRoomService, type RoomService } from '../../src/rooms/roomService.ts';
import { makeFakeClock } from './fakeClock.ts';
import { makeFakeCollection } from './fakeStores.ts';
import { noLuck } from './noLuck.ts';

const { restartGraceMs, turnBufferMs } = timing;

const makeCharacters = (anime: string, count: number, rating = 50) =>
  Array.from({ length: count }, (_, index) => ({
    slug: `${anime.toLowerCase()}-${index}`,
    name: `${anime} ${index}`,
    title: 'The Tester',
    anime,
    imageUrl: 'https://example.com/a.png',
    ratings: Object.fromEntries(attributes.map(({ key }) => [key, rating + index])),
    ratingVersion: 1,
  }));

const catalogue = buildCatalogue([...makeCharacters('Naruto', 12), ...makeCharacters('Bleach', 12)]);

/** Servers that share one stored collection. Starting a new one stands for a restart. */
function setUp(t: TestContext) {
  const logs: string[] = [];
  t.mock.method(console, 'warn', (text: string) => void logs.push(text));
  const time = { now: 1_800_000_000_000 };
  const { collection, find, documents } = makeFakeCollection();
  const store = createMongoMatchStore(collection);
  let next = 0;

  async function startServer(current: CharacterCatalogue = catalogue) {
    const clock = makeFakeClock();
    clock.now = time.now;
    const service = createRoomService({
      catalogue: current,
      attributes,
      now: () => clock.now,
      schedule: clock.schedule,
      randomInt: (max) => {
        next += 1;
        return next % max;
      },
      saver: createMatchSaver({ store, now: () => clock.now, schedule: makeFakeClock().schedule }),
      luck: noLuck,
      events: {
        roomChanged: () => {},
        notice: () => {},
        roomClosed: () => {},
        leftOut: () => {},
        failed: (action, error) => assert.fail(`${action}: ${error}`),
      },
    });
    const rooms = await loadRooms({ store, catalogue: current, now: time.now });
    service.restore(rooms);
    return { service, rooms, clock };
  }

  /** Plays on a server of its own, with Naruto characters only. */
  async function playMatch(playerCount: number, picks: number, { isVoteKept = false, howToWin = 'highest-score' } = {}) {
    const { service, clock } = await startServer();
    const host = service.createRoom({ username: 'Player 1' });
    assert.ok(host.ok);
    const { room } = host;
    const sessions = [host.session];
    for (let number = 2; number <= playerCount; number += 1) {
      const guest = service.joinRoom({ roomCode: room.roomCode, username: `Player ${number}` });
      assert.ok(guest.ok);
      sessions.push(guest.session);
    }
    service.updateSettings(host.session, { animeCategories: ['naruto'], howToWin });
    assert.deepEqual(service.startGame(host.session), { ok: true });
    for (let done = 0; done < picks; done += 1) pick(service, room);
    // A match played to the end has its vote first. Everyone votes for the first seat, which ends it.
    const { vote } = room;
    for (const session of isVoteKept ? [] : sessions) {
      if (vote?.endedAt === null) assert.deepEqual(service.castVote(session, { choiceId: host.session.playerId }), { ok: true });
    }
    await nextTick();
    assert.ok(room.gameId);
    const findSaved = () => find(room.gameId ?? '');
    assert.equal(findSaved()?.version, room.version);
    return { service, room, sessions, gameId: room.gameId, findSaved, clock };
  }
  return { time, logs, store, documents, startServer, playMatch };
}

/** The active player picks their first free attribute. */
function pick(service: RoomService, room: Room): void {
  const { match } = room;
  assert.ok(match?.turn);
  const { turnId, playerId } = match.turn;
  const filled = match.selections.filter((selection) => selection.playerId === playerId).map((s) => s.attributeKey);
  const attributeKey = attributes.find(({ key }) => !filled.includes(key))?.key ?? '';
  assert.deepEqual(service.selectAttribute({ roomCode: room.roomCode, playerId }, { turnId, attributeKey }), { ok: true });
}

/** A character from the catalogue also has its category. The rules never use it, so it isn't saved. */
function withoutCategory(character: DraftCharacter): DraftCharacter {
  const { slug, name, title, anime, imageUrl, ratings, ratingVersion } = character;
  return { slug, name, title, anime, imageUrl, ratings, ratingVersion };
}

function firstOf<T>(items: T[]): T {
  const [item] = items;
  assert.ok(item !== undefined);
  return item;
}

// --- What comes back ----------------------------------------------------------

test('a loaded match is the same, except that it waits for everyone', async (t) => {
  const { startServer, playMatch } = setUp(t);
  const { room } = await playMatch(3, 4);
  const { rooms, clock } = await startServer();
  const loaded = firstOf(rooms);

  assert.ok(room.match?.turn && loaded.match?.turn);
  assert.deepEqual(loaded.players, room.players);
  for (const field of ['roomCode', 'hostId', 'settings', 'gameId', 'matchStartedAt', 'matchEndedAt'] as const) {
    assert.deepEqual(loaded[field], room[field], field);
  }
  const fields = ['attributes', 'selections', 'poolTotals', 'poolSize', 'deck', 'recentlyDealt', 'turnMs', 'results'] as const;
  for (const field of fields) {
    assert.deepEqual(loaded.match[field], room.match[field], field);
  }
  assert.ok(room.match.turn.character);
  assert.deepEqual(loaded.match.turn.character, withoutCategory(room.match.turn.character));
  assert.equal(loaded.match.turn.turnId, room.match.turn.turnId);
  assert.equal(loaded.version, room.version + 1);

  assert.deepEqual([loaded.match.turn.deadlineAt, loaded.match.turn.pauseUsed], [null, true]);
  const { players, turn } = buildRoomState(loaded, attributes, clock.now);
  for (const player of players) {
    assert.deepEqual([player.connection, player.graceRemainingMs], ['reconnecting', restartGraceMs]);
  }
  assert.deepEqual([turn?.paused, turn?.remainingMs], [true, room.match.turnMs - turnBufferMs]);
});

test('draws come from the current characters, but the saved totals stay', async (t) => {
  const { startServer, playMatch } = setUp(t);
  const { room, sessions } = await playMatch(2, 1);
  // While the server was down, every Naruto character was replaced.
  const replaced = makeCharacters('Naruto', 11, 10).map((character) => ({ ...character, slug: `new-${character.slug}` }));
  const { service, rooms } = await startServer(buildCatalogue([...replaced, ...makeCharacters('Bleach', 12)]));
  const loaded = firstOf(rooms);

  assert.ok(room.match?.turn?.character);
  assert.deepEqual(loaded.match?.turn?.character, withoutCategory(room.match.turn.character), 'the current character stays');
  assert.deepEqual([loaded.match?.poolTotals, loaded.match?.poolSize], [room.match?.poolTotals, 12]);
  for (const session of sessions) assert.ok(service.reconnect(session).ok);
  for (let picks = 0; picks < 5; picks += 1) {
    pick(service, loaded);
    assert.match(loaded.match?.turn?.character.slug ?? '', /^new-naruto-/);
  }
});

test('after a restart, the same deck carries on in the same order', async (t) => {
  const { startServer, playMatch } = setUp(t);
  const { room, sessions, findSaved } = await playMatch(2, 4); // turn 5 is on, so 7 of 12 are left
  assert.ok(room.match);
  const { deck, recentlyDealt } = room.match;
  assert.equal(deck.length, 7);
  assert.deepEqual([findSaved()?.deck, findSaved()?.recentlyDealt], [deck, recentlyDealt], 'saved with the match');

  // While the server was down, one character still in the deck was taken out of the game.
  const removed = deck[2];
  const naruto = makeCharacters('Naruto', 12).filter(({ slug }) => slug !== removed);
  const { service, rooms } = await startServer(buildCatalogue([...naruto, ...makeCharacters('Bleach', 12)]));
  const loaded = firstOf(rooms);
  for (const session of sessions) assert.ok(service.reconnect(session).ok);

  const dealt: string[] = [];
  for (let picks = 0; picks < 6; picks += 1) {
    pick(service, loaded);
    dealt.push(loaded.match?.turn?.character?.slug ?? '');
  }
  assert.deepEqual(dealt, deck.filter((slug) => slug !== removed));

  // The next deck has the 11 that are left, and doesn't start with the last 5 dealt.
  // The match ends after turn 20, so 9 of them are dealt.
  const lastFive = dealt.slice(-5);
  const next: string[] = [];
  for (let picks = 0; picks < 9; picks += 1) {
    pick(service, loaded);
    next.push(loaded.match?.turn?.character?.slug ?? '');
  }
  assert.ok(!next.slice(0, 5).some((slug) => lastFive.includes(slug)), `${lastFive.join(' ')} | ${next.join(' ')}`);
  assert.equal(new Set(next).size, 9);
  assert.ok(next.every((slug) => naruto.some((character) => character.slug === slug)));
  assert.equal(loaded.match?.turn?.turnId, 20);
});

test('a match saved before there was a deck starts a new one', async (t) => {
  const { startServer, playMatch, documents } = setUp(t);
  const { gameId, sessions } = await playMatch(2, 1);
  const document = documents.get(gameId) as unknown as SavedMatch;
  Reflect.deleteProperty(document, 'deck');
  Reflect.deleteProperty(document, 'recentlyDealt');

  const { service, rooms } = await startServer();
  const loaded = firstOf(rooms);
  assert.deepEqual([loaded.match?.deck, loaded.match?.recentlyDealt], [[], []]);
  for (const session of sessions) assert.ok(service.reconnect(session).ok);
  pick(service, loaded);
  assert.equal(loaded.match?.deck.length, 11);
});

test('a match with fewer than 10 characters left is logged and marked abandoned', async (t) => {
  const { startServer, playMatch, logs } = setUp(t);
  const { gameId, findSaved } = await playMatch(2, 1);
  const naruto = { key: 'naruto', name: 'Naruto', characterCount: 9 };
  const characters = makeCharacters('Naruto', 9).map((character) => ({ ...character, categoryKey: 'naruto' }));
  const { rooms } = await startServer({ characters, categories: [naruto] });
  assert.deepEqual(rooms, []);
  assert.equal(findSaved()?.status, 'abandoned');
  assert.deepEqual(logs, [`The saved match ${gameId} was not loaded: Only 9 characters are left in its categories.`]);
});

test('exactly 10 characters are enough', async (t) => {
  const { startServer, playMatch } = setUp(t);
  await playMatch(2, 1);
  const { rooms } = await startServer(buildCatalogue(makeCharacters('Naruto', 10)));
  assert.equal(firstOf(rooms).match?.pool.length, 10);
});

test('a finished match keeps its results, even if its characters are gone', async (t) => {
  const { time, startServer, playMatch } = setUp(t);
  const { room, sessions } = await playMatch(2, 2 * attributes.length);
  time.now += roomTimes.endedMatchMs - 1;
  const { service, rooms, clock } = await startServer(buildCatalogue(makeCharacters('Bleach', 12)));
  const loaded = firstOf(rooms);
  assert.deepEqual(loaded.match?.results, room.match?.results);
  assert.ok(service.reconnect(firstOf(sessions)).ok);
  assert.equal(buildRoomState(loaded, attributes, clock.now).status, 'finished');

  // It still closes 10 minutes after the end, not 10 minutes after the restart.
  service.closeExpiredRooms();
  assert.ok(service.findRoom(loaded.roomCode));
  clock.advance(1);
  service.closeExpiredRooms();
  assert.equal(service.findRoom(loaded.roomCode), undefined);
});

test('matches from more than 10 minutes ago stay closed', async (t) => {
  const { time, startServer, playMatch } = setUp(t);
  const live = await playMatch(2, 1);
  const finished = await playMatch(2, 2 * attributes.length);
  time.now += roomTimes.keepSavedMs + 1;
  const { rooms } = await startServer();
  assert.deepEqual(rooms, []);
  assert.equal(live.findSaved()?.status, 'abandoned');
  assert.equal(finished.findSaved()?.status, 'finished', 'a finished match keeps its record');
});

test("a match that can't be read is abandoned, and the others still load", async (t) => {
  const { startServer, playMatch, documents, logs } = setUp(t);
  const broken = await playMatch(2, 1);
  const good = await playMatch(2, 1);
  const document = documents.get(broken.gameId) as unknown as SavedMatch;
  Object.assign(firstOf(document.selections), { rating: 'not a number' });

  const { rooms } = await startServer();
  assert.deepEqual(rooms.map(({ gameId }) => gameId), [good.gameId]);
  assert.equal(broken.findSaved()?.status, 'abandoned');
  const problem = 'The record has a problem at: selections.0.rating';
  assert.deepEqual(logs.filter((line) => line.includes(broken.gameId)).slice(-1), [
    `The saved match ${broken.gameId} was not loaded: ${problem}`,
  ]);
});

test('a match saved before characters had titles still loads', async (t) => {
  const { startServer, playMatch, documents } = setUp(t);
  const { gameId } = await playMatch(2, 1);
  const document = documents.get(gameId) as unknown as SavedMatch;
  assert.ok(document.turn?.character);
  for (const { character } of [...document.selections, { character: document.turn.character }]) {
    Reflect.deleteProperty(character, 'title');
  }

  const { rooms } = await startServer();
  const { match } = firstOf(rooms);
  assert.deepEqual([match?.selections[0]?.character.title, match?.turn?.character?.title], ['', '']);
});

test('a failed query is an error, never an empty list', async (t) => {
  const { store } = setUp(t);
  const broken = { ...store, load: () => Promise.reject(new Error('broken on purpose')) };
  await assert.rejects(loadRooms({ store: broken, catalogue, now: 0 }), /broken on purpose/);
});

// --- After loading ------------------------------------------------------------

test('if nobody returns within 60 seconds, the match is abandoned', async (t) => {
  const { startServer, playMatch } = setUp(t);
  const { findSaved } = await playMatch(3, 2);
  const { rooms, clock } = await startServer();
  const loaded = firstOf(rooms);
  clock.advance(restartGraceMs - 1);
  assert.equal(loaded.match?.status, 'in_progress');
  clock.advance(1);
  assert.equal(loaded.match?.status, 'abandoned');
  await nextTick();
  assert.equal(findSaved()?.status, 'abandoned');
});

test('if one player returns, they win when the 60 seconds are over', async (t) => {
  const { startServer, playMatch } = setUp(t);
  const { sessions } = await playMatch(2, 2);
  const { service, rooms, clock } = await startServer();
  const second = sessions[1];
  assert.ok(second && service.reconnect(second).ok);
  clock.advance(restartGraceMs);
  const results = firstOf(rooms).match?.results;
  assert.deepEqual([results?.endReason, results?.winnerIds], ['walkover', [second.playerId]]);
});

test('a player with a full profile has no countdown after a restart', async (t) => {
  const { startServer, playMatch } = setUp(t);
  await playMatch(2, 2 * attributes.length - 1); // the first player is full, the second has one left
  const { rooms } = await startServer();
  const players = firstOf(rooms).match?.players.map(({ connection, graceEndsAt }) => [connection, graceEndsAt !== null]);
  assert.deepEqual(players, [
    ['offline', false],
    ['reconnecting', true],
  ]);
});

test('a server that keeps crashing gives up on a match that nobody returns to', async (t) => {
  const { time, startServer, playMatch } = setUp(t);
  const { findSaved } = await playMatch(2, 1);
  for (let restarts = 0; restarts < 2; restarts += 1) {
    time.now += roomTimes.keepSavedMs / 2;
    assert.equal((await startServer()).rooms.length, 1);
  }
  time.now += 1;
  assert.equal((await startServer()).rooms.length, 0);
  assert.equal(findSaved()?.status, 'abandoned');
});

// --- The vote --------------------------------------------------------------------

test('an open vote survives a restart with its votes, gets its 30 seconds again, and still keeps the results back', async (t) => {
  const { startServer, playMatch, time } = setUp(t);
  const { service, sessions } = await playMatch(3, 3 * attributes.length, { isVoteKept: true });
  const [host, rin] = sessions;
  assert.ok(host && rin);
  assert.deepEqual(service.castVote(rin, { choiceId: host.playerId }), { ok: true });
  await nextTick();

  time.now += 20_000;
  const restarted = await startServer();
  const loaded = firstOf(restarted.rooms);
  assert.equal(loaded.rematch, null, 'the rematch comes after the vote');
  assert.deepEqual(loaded.vote?.ballots, [{ voterId: rin.playerId, choiceId: host.playerId }]);
  const view = buildRoomState(loaded, attributes, restarted.clock.now);
  assert.equal(view.status, 'voting');
  assert.equal(view.results, null);
  assert.deepEqual(view.vote, { isOpen: true, remainingMs: timing.voteMs, votedIds: [rin.playerId] });
  for (const player of view.players) {
    assert.deepEqual([player.connection, player.graceRemainingMs], ['reconnecting', timing.resultsSeatMs]);
  }

  // The host comes back and hasn't voted, so the vote waits for its time.
  assert.ok(restarted.service.reconnect(host).ok);
  restarted.clock.advance(timing.voteMs - 1);
  assert.equal(loaded.vote?.endedAt, null);
  restarted.clock.advance(1);
  assert.equal(loaded.vote?.endedAt, restarted.clock.now);
  const after = buildRoomState(loaded, attributes, restarted.clock.now);
  assert.equal(after.status, 'finished');
  assert.notEqual(after.results, null);
  assert.deepEqual(after.vote, {
    isOpen: false,
    counts: sessions.map(({ playerId }) => ({ playerId, votes: playerId === host.playerId ? 1 : 0 })),
    verdict: loaded.match?.results?.winnerIds.includes(host.playerId) ? 'right' : 'wrong',
  });
  assert.notEqual(after.rematch, null);
});

// --- After a rematch ------------------------------------------------------------

test('the ready list and the rematch settings survive a restart', async (t) => {
  const { startServer, playMatch, time } = setUp(t);
  const { service, room, sessions, findSaved } = await playMatch(3, 3 * attributes.length);
  const [host, rin, sora] = sessions;
  assert.ok(host && rin && sora);
  assert.deepEqual(service.setRematchReady(rin, { ready: true }), { ok: true });
  assert.deepEqual(service.setRematchReady(sora, { ready: true }), { ok: true });
  assert.deepEqual(service.updateSettings(host, { turnSeconds: 20, howToWin: 'lowest-score' }), { ok: true });
  await nextTick();
  const before = findSaved();
  assert.ok(before);

  time.now += 60_000;
  const restarted = await startServer();
  const loaded = firstOf(restarted.rooms);
  assert.deepEqual(loaded.rematch?.readyIds, [rin.playerId, sora.playerId]);
  assert.deepEqual(loaded.rematch?.settings, { mode: 'normal', howToWin: 'lowest-score', maxPlayers: 4, turnSeconds: 20, animeCategories: ['naruto'] });
  assert.deepEqual(loaded.settings, room.settings); // the finished match's own
  // Everyone gets the results page's 2 minutes to return.
  for (const player of buildRoomState(loaded, attributes, restarted.clock.now).players) {
    assert.deepEqual([player.connection, player.graceRemainingMs], ['reconnecting', timing.resultsSeatMs]);
  }
  // The stored match and its results are as they were.
  const after = findSaved();
  for (const field of ['status', 'players', 'selections', 'winnerIds', 'results', 'settings', 'completedAt'] as const) {
    assert.deepEqual(after?.[field], before[field], field);
  }

  // Rin and Sora come back. The host doesn't, so the role moves after 10 seconds.
  assert.ok(restarted.service.reconnect(rin).ok);
  assert.ok(restarted.service.reconnect(sora).ok);
  restarted.clock.advance(timing.graceMs);
  assert.equal(loaded.hostId, rin.playerId);
  assert.deepEqual(restarted.service.startRematch(rin), { ok: true });
  assert.deepEqual(loaded.players.map(({ playerId }) => playerId), [rin.playerId, sora.playerId]);
});

test('after a rematch, a restart brings back only the room\'s newest match', async (t) => {
  const { startServer, playMatch, documents } = setUp(t);
  const { service, room, sessions, gameId } = await playMatch(2, 2 * attributes.length);
  const results = structuredClone(room.match?.results);
  for (const session of sessions) service.setRematchReady(session, { ready: true });
  assert.deepEqual(service.startRematch(firstOf(sessions)), { ok: true });
  pick(service, room);
  pick(service, room);
  for (let tick = 0; tick < 5; tick += 1) await nextTick();

  const stored = [...documents.values()];
  assert.deepEqual(stored.map(({ _id, status }) => [_id, status]), [
    [gameId, 'finished'],
    [room.gameId, 'in_progress'],
  ]);
  assert.deepEqual(stored[0]?.results, results?.ranking);

  const { rooms } = await startServer();
  const loaded = firstOf(rooms);
  assert.equal(rooms.length, 1);
  assert.equal(loaded.gameId, room.gameId);
  assert.equal(loaded.matchNumber, 2);
  assert.equal(loaded.match?.selections.length, 2);
});

// --- Modes ----------------------------------------------------------------------

test('a match saved before there were modes loads as Normal, with no teams', async (t) => {
  const { startServer, playMatch, documents } = setUp(t);
  const { gameId, room } = await playMatch(2, 2 * attributes.length); // finished, with the rematch offered
  const document = documents.get(gameId) as unknown as SavedMatch;
  assert.ok(document.rematch);
  Reflect.deleteProperty(document.settings, 'mode');
  Reflect.deleteProperty(document.rematch.settings, 'mode');
  Reflect.deleteProperty(document, 'teamResults');
  for (const player of document.players) Reflect.deleteProperty(player, 'team');

  const { rooms } = await startServer();
  const loaded = firstOf(rooms);
  assert.equal(loaded.settings.mode, 'normal');
  assert.equal(loaded.rematch?.settings.mode, 'normal');
  assert.equal(loaded.match?.mode, 'normal');
  assert.deepEqual(loaded.match?.players.map(({ team }) => team), [null, null]);
  assert.deepEqual(loaded.players.map(({ team, wantsToSwitch }) => [team, wantsToSwitch]), [
    [null, false],
    [null, false],
  ]);
  assert.deepEqual(loaded.match?.results, room.match?.results);
  assert.equal(loaded.match?.results?.teams, null);
});

test('a match saved before there were ways to win loads as Highest score', async (t) => {
  const { startServer, playMatch, documents } = setUp(t);
  const { gameId, room } = await playMatch(2, 2 * attributes.length); // finished, with the rematch offered
  const document = documents.get(gameId) as unknown as SavedMatch;
  assert.ok(document.rematch);
  Reflect.deleteProperty(document.settings, 'howToWin');
  Reflect.deleteProperty(document.rematch.settings, 'howToWin');

  const { rooms } = await startServer();
  const loaded = firstOf(rooms);
  assert.equal(loaded.settings.howToWin, 'highest-score');
  assert.equal(loaded.rematch?.settings.howToWin, 'highest-score');
  assert.equal(loaded.match?.howToWin, 'highest-score');
  assert.deepEqual(loaded.match?.results, room.match?.results);
});

test('a match saved before there was a Clash loads with no rounds, and none won', async (t) => {
  const { startServer, playMatch, documents } = setUp(t);
  const { gameId, room } = await playMatch(2, 2 * attributes.length);
  const document = documents.get(gameId) as unknown as SavedMatch;
  for (const key of ['clash', 'clashRounds'] as const) Reflect.deleteProperty(document, key);
  for (const entry of document.results) Reflect.deleteProperty(entry, 'roundsWon');

  const { rooms } = await startServer();
  const loaded = firstOf(rooms);
  assert.equal(loaded.clash, null);
  assert.equal(loaded.match?.results?.rounds, null);
  assert.ok(loaded.match?.results?.ranking.every(({ roundsWon }) => roundsWon === null));
  assert.deepEqual(loaded.match?.results, room.match?.results);
  assert.notEqual(loaded.rematch, null);
});

test('a Clash survives a restart: the same round starts again from its look, with its points and Skips', async (t) => {
  const { startServer, playMatch, time } = setUp(t);
  const { room, sessions, clock, service } = await playMatch(2, 2 * attributes.length, { howToWin: 'clash' });
  const [host, rin] = sessions;
  assert.ok(host && rin && room.clash && room.match?.results?.rounds);
  const rounds = structuredClone(room.match.results.rounds);
  assert.equal(room.vote, null, 'no vote with a Clash');
  // To the second round's result, where Rin presses Skip.
  clock.advance(clashTiming.lookMs + clashTiming.resultMs + clashTiming.lookMs);
  assert.deepEqual([room.clash.round, room.clash.phase], [1, 'result']);
  assert.deepEqual(service.skipClash(rin), { ok: true });
  await nextTick();

  time.now += 20_000;
  const restarted = await startServer();
  const loaded = firstOf(restarted.rooms);
  assert.deepEqual(loaded.clash, { round: 1, phase: 'look', phaseEndsAt: time.now + clashTiming.lookMs, skippedIds: [rin.playerId], endedAt: null });
  assert.deepEqual(loaded.match?.results?.rounds, rounds, 'the rounds keep their order');
  assert.equal(loaded.rematch, null, 'the rematch comes after the Clash');
  const view = buildRoomState(loaded, attributes, restarted.clock.now);
  assert.deepEqual([view.status, view.results], ['clash', null]);
  assert.deepEqual([view.clash?.round, view.clash?.phase, view.clash?.past], [2, 'look', rounds.slice(0, 1)]);
  for (const player of view.players) assert.deepEqual([player.connection, player.graceRemainingMs], ['reconnecting', timing.resultsSeatMs]);

  // The host comes back and watches to the end: the second round again, and the rest.
  assert.ok(restarted.service.reconnect(host).ok);
  restarted.clock.advance((rounds.length - 1) * (clashTiming.lookMs + clashTiming.resultMs) - clashTiming.resultMs);
  assert.equal(loaded.clash?.endedAt, null, 'the last result is still on show');
  restarted.clock.advance(clashTiming.resultMs);
  assert.equal(loaded.clash?.endedAt, restarted.clock.now);
  const after = buildRoomState(loaded, attributes, restarted.clock.now);
  assert.deepEqual([after.status, after.clash, after.results?.rounds], ['finished', null, rounds]);
  assert.notEqual(after.rematch, null);
});

test('a live match keeps its way to win through a restart', async (t) => {
  const { startServer, playMatch, documents } = setUp(t);
  const { gameId } = await playMatch(2, 3, { howToWin: 'lowest-score' }); // three picks in
  assert.equal((documents.get(gameId) as unknown as SavedMatch).settings.howToWin, 'lowest-score');

  const { rooms } = await startServer();
  const loaded = firstOf(rooms);
  assert.equal(loaded.settings.howToWin, 'lowest-score');
  assert.equal(loaded.match?.howToWin, 'lowest-score');
  assert.equal(loaded.match?.status, 'in_progress');
});

test('a live turn saved before there were suggestions loads without one', async (t) => {
  const { startServer, playMatch, documents } = setUp(t);
  const { gameId } = await playMatch(2, 3);
  const document = documents.get(gameId) as unknown as SavedMatch;
  assert.ok(document.turn);
  Reflect.deleteProperty(document.turn, 'suggestion');

  const { rooms } = await startServer();
  const loaded = firstOf(rooms);
  assert.equal(loaded.match?.status, 'in_progress');
  assert.equal(loaded.match?.turn?.suggestion, null);
});

test('a Team duel survives a restart: the mode, the teams, who placed each pick and the suggestion', async (t) => {
  const { startServer } = setUp(t);
  const { service } = await startServer();
  const created = service.createRoom({ username: 'Player 1' });
  assert.ok(created.ok);
  const { room } = created;
  const sessions = [created.session];
  for (const username of ['Player 2', 'Player 3', 'Player 4']) {
    const joined = service.joinRoom({ roomCode: room.roomCode, username });
    assert.ok(joined.ok);
    sessions.push(joined.session);
  }
  assert.deepEqual(service.updateSettings(created.session, { mode: 'team-duel', animeCategories: ['naruto'] }), { ok: true });
  assert.deepEqual(service.startGame(created.session), { ok: true });
  for (let picks = 0; picks < 5; picks += 1) pickForTeam(service, room); // players 1, 3, 2, 4 and 1
  // Player 4 suggests a free attribute to player 3, whose turn it is.
  const [picker, suggester] = [sessions[2]?.playerId ?? '', sessions[3]];
  assert.ok(room.match?.turn && suggester);
  const suggested = unfilledAttributes(room.match, picker)[1]?.key ?? '';
  assert.deepEqual(service.suggestAttribute(suggester, { turnId: room.match.turn.turnId, attributeKey: suggested }), { ok: true });
  await nextTick();

  const first = await startServer();
  const loaded = firstOf(first.rooms);
  assert.deepEqual(loaded.match?.turn?.suggestion, { playerId: suggester.playerId, attributeKey: suggested }, 'saved with the turn');
  assert.equal(loaded.settings.mode, 'team-duel');
  assert.equal(loaded.match?.mode, 'team-duel');
  assert.deepEqual(loaded.match?.players.map(({ team }) => team), [1, 1, 2, 2]);
  assert.deepEqual(loaded.players.map(({ team }) => team), [1, 1, 2, 2]);
  assert.deepEqual(loaded.match?.selections, room.match?.selections);
  assert.equal(loaded.match?.turn?.playerId, sessions[2]?.playerId, 'the 6th turn is Team 2’s first player’s');

  for (const session of sessions) assert.ok(first.service.reconnect(session).ok);
  while (loaded.match?.turn) pickForTeam(first.service, loaded);
  assert.equal(loaded.match?.status, 'finished');
  assert.equal(loaded.vote, null, 'no vote');
  const results = structuredClone(loaded.match?.results);
  assert.equal(results?.teams?.length, 2);
  await nextTick();

  // A second restart, on the results page.
  const second = await startServer();
  const shown = firstOf(second.rooms);
  assert.deepEqual(shown.match?.results, results);
  assert.equal(shown.rematch?.settings.mode, 'team-duel');
});

test('the next match’s teams survive a restart on the results page', async (t) => {
  const { startServer, documents } = setUp(t);
  const { service, room, sessions } = await playTeamDuel(startServer);
  const [one, two, three] = sessions;
  assert.ok(one && two && three);
  // Player 2 waits to switch, player 3 asks too, and they swap. Then player 1 waits.
  for (const session of [two, three, one]) assert.deepEqual(service.switchTeam(session, { wants: true }), { ok: true });
  assert.deepEqual(service.setRematchReady(three, { ready: true }), { ok: true });
  await nextTick();
  const lineup = structuredClone(room.rematch?.lineup);
  assert.deepEqual(lineup?.map(({ team, wantsToSwitch }) => [team, wantsToSwitch]), [
    [1, true],
    [1, false],
    [2, false],
    [2, false],
  ]);
  assert.deepEqual(lineup?.map(({ playerId }) => playerId), [0, 2, 1, 3].map((index) => sessions[index]?.playerId));

  const restarted = await startServer();
  const loaded = firstOf(restarted.rooms);
  assert.deepEqual(loaded.rematch?.lineup, lineup);
  assert.deepEqual(loaded.rematch?.readyIds, [three.playerId]);
  assert.deepEqual(loaded.players.map(({ team }) => team), [1, 1, 2, 2], 'the finished match keeps its teams');

  // A rematch saved before there was a lineup gets the finished match's players and teams.
  const document = documents.get(room.gameId ?? '') as unknown as SavedMatch;
  assert.ok(document.rematch);
  Reflect.deleteProperty(document.rematch, 'lineup');
  const older = firstOf((await startServer()).rooms);
  assert.deepEqual(
    older.rematch?.lineup,
    sessions.map(({ playerId }, seat) => ({ playerId, team: seat < 2 ? 1 : 2, wantsToSwitch: false })),
  );
});

/** A Team duel played to the end on a server of its own. Players 1 and 2 are Team 1, and 3 and 4 Team 2. */
async function playTeamDuel(startServer: (current?: CharacterCatalogue) => Promise<{ service: RoomService }>) {
  const { service } = await startServer();
  const created = service.createRoom({ username: 'Player 1' });
  assert.ok(created.ok);
  const { room } = created;
  const sessions = [created.session];
  for (const username of ['Player 2', 'Player 3', 'Player 4']) {
    const joined = service.joinRoom({ roomCode: room.roomCode, username });
    assert.ok(joined.ok);
    sessions.push(joined.session);
  }
  assert.deepEqual(service.updateSettings(created.session, { mode: 'team-duel', animeCategories: ['naruto'] }), { ok: true });
  assert.deepEqual(service.startGame(created.session), { ok: true });
  while (room.match?.turn) pickForTeam(service, room);
  assert.ok(room.rematch);
  return { service, room, sessions };
}

/** The active player fills their team's first free attribute. */
function pickForTeam(service: RoomService, room: Room): void {
  const { match } = room;
  assert.ok(match?.turn);
  const { turnId, playerId } = match.turn;
  const team = match.players.find((player) => player.playerId === playerId)?.team;
  const builders = match.players.filter((player) => player.team === team).map((player) => player.playerId);
  const filled = match.selections.filter((selection) => builders.includes(selection.playerId)).map((s) => s.attributeKey);
  const attributeKey = attributes.find(({ key }) => !filled.includes(key))?.key ?? '';
  assert.deepEqual(service.selectAttribute({ roomCode: room.roomCode, playerId }, { turnId, attributeKey }), { ok: true });
}

// --- Mega draft --------------------------------------------------------------------

// Naruto has enough characters for the 30 open cards.
const bigCatalogue = buildCatalogue([...makeCharacters('Naruto', 35), ...makeCharacters('Bleach', 12)]);

/** A Mega draft of 2 against 2 on Naruto, started on a server of its own. Players 1 and 2 are Team 1. */
async function startMegaDraft(startServer: (current?: CharacterCatalogue) => Promise<{ service: RoomService; clock: { advance: (ms: number) => void } }>) {
  const { service, clock } = await startServer(bigCatalogue);
  const created = service.createRoom({ username: 'Player 1' });
  assert.ok(created.ok);
  const { room } = created;
  const sessions = [created.session];
  for (const username of ['Player 2', 'Player 3', 'Player 4']) {
    const joined = service.joinRoom({ roomCode: room.roomCode, username });
    assert.ok(joined.ok);
    sessions.push(joined.session);
  }
  assert.deepEqual(service.updateSettings(created.session, { mode: 'mega-draft', animeCategories: ['naruto'] }), { ok: true });
  assert.deepEqual(service.startGame(created.session), { ok: true });
  return { service, clock, room, sessions };
}

/** The active player takes the first free card into their team's first free attribute. */
function takeForTeam(service: RoomService, room: Room): void {
  const { match } = room;
  assert.ok(match?.turn);
  const { turnId, playerId } = match.turn;
  const attributeKey = unfilledAttributes(match, playerId)[0]?.key ?? '';
  const taken = match.selections.map(({ character }) => character.characterId);
  const characterId = match.openCards.find((id) => !taken.includes(id)) ?? '';
  assert.deepEqual(service.takeCard({ roomCode: room.roomCode, playerId }, { turnId, characterId, attributeKey }), { ok: true });
}

test('a Mega draft restarted during the look keeps its cards and order, and everyone gets 15 seconds again', async (t) => {
  const { startServer, time } = setUp(t);
  const { room, sessions } = await startMegaDraft(startServer);
  const saved = structuredClone(room.match);
  assert.ok(saved?.lookEndsAt);
  await nextTick();

  time.now += 9_000; // the server was down for 9 seconds
  const restarted = await startServer(bigCatalogue);
  const loaded = firstOf(restarted.rooms);
  assert.equal(loaded.match?.mode, 'mega-draft');
  assert.deepEqual(loaded.match?.openCards, saved.openCards);
  assert.deepEqual(loaded.match?.order, saved.order);
  assert.equal(loaded.match?.lookEndsAt, time.now + 15_000);
  assert.equal(loaded.match?.turn, null);

  for (const session of sessions) assert.ok(restarted.service.reconnect(session).ok);
  restarted.clock.advance(15_000);
  const { match } = restarted.service.findRoom(loaded.roomCode) ?? {};
  assert.equal(match?.turn?.playerId, saved.order[0], 'the chosen player still starts');
});

test('a Mega draft restarted mid-match keeps the taken cards, the order of play and the suggested card', async (t) => {
  const { startServer } = setUp(t);
  const { service, clock, room, sessions } = await startMegaDraft(startServer);
  clock.advance(15_000);
  for (let picks = 0; picks < 3; picks += 1) takeForTeam(service, room);
  const { match } = room;
  assert.ok(match?.turn);
  const picker = match.players.find(({ playerId }) => playerId === match.turn?.playerId);
  const mate = match.players.find(({ team, playerId }) => team === picker?.team && playerId !== picker?.playerId);
  const mateSession = sessions.find(({ playerId }) => playerId === mate?.playerId);
  assert.ok(mateSession);
  const taken = match.selections.map(({ character }) => character.characterId);
  const suggested = match.openCards.find((id) => !taken.includes(id)) ?? '';
  assert.deepEqual(service.suggestCard(mateSession, { turnId: match.turn.turnId, characterId: suggested }), { ok: true });
  const saved = structuredClone(match);
  await nextTick();

  const restarted = await startServer(bigCatalogue);
  const loaded = firstOf(restarted.rooms);
  assert.deepEqual(loaded.match?.openCards, saved.openCards);
  assert.deepEqual(loaded.match?.order, saved.order);
  assert.deepEqual(loaded.match?.selections, saved.selections);
  assert.deepEqual(loaded.match?.turn?.suggestedCard, saved.turn?.suggestedCard);
  assert.equal(loaded.match?.turn?.playerId, saved.turn?.playerId);
  assert.equal(loaded.match?.lookEndsAt, null);

  for (const session of sessions) assert.ok(restarted.service.reconnect(session).ok);
  while (loaded.match?.turn) takeForTeam(restarted.service, loaded);
  assert.equal(loaded.match?.status, 'finished');
  assert.equal(loaded.vote, null, 'no vote');
  const cards = loaded.match?.selections.map(({ character }) => character.characterId) ?? [];
  assert.equal(new Set(cards).size, 2 * attributes.length, 'no card was taken twice');
});

test('a Mega draft whose open cards are gone from the game is logged and abandoned', async (t) => {
  const { startServer, logs, documents } = setUp(t);
  const { clock, room } = await startMegaDraft(startServer);
  clock.advance(15_000);
  await nextTick();
  const { gameId } = room;
  // Only 12 Naruto characters are left, too few open cards for the 20 picks to come.
  const { rooms } = await startServer(buildCatalogue([...makeCharacters('Naruto', 12), ...makeCharacters('Bleach', 12)]));
  assert.deepEqual(rooms, []);
  assert.equal((documents.get(gameId ?? '') as unknown as SavedMatch).status, 'abandoned');
  assert.deepEqual(logs, [`The saved match ${gameId} was not loaded: Too few open cards are left to finish the match.`]);
});

// --- Bid war -----------------------------------------------------------------------

/** A Bid war of 2 against 2 on Naruto. Players 1 and 2 are Team 1. */
async function startBidWar(startServer: ReturnType<typeof setUp>['startServer']) {
  const { service, clock } = await startServer(bigCatalogue);
  const created = service.createRoom({ username: 'Player 1' });
  assert.ok(created.ok);
  const { room } = created;
  const sessions = [created.session];
  for (const username of ['Player 2', 'Player 3', 'Player 4']) {
    const joined = service.joinRoom({ roomCode: room.roomCode, username });
    assert.ok(joined.ok);
    sessions.push(joined.session);
  }
  assert.deepEqual(service.updateSettings(created.session, { mode: 'bid-war', animeCategories: ['naruto'] }), { ok: true });
  assert.deepEqual(service.startGame(created.session), { ok: true });
  return { service, clock, room, sessions };
}

/** Both sides bid and place, with player 1's side always paying 3. */
function playRound(service: RoomService, room: Room): void {
  const number = room.match?.round?.number;
  while (room.match?.round && room.match.round.number === number) {
    const { match } = room;
    const { round } = match;
    assert.ok(round);
    const side = round.sides.find(({ isDone }) => !isDone);
    if (!side) return; // the last look
    const slot = unfilledAttributes(match, side.playerId)[0]?.key ?? '';
    const amount = side === round.sides[0] ? Math.min(3, side.coins) : 0;
    const choice = round.step === 'bid' ? { step: 'bid' as const, amount } : round.step === 'pick' ? { step: 'pick' as const, card: 'face-down' as const } : { step: 'place' as const, attributeKey: slot };
    assert.deepEqual(service.lockChoice({ roomCode: room.roomCode, playerId: side.playerId }, { stepId: round.stepId, choice }), { ok: true });
  }
}

test('a Bid war restarted in the middle of the bidding keeps the coins, both cards, the locked bid, the amount being set and the suggestion', async (t) => {
  const { startServer, time } = setUp(t);
  const { service, clock, room, sessions } = await startBidWar(startServer);
  playRound(service, room);
  playRound(service, room);
  const { match } = room;
  const round = match?.round;
  assert.ok(match && round);
  const [setting, locked] = round.sides;
  const mate = sessions.find(({ playerId }) => playerId !== setting.playerId && match.players.find((player) => player.playerId === playerId)?.team === match.players.find((player) => player.playerId === setting.playerId)?.team);
  assert.ok(mate);
  await nextTick();
  const { stepId } = round;
  const as = (playerId: string) => ({ roomCode: room.roomCode, playerId });
  assert.deepEqual(service.lockChoice(as(locked.playerId), { stepId, choice: { step: 'bid', amount: 17 } }), { ok: true });
  await nextTick();
  // From here on nothing gets a new version, so the time alone says which save is newer.
  const { version } = room;
  clock.advance(1_000);
  assert.deepEqual(service.setBid(as(setting.playerId), { stepId, amount: 44 }), { ok: true });
  await nextTick();
  clock.advance(1_000);
  assert.deepEqual(service.suggestChoice(mate, { stepId, choice: { step: 'bid', amount: 21 } }), { ok: true });
  await nextTick();
  assert.equal(room.version, version);
  const saved = structuredClone(match);
  assert.ok(saved.round);

  time.now += 9_000;
  const restarted = await startServer(bigCatalogue);
  const loaded = firstOf(restarted.rooms);
  assert.ok(loaded.match?.round);
  const known = ({ sides, open, faceDown, hint, number, step }: NonNullable<typeof saved.round>) => ({
    // The lobby's category isn't a part of the match, so it isn't saved.
    ...{ open: { ...open, categoryKey: '' }, faceDown: { ...faceDown, categoryKey: '' }, hint, number, step },
    sides: sides.map(({ pause: _, ...side }) => side),
  });
  assert.deepEqual(known(loaded.match.round), known(saved.round));
  assert.deepEqual(loaded.match.deck, saved.deck);
  assert.deepEqual(loaded.match.selections, saved.selections);
  assert.deepEqual(loaded.match.round.sides.map(({ bid }) => bid), [44, 17]);
  assert.equal(loaded.match.round.deadlineAt, null, 'it waits for the player who is still bidding');

  for (const session of sessions) assert.ok(restarted.service.reconnect(session).ok);
  assert.equal(loaded.match.round.deadlineAt, restarted.clock.now + 15_000 + turnBufferMs, 'the step has its full time again');
  // Nobody touches it, so the amount from before the restart counts.
  restarted.clock.advance(15_000 + turnBufferMs);
  assert.deepEqual([loaded.match.round.step, loaded.match.round.sides[0].coins], ['pick', 100 - 6 - 44]);
  while (loaded.match.round && loaded.match.round.number < attributes.length) playRound(restarted.service, loaded);
  playRound(restarted.service, loaded);
  restarted.clock.advance(5_000);
  assert.deepEqual([loaded.match.status, loaded.match.round], ['finished', null]);
});

test('a Bid war remembers through a restart who ran out of coins', async (t) => {
  const { startServer } = setUp(t);
  const { service, room } = await startBidWar(startServer);
  const round = room.match?.round;
  assert.ok(room.match && round);
  const [side] = round.sides;
  assert.deepEqual(service.lockChoice({ roomCode: room.roomCode, playerId: side.playerId }, { stepId: round.stepId, choice: { step: 'bid', amount: 100 } }), { ok: true });
  playRound(service, room);
  await nextTick();
  const { broke } = room.match;
  assert.equal(broke.length, 2, 'the whole team');
  assert.ok(broke.some((entry) => entry.playerId === side.playerId && entry.round === 1));
  const restarted = await startServer(bigCatalogue);
  assert.deepEqual(firstOf(restarted.rooms).match?.broke, broke);
});

test('a Bid war with too few characters left in the game is logged and abandoned, and the log names none of them', async (t) => {
  const { startServer, logs } = setUp(t);
  const { service, room } = await startBidWar(startServer);
  playRound(service, room);
  await nextTick();
  const { rooms } = await startServer(buildCatalogue([...makeCharacters('Naruto', 12), ...makeCharacters('Bleach', 12)]));
  assert.deepEqual(rooms, []);
  assert.deepEqual(logs, [`The saved match ${room.gameId} was not loaded: Too few characters are left to finish the match.`]);
});

test('a Team duel saved before Mega draft existed loads, with its order of play worked out from the seats', async (t) => {
  const { startServer, documents } = setUp(t);
  const { service } = await startServer();
  const created = service.createRoom({ username: 'Player 1' });
  assert.ok(created.ok);
  const { room } = created;
  const sessions = [created.session];
  for (const username of ['Player 2', 'Player 3', 'Player 4']) {
    const joined = service.joinRoom({ roomCode: room.roomCode, username });
    assert.ok(joined.ok);
    sessions.push(joined.session);
  }
  assert.deepEqual(service.updateSettings(created.session, { mode: 'team-duel', animeCategories: ['naruto'] }), { ok: true });
  assert.deepEqual(service.startGame(created.session), { ok: true });
  for (let picks = 0; picks < 3; picks += 1) pickForTeam(service, room);
  await nextTick();

  const document = documents.get(room.gameId ?? '') as unknown as SavedMatch;
  assert.ok(document.turn);
  for (const key of ['openCards', 'lookEndsAt', 'order']) Reflect.deleteProperty(document, key);
  Reflect.deleteProperty(document.turn, 'suggestedCard');

  const restarted = await startServer();
  const loaded = firstOf(restarted.rooms);
  assert.deepEqual(loaded.match?.order, [0, 2, 1, 3].map((index) => sessions[index]?.playerId), 'Team 1 first, then turn about');
  assert.deepEqual([loaded.match?.openCards, loaded.match?.lookEndsAt, loaded.match?.turn?.suggestedCard], [[], null, null]);
  assert.equal(loaded.match?.turn?.playerId, sessions[3]?.playerId, 'the 4th turn is Team 2’s second player’s');
});
