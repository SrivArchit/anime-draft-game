// Play again and Start rematch on the results page, through the room service.

import type { Session } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributes, roomTimes, timing } from '../../src/config/game.ts';
import { freshStart } from '../../src/domain/deck.ts';
import { findPlayer } from '../../src/domain/match.ts';
import { buildCatalogue } from '../../src/persistence/characterCatalogue.ts';
import type { Room } from '../../src/rooms/room.ts';
import { createRoomService } from '../../src/rooms/roomService.ts';
import { makeFakeClock } from './fakeClock.ts';
import { noSaver } from './fakeStores.ts';
import { noLuck } from './noLuck.ts';

const makeCharacters = (anime: string, count: number) =>
  Array.from({ length: count }, (_, index) => ({
    slug: `${anime.toLowerCase()}-${index}`,
    name: `${anime} ${index}`,
    title: '',
    anime,
    imageUrl: 'https://example.com/a.png',
    ratings: Object.fromEntries(attributes.map(({ key }) => [key, 40 + index])),
    ratingVersion: 1,
  }));

// Two anime with 12 characters each, and Special Mentions with only 3.
const catalogue = buildCatalogue([
  ...makeCharacters('Naruto', 12),
  ...makeCharacters('Bleach', 12),
  ...makeCharacters('Monster', 3),
]);

const accepted = { ok: true };
const refused = (code: string) => ({ ok: false, code });

/** A room service on a fake clock. It names players by username in everything it records. */
function setUp() {
  const clock = makeFakeClock();
  const announced: string[] = [];
  let next = 0;
  const names = new Map<string, string>();
  const nameOf = (playerId: string) => names.get(playerId) ?? playerId;

  const service = createRoomService({
    catalogue,
    attributes,
    now: () => clock.now,
    schedule: clock.schedule,
    saver: noSaver,
    luck: noLuck,
    randomInt: (max) => {
      next += 7;
      return next % max;
    },
    events: {
      roomChanged: () => announced.push('state'),
      notice: (_room, { type, playerId }) => announced.push(`${type} ${nameOf(playerId)}`),
      roomClosed: () => announced.push('closed'),
      leftOut: (_room, playerIds) => announced.push(`left out ${playerIds.map(nameOf).join(', ')}`),
      failed: (action, error) => assert.fail(`${action}: ${error}`),
    },
  });

  /** Plays a whole match with these players, in seat order. The first one is the host. */
  function finishMatch(...usernames: string[]) {
    const [first = 'Archit', ...others] = usernames;
    const created = service.createRoom({ username: first });
    assert.ok(created.ok);
    const { room } = created;
    const sessions = new Map<string, Session>([[first, created.session]]);
    for (const username of others) {
      const joined = service.joinRoom({ roomCode: room.roomCode, username });
      assert.ok(joined.ok);
      sessions.set(username, joined.session);
    }
    for (const [username, { playerId }] of sessions) names.set(playerId, username);
    const host = created.session;
    assert.deepEqual(service.updateSettings(host, { animeCategories: ['naruto'] }), accepted);
    assert.deepEqual(service.startGame(host), accepted);
    playToTheEnd(room);
    announced.length = 0;

    const as = (username: string): Session => {
      const session = sessions.get(username);
      assert.ok(session, username);
      return session;
    };
    return { room, as };
  }

  function playToTheEnd(room: Room): void {
    while (room.match?.turn) {
      const { turnId, playerId } = room.match.turn;
      const filled = room.match.selections.filter((pick) => pick.playerId === playerId).map((pick) => pick.attributeKey);
      const attributeKey = attributes.find(({ key }) => !filled.includes(key))?.key ?? '';
      assert.deepEqual(service.selectAttribute({ roomCode: room.roomCode, playerId }, { turnId, attributeKey }), accepted);
    }
    assert.equal(room.match?.status, 'finished');
    endVote(room);
  }

  /** Everyone who is here votes for the first seat, which ends the vote. With nobody here, its time runs out. */
  function endVote(room: Room): void {
    const { match, vote } = room;
    if (!match || !vote) return;
    const here = match.players.filter(({ status, connection }) => status === 'active' && connection === 'connected');
    const choiceId = match.players.find(({ status }) => status === 'active')?.playerId ?? '';
    for (const { playerId } of here) assert.deepEqual(service.castVote({ roomCode: room.roomCode, playerId }, { choiceId }), accepted);
    if (vote.endedAt === null) clock.advance(timing.voteMs);
    assert.notEqual(vote.endedAt, null);
  }

  const ready = (session: Session, isReady = true) => service.setRematchReady(session, { ready: isReady });
  const seats = (room: Room) => room.players.map(({ playerId }) => nameOf(playerId));
  const readyNames = (room: Room) => room.rematch?.readyIds.map(nameOf);
  const hostName = (room: Room) => nameOf(room.hostId);

  return { service, clock, announced, finishMatch, playToTheEnd, ready, seats, readyNames, hostName };
}

// --- Getting ready ------------------------------------------------------------

test('a finished match offers a rematch with the same settings', () => {
  const { finishMatch } = setUp();
  const { room } = finishMatch('Archit', 'Rin');
  assert.deepEqual(room.rematch?.readyIds, []);
  assert.deepEqual(room.rematch?.settings, room.settings);
  assert.notEqual(room.rematch?.settings, room.settings); // a copy, so the old match's settings can't change
});

test('Play again marks a player ready, everyone sees it, and it can be undone', () => {
  const { finishMatch, ready, readyNames, announced } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin', 'Sora');
  assert.deepEqual(ready(as('Rin')), accepted);
  assert.deepEqual(ready(as('Archit')), accepted);
  assert.deepEqual(readyNames(room), ['Rin', 'Archit']);
  assert.deepEqual(announced, ['state', 'state']);

  assert.deepEqual(ready(as('Rin')), accepted); // a second click changes nothing
  assert.deepEqual(announced, ['state', 'state']);
  assert.deepEqual(ready(as('Rin'), false), accepted);
  assert.deepEqual(readyNames(room), ['Archit']);
  assert.deepEqual(announced, ['state', 'state', 'state']);
});

test('Play again only works on the results page of a finished match', () => {
  const { service, finishMatch, ready } = setUp();
  const lobby = service.createRoom({ username: 'Archit' });
  assert.ok(lobby.ok);
  assert.deepEqual(ready(lobby.session), refused('GAME_NOT_ACTIVE'));
  assert.deepEqual(service.startRematch(lobby.session), refused('GAME_NOT_ACTIVE'));

  const { room, as } = finishMatch('Rin', 'Sora');
  ready(as('Rin'));
  ready(as('Sora'));
  assert.deepEqual(service.startRematch(as('Rin')), accepted);
  assert.equal(room.match?.status, 'in_progress');
  assert.deepEqual(ready(as('Sora')), refused('GAME_ALREADY_STARTED'));
});

// --- Starting -------------------------------------------------------------------

test('a rematch is a new match in the same room, with a new saved match', () => {
  const { service, finishMatch, ready } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin');
  const { roomCode, gameId, match: oldMatch, hostId } = room;
  assert.ok(oldMatch);
  const oldResults = JSON.stringify([oldMatch.results, oldMatch.selections, oldMatch.players]);

  ready(as('Archit'));
  ready(as('Rin'));
  assert.deepEqual(service.startRematch(as('Archit')), accepted);

  assert.equal(room.roomCode, roomCode);
  assert.equal(room.hostId, hostId);
  assert.notEqual(room.gameId, gameId);
  assert.equal(room.matchNumber, 2);
  assert.equal(room.matchEndedAt, null);
  assert.equal(room.rematch, null);
  assert.notEqual(room.match, oldMatch);
  assert.equal(room.match?.status, 'in_progress');
  assert.deepEqual(room.match?.selections, []);
  // The old match and its results stay as they were.
  assert.equal(JSON.stringify([oldMatch.results, oldMatch.selections, oldMatch.players]), oldResults);
});

test('only the host can start, once the host and one more player are ready', () => {
  const { service, finishMatch, ready } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin', 'Sora');
  assert.deepEqual(service.startRematch(as('Archit')), refused('NOT_READY'));
  ready(as('Rin'));
  ready(as('Sora'));
  assert.deepEqual(service.startRematch(as('Rin')), refused('NOT_HOST'));
  assert.deepEqual(service.startRematch(as('Archit')), refused('NOT_READY'));

  ready(as('Rin'), false);
  ready(as('Sora'), false);
  ready(as('Archit'));
  assert.deepEqual(service.startRematch(as('Archit')), refused('NOT_ENOUGH_PLAYERS'));
  assert.equal(room.matchNumber, 1);
});

test('two players: both play the rematch to the end', () => {
  const { service, finishMatch, ready, playToTheEnd, seats } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin');
  ready(as('Rin'));
  ready(as('Archit'));
  assert.deepEqual(service.startRematch(as('Archit')), accepted);
  assert.deepEqual(seats(room), ['Archit', 'Rin']);
  playToTheEnd(room);
  assert.equal(room.match?.selections.length, 2 * attributes.length);
});

test('four players, one not ready: the other three play, and the fourth seat is freed', () => {
  const { service, finishMatch, ready, seats, announced } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin', 'Sora', 'Kai');
  const rin = as('Rin');
  ready(as('Kai'));
  ready(as('Archit'));
  ready(as('Sora'));
  announced.length = 0;

  assert.deepEqual(service.startRematch(as('Archit')), accepted);
  // Seats keep their order and close the gap.
  assert.deepEqual(seats(room), ['Archit', 'Sora', 'Kai']);
  assert.deepEqual(room.match?.players.map(({ seat }) => seat), [0, 1, 2]);
  // Rin is told first, so they never get the new match's state.
  assert.deepEqual(announced, ['left out Rin', 'state']);
  // Rin's seat and token no longer work.
  assert.deepEqual(service.reconnect(rin), { ok: false, reason: 'INVALID_SESSION' });
  assert.deepEqual(service.setRematchReady(rin, { ready: true }), refused('NOT_IN_ROOM'));
});

test('a ready player who is offline when the host starts is left out', () => {
  const { service, finishMatch, ready, seats, announced } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin', 'Sora');
  ready(as('Archit'));
  ready(as('Rin'));
  ready(as('Sora'));
  service.dropPlayer(as('Sora'));
  assert.deepEqual(room.rematch?.readyIds.length, 3); // still ready, for 2 minutes
  announced.length = 0;

  assert.deepEqual(service.startRematch(as('Archit')), accepted);
  assert.deepEqual(seats(room), ['Archit', 'Rin']);
  assert.deepEqual(announced, ['left out Sora', 'state']);
});

test('Start pressed twice creates only one match', () => {
  const { service, finishMatch, ready } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin');
  ready(as('Archit'));
  ready(as('Rin'));
  assert.deepEqual(service.startRematch(as('Archit')), accepted);
  const { match, gameId } = room;
  assert.deepEqual(service.startRematch(as('Archit')), refused('GAME_ALREADY_STARTED'));
  assert.equal(room.match, match);
  assert.equal(room.gameId, gameId);
  assert.equal(room.matchNumber, 2);
});

test('two rematches in a row', () => {
  const { service, finishMatch, ready, playToTheEnd } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin');
  const gameIds = [room.gameId];
  for (const number of [2, 3]) {
    ready(as('Archit'));
    ready(as('Rin'));
    assert.deepEqual(service.startRematch(as('Archit')), accepted);
    assert.equal(room.matchNumber, number);
    gameIds.push(room.gameId);
    playToTheEnd(room);
    assert.deepEqual(room.rematch?.readyIds, []); // each results page starts with nobody ready
  }
  assert.equal(new Set(gameIds).size, 3);
});

test('a rematch shuffles the whole pool again, but never starts with the last 5 dealt', () => {
  const { service, finishMatch, ready } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin');
  const lastDealt = (room.match?.recentlyDealt ?? []).slice(-freshStart);
  assert.equal(lastDealt.length, freshStart);

  ready(as('Archit'));
  ready(as('Rin'));
  service.startRematch(as('Archit'));
  const { match } = room;
  assert.ok(match?.turn?.character);
  const dealtFirst = [match.turn.character.slug, ...match.deck].slice(0, freshStart);
  assert.deepEqual(dealtFirst.filter((slug) => lastDealt.includes(slug)), []);
  // Every Naruto character is in the new deck, including the ones dealt last match.
  const wholeDeck = [match.turn.character.slug, ...match.deck].sort();
  assert.deepEqual(wholeDeck, catalogue.characters.filter(({ anime }) => anime === 'Naruto').map(({ slug }) => slug).sort());
});

// --- Settings -------------------------------------------------------------------

test('the host can change how to win for the rematch, and the finished match keeps its own', () => {
  const { service, finishMatch, ready } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin');
  assert.deepEqual(service.updateSettings(as('Rin'), { howToWin: 'lowest-score' }), refused('NOT_HOST'));
  assert.deepEqual(service.updateSettings(as('Archit'), { howToWin: 'fewest-picks' }), refused('INVALID_SETTINGS'));
  assert.deepEqual(service.updateSettings(as('Archit'), { howToWin: 'lowest-score' }), accepted);
  assert.equal(room.rematch?.settings.howToWin, 'lowest-score');
  assert.equal(room.settings.howToWin, 'highest-score');
  assert.equal(room.match?.howToWin, 'highest-score');

  ready(as('Archit'));
  ready(as('Rin'));
  service.startRematch(as('Archit'));
  assert.equal(room.settings.howToWin, 'lowest-score');
  assert.equal(room.match?.howToWin, 'lowest-score');
});

test('the host can change the rematch\'s anime and turn length, with the lobby\'s checks', () => {
  const { service, finishMatch, ready, announced } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin');
  const oldSettings = structuredClone(room.settings);

  assert.deepEqual(service.updateSettings(as('Rin'), { turnSeconds: 20 }), refused('NOT_HOST'));
  assert.deepEqual(service.updateSettings(as('Archit'), { turnSeconds: 12 }), refused('INVALID_SETTINGS'));
  assert.deepEqual(service.updateSettings(as('Archit'), { animeCategories: ['one-piece'] }), refused('INVALID_SETTINGS'));
  assert.deepEqual(service.updateSettings(as('Archit'), { animeCategories: [] }), refused('INVALID_SETTINGS'));
  // The rematch has only the players who are ready, so the seat count stays.
  assert.deepEqual(service.updateSettings(as('Archit'), { maxPlayers: 3 }), refused('INVALID_SETTINGS'));
  assert.deepEqual(announced, []);

  assert.deepEqual(service.updateSettings(as('Archit'), { turnSeconds: 20, animeCategories: ['bleach'] }), accepted);
  assert.deepEqual(announced, ['state']);
  assert.deepEqual(room.rematch?.settings, { mode: 'normal', howToWin: 'highest-score', maxPlayers: 4, turnSeconds: 20, animeCategories: ['bleach'] });
  assert.deepEqual(room.settings, oldSettings); // the finished match keeps its own

  ready(as('Archit'));
  ready(as('Rin'));
  service.startRematch(as('Archit'));
  assert.deepEqual(room.settings, { mode: 'normal', howToWin: 'highest-score', maxPlayers: 4, turnSeconds: 20, animeCategories: ['bleach'] });
  assert.equal(room.match?.turn?.character?.anime, 'Bleach');
  assert.equal(room.match?.turnMs, 20_000 + timing.turnBufferMs);
});

test('a rematch needs enough characters in the chosen anime', () => {
  const { service, finishMatch, ready } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin');
  assert.deepEqual(service.updateSettings(as('Archit'), { animeCategories: ['special-mentions'] }), accepted);
  ready(as('Archit'));
  ready(as('Rin'));
  assert.deepEqual(service.startRematch(as('Archit')), refused('POOL_TOO_SMALL'));
  assert.equal(room.matchNumber, 1);
});

// --- Leaving, dropping and the host -------------------------------------------

test('a player who leaves the results page is no longer ready', () => {
  const { service, finishMatch, ready, readyNames, announced } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin', 'Sora');
  ready(as('Rin'));
  ready(as('Sora'));
  announced.length = 0;
  assert.deepEqual(service.leaveRoom(as('Rin')), accepted);
  assert.deepEqual(readyNames(room), ['Sora']);
  assert.deepEqual(announced, ['player_left Rin', 'state']);
  // They keep their place in the results.
  assert.equal(findPlayer(room.match ?? assert.fail(), as('Rin').playerId).status, 'active');
});

test('the host leaving gives the role to the lowest connected seat at once', () => {
  const { service, finishMatch, ready, hostName, announced } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin', 'Sora');
  ready(as('Archit'));
  ready(as('Sora'));
  service.dropPlayer(as('Rin'));
  announced.length = 0;

  service.leaveRoom(as('Archit'));
  assert.equal(hostName(room), 'Sora'); // Rin is away, so the role skips Rin
  assert.deepEqual(announced, ['player_left Archit', 'state', 'host_changed Sora']);
  assert.deepEqual(service.startRematch(as('Sora')), refused('NOT_ENOUGH_PLAYERS'));
});

test('a host who drops keeps their seat for 2 minutes, but loses the role after 10 seconds', () => {
  const { service, clock, finishMatch, ready, hostName, readyNames, announced } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin', 'Sora');
  ready(as('Archit'));
  service.dropPlayer(as('Archit'));
  clock.advance(timing.graceMs - 1);
  assert.equal(hostName(room), 'Archit');
  announced.length = 0;

  clock.advance(1);
  assert.equal(hostName(room), 'Rin');
  assert.deepEqual(announced, ['state', 'host_changed Rin']);
  assert.deepEqual(readyNames(room), ['Archit']); // the seat is still held

  // Back within the 2 minutes: still ready, but no longer the host.
  clock.advance(60_000);
  assert.ok(service.reconnect(as('Archit')).ok);
  assert.deepEqual(readyNames(room), ['Archit']);
  assert.equal(hostName(room), 'Rin');
});

test('a host who comes back within 10 seconds keeps the role', () => {
  const { service, clock, finishMatch, hostName } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin');
  service.dropPlayer(as('Archit'));
  clock.advance(timing.graceMs - 1);
  assert.ok(service.reconnect(as('Archit')).ok);
  clock.advance(timing.resultsSeatMs);
  assert.equal(hostName(room), 'Archit');
  assert.deepEqual(clock.pending(), []);
});

test('after 2 minutes away, a player loses their place for the rematch', () => {
  const { service, clock, finishMatch, ready, readyNames, announced } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin', 'Sora');
  ready(as('Archit'));
  ready(as('Sora'));
  service.dropPlayer(as('Sora'));
  clock.advance(timing.resultsSeatMs - 1);
  assert.deepEqual(readyNames(room), ['Archit', 'Sora']);
  announced.length = 0;

  clock.advance(1);
  assert.deepEqual(readyNames(room), ['Archit']);
  assert.deepEqual(announced, ['player_left Sora', 'state']);
  const sora = findPlayer(room.match ?? assert.fail(), as('Sora').playerId);
  assert.deepEqual([sora.status, sora.connection], ['active', 'offline']);
});

test('a host away with nobody else here passes the role to the first player back', () => {
  const { service, clock, finishMatch, hostName, announced } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin');
  service.dropPlayer(as('Rin'));
  service.dropPlayer(as('Archit'));
  clock.advance(30_000);
  assert.equal(hostName(room), 'Archit'); // nobody to give it to
  announced.length = 0;

  assert.ok(service.reconnect(as('Rin')).ok);
  assert.equal(hostName(room), 'Rin');
  assert.deepEqual(announced, ['state', 'player_reconnected Rin', 'host_changed Rin']);
});

test('a reload while ready keeps the player ready', () => {
  const { service, finishMatch, ready, readyNames } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin');
  ready(as('Rin'));
  service.dropPlayer(as('Rin'));
  assert.ok(service.reconnect(as('Rin')).ok);
  assert.deepEqual(readyNames(room), ['Rin']);
  ready(as('Archit'));
  assert.deepEqual(service.startRematch(as('Archit')), accepted);
});

test('a forfeited player can\'t get ready, and is left out of the rematch', () => {
  const { service, finishMatch, ready, seats, announced, playToTheEnd } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin', 'Sora');
  // The first match is played to the end, so Sora forfeits the second one.
  ready(as('Archit'));
  ready(as('Rin'));
  ready(as('Sora'));
  service.startRematch(as('Archit'));
  service.leaveRoom(as('Sora'));
  playToTheEnd(room);
  assert.deepEqual(service.reconnect(as('Sora')), { ok: false, reason: 'FORFEITED' });
  assert.deepEqual(ready(as('Sora')), refused('GAME_NOT_ACTIVE'));

  ready(as('Archit'));
  ready(as('Rin'));
  announced.length = 0;
  assert.deepEqual(service.startRematch(as('Archit')), accepted);
  assert.deepEqual(seats(room), ['Archit', 'Rin']);
  assert.deepEqual(announced, ['left out Sora', 'state']);
});

test('a walkover leaves one player, who can\'t start a rematch alone', () => {
  const { service, finishMatch, ready } = setUp();
  const { room, as } = finishMatch('Archit', 'Rin');
  service.leaveRoom(as('Rin'));
  ready(as('Archit'));
  assert.deepEqual(service.startRematch(as('Archit')), refused('NOT_ENOUGH_PLAYERS'));
  assert.equal(room.matchNumber, 1);
});

test('an abandoned match offers no rematch', () => {
  const { service, clock } = setUp();
  const created = service.createRoom({ username: 'Archit' });
  assert.ok(created.ok);
  const joined = service.joinRoom({ roomCode: created.room.roomCode, username: 'Rin' });
  assert.ok(joined.ok);
  service.startGame(created.session);
  service.dropPlayer(created.session);
  service.dropPlayer(joined.session);
  clock.advance(timing.graceMs);
  assert.equal(created.room.match?.status, 'abandoned');
  assert.equal(created.room.rematch, null);
  assert.deepEqual(service.setRematchReady(joined.session, { ready: true }), refused('GAME_NOT_ACTIVE'));
});

// --- Closing ----------------------------------------------------------------------

test('the room stays open 10 minutes after the last Play again, undo or setting change', () => {
  const { service, clock, finishMatch, ready, announced } = setUp();
  const { as } = finishMatch('Archit', 'Rin');
  clock.advance(9 * 60_000);
  ready(as('Rin'));
  clock.advance(9 * 60_000);
  service.updateSettings(as('Archit'), { turnSeconds: 10 });
  clock.advance(roomTimes.endedMatchMs - 1);
  service.closeExpiredRooms();
  assert.ok(!announced.includes('closed'));

  clock.advance(1);
  service.closeExpiredRooms();
  assert.ok(announced.includes('closed'));
});
