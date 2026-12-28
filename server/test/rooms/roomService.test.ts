import { sessionSchema, type RoomNotice, type Session } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { attributes, roomTimes } from '../../src/config/game.ts';
import type { RandomInt } from '../../src/domain/match.ts';
import { buildCatalogue } from '../../src/persistence/characterCatalogue.ts';
import type { Room } from '../../src/rooms/room.ts';
import { createRoomService, type EnterResult } from '../../src/rooms/roomService.ts';
import { makeFakeClock } from './fakeClock.ts';
import { noSaver } from './fakeStores.ts';
import { noLuck } from './noLuck.ts';

const makeCharacters = (anime: string, count: number) =>
  Array.from({ length: count }, (_, index) => ({
    slug: `${anime.toLowerCase()}-${index}`,
    name: `${anime} ${index}`,
    title: 'The Tester',
    anime,
    imageUrl: 'https://example.com/a.png',
    ratings: Object.fromEntries(attributes.map(({ key }) => [key, 50 + index])),
    ratingVersion: 1,
  }));

// Two categories with 10 characters each, and Special Mentions with only 3.
const catalogue = buildCatalogue([
  ...makeCharacters('Bleach', 10),
  ...makeCharacters('Naruto', 10),
  ...makeCharacters('Monster', 3),
]);

/** Returns the given numbers in order, then counts upwards. */
function makeRandomInt(numbers: number[] = []): RandomInt {
  let next = 0;
  return (max) => {
    next += 1;
    return (numbers.shift() ?? next) % max;
  };
}

/** A room service with a fake clock that records everything it announces. */
function setUp(randomInt: RandomInt = makeRandomInt()) {
  const clock = makeFakeClock();
  const announced: string[] = [];
  const service = createRoomService({
    catalogue,
    attributes,
    now: () => clock.now,
    schedule: clock.schedule,
    saver: noSaver,
    luck: noLuck,
    randomInt,
    events: {
      roomChanged: (room) => announced.push(`state ${room.version}`),
      notice: (_room, notice: RoomNotice) => announced.push(`${notice.type} ${notice.playerId}`),
      roomClosed: (room) => announced.push(`closed ${room.roomCode}`),
      leftOut: (_room, playerIds) => announced.push(`left out ${playerIds.join(' ')}`),
      failed: (action, error) => assert.fail(`${action}: ${error}`),
    },
  });

  function enter(result: EnterResult): { session: Session; room: Room } {
    assert.ok(result.ok, 'expected to get into the room');
    return result;
  }

  /** Makes a room with the given players. The first one is the host. */
  function makeRoom(...usernames: string[]) {
    const [first = 'Host', ...others] = usernames;
    const host = enter(service.createRoom({ username: first }));
    const { roomCode } = host.session;
    const guests = others.map((username) => enter(service.joinRoom({ roomCode, username })).session);
    announced.length = 0;
    return { room: host.room, roomCode, host: host.session, guests };
  }

  return { service, clock, announced, enter, makeRoom };
}

const refused = (code: string) => ({ ok: false, code });
const accepted = { ok: true };
const seats = (room: Room) => room.players.map(({ username }) => username);

function firstOf<T>(items: T[]): T {
  const [item] = items;
  assert.ok(item !== undefined);
  return item;
}

/** The active player picks their first free attribute. */
function pickOnce({ service }: ReturnType<typeof setUp>, room: Room) {
  const turn = room.match?.turn;
  assert.ok(turn);
  const filled = room.match?.selections.filter(({ playerId }) => playerId === turn.playerId).map((s) => s.attributeKey);
  const attributeKey = attributes.find(({ key }) => !filled?.includes(key))?.key ?? '';
  return service.selectAttribute({ roomCode: room.roomCode, playerId: turn.playerId }, { turnId: turn.turnId, attributeKey });
}

// --- Creating and joining ---------------------------------------------------

test('a new room has the default settings and its creator as host', () => {
  const { room, host, roomCode } = setUp().makeRoom('Archit');
  assert.match(roomCode, /^[A-HJKMNP-Z2-9]{6}$/);
  assert.equal(room.hostId, host.playerId);
  assert.equal(room.match, null);
  assert.deepEqual(room.settings, {
    mode: 'normal',
    howToWin: 'highest-score',
    maxPlayers: 4,
    turnSeconds: 15,
    animeCategories: ['bleach', 'naruto', 'special-mentions'],
  });
});

test('a room code that is in use is never given out twice', () => {
  // The first 12 numbers make the same code twice. The second room must try again.
  const { service, enter } = setUp(makeRandomInt([1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
  const first = enter(service.createRoom({ username: 'Archit' })).session.roomCode;
  const second = enter(service.createRoom({ username: 'Rin' })).session.roomCode;
  assert.equal(first, 'BCDEFG');
  assert.equal(second, 'HJKMNP');
});

test('looking for a room code gives up after 100 tries instead of freezing the server', () => {
  // This random function once hung a test run: it repeats itself until the clock moves.
  const time = 1_000_000;
  let calls = 0;
  const { service } = setUp((max) => {
    calls += 1;
    return Math.floor(time / 7) % max;
  });
  assert.equal(service.createRoom({ username: 'Archit' }).ok, true);
  assert.equal(calls, 6);
  assert.throws(() => service.createRoom({ username: 'Rin' }), /No free room code after 100 tries/);
  assert.equal(calls, 6 + 100 * 6);
});

test('each player gets their own token, and the room keeps only its hash', () => {
  const { room, host, guests } = setUp().makeRoom('Archit', 'Rin');
  const sessions = [host, ...guests];
  for (const [index, session] of sessions.entries()) {
    assert.ok(sessionSchema.safeParse(session).success);
    assert.equal(room.players[index]?.tokenHash, createHash('sha256').update(session.token).digest('hex'));
    assert.ok(!JSON.stringify(room).includes(session.token));
  }
  assert.equal(new Set(sessions.map(({ token }) => token)).size, 2);
  assert.equal(new Set(sessions.map(({ playerId }) => playerId)).size, 2);
});

test('players join in seat order, and everyone is told', () => {
  const { service, announced, makeRoom } = setUp();
  const { room, roomCode } = makeRoom('Archit');
  const result = service.joinRoom({ roomCode, username: 'Rin' });
  assert.ok(result.ok);
  assert.deepEqual(seats(room), ['Archit', 'Rin']);
  assert.deepEqual(announced, ['state 2', `player_joined ${result.session.playerId}`]);
});

test('two players cannot take the last seat', () => {
  const { service, makeRoom } = setUp();
  const { room, roomCode, host } = makeRoom('Archit');
  service.updateSettings(host, { maxPlayers: 2 });

  const results = ['Rin', 'Sora'].map((username) => service.joinRoom({ roomCode, username }));
  assert.equal(results[0]?.ok, true);
  assert.deepEqual(results[1], refused('ROOM_FULL'));
  assert.deepEqual(seats(room), ['Archit', 'Rin']);
});

test('the same username is refused, however it is typed', () => {
  const { service, announced, makeRoom } = setUp();
  const { room, roomCode } = makeRoom('Archit');
  for (const username of ['Archit', 'ARCHIT', `Archit${String.fromCodePoint(0x200b)}`]) {
    assert.deepEqual(service.joinRoom({ roomCode, username }), refused('USERNAME_TAKEN'));
  }
  assert.equal(room.players.length, 1);
  assert.deepEqual(announced, []);

  // The same name is fine in another room.
  assert.equal(service.createRoom({ username: 'Archit' }).ok, true);
});

test('an unknown room and a started match cannot be joined', () => {
  const { service, makeRoom } = setUp();
  const { roomCode, host } = makeRoom('Archit', 'Rin');
  service.startGame(host);
  assert.deepEqual(service.joinRoom({ roomCode, username: 'Sora' }), refused('GAME_ALREADY_STARTED'));
  assert.deepEqual(service.joinRoom({ roomCode: 'ZZZZZZ', username: 'Sora' }), refused('ROOM_NOT_FOUND'));
});

// --- Settings ---------------------------------------------------------------

test('the host can change some settings and keep the rest', () => {
  const { service, announced, makeRoom } = setUp();
  const { room, host } = makeRoom('Archit');
  const changes = { turnSeconds: 20, animeCategories: ['naruto', 'bleach', 'naruto'] };
  assert.deepEqual(service.updateSettings(host, changes), accepted);
  assert.deepEqual(room.settings, { mode: 'normal', howToWin: 'highest-score', maxPlayers: 4, turnSeconds: 20, animeCategories: ['bleach', 'naruto'] });
  assert.deepEqual(announced, ['state 2']);
});

test('the host can choose how to win in every mode, and the match is won that way', () => {
  const { service, makeRoom } = setUp();
  const { room, host } = makeRoom('Archit', 'Rin');
  assert.deepEqual(service.updateSettings(host, { howToWin: 'most-picks' }), refused('INVALID_SETTINGS'));
  assert.deepEqual(service.updateSettings(host, { howToWin: 'lowest-score' }), accepted);
  // A new mode keeps it.
  for (const mode of ['team-duel', 'mega-draft', 'normal']) {
    assert.deepEqual(service.updateSettings(host, { mode }), accepted, mode);
    assert.equal(room.settings.howToWin, 'lowest-score', mode);
  }
  service.startGame(host);
  assert.equal(room.match?.howToWin, 'lowest-score');
});

test('only the host can change settings or start', () => {
  const { service, announced, makeRoom } = setUp();
  const { room, guests } = makeRoom('Archit', 'Rin');
  const guest = firstOf(guests);
  const before = structuredClone(room);
  assert.deepEqual(service.updateSettings(guest, { turnSeconds: 10 }), refused('NOT_HOST'));
  assert.deepEqual(service.startGame(guest), refused('NOT_HOST'));
  assert.deepEqual(room, before);
  assert.deepEqual(announced, []);
});

test('wrong settings are refused, and none of the request is applied', () => {
  const { service, announced, makeRoom } = setUp();
  const { room, host } = makeRoom('Archit', 'Rin', 'Sora');
  const before = structuredClone(room);
  const wrong = [
    { maxPlayers: 5 },
    { maxPlayers: 2 }, // three players are already here
    { turnSeconds: 12 },
    { animeCategories: [] },
    { animeCategories: ['naruto', 'one-piece'] },
    { turnSeconds: 20, maxPlayers: 5 },
  ];
  for (const changes of wrong) {
    assert.deepEqual(service.updateSettings(host, changes), refused('INVALID_SETTINGS'), JSON.stringify(changes));
  }
  assert.deepEqual(room, before);
  assert.deepEqual(announced, []);
});

// --- Starting and picking ---------------------------------------------------

test('starting twice makes only one match', () => {
  const { service, announced, makeRoom } = setUp();
  const { room, host } = makeRoom('Archit', 'Rin');
  const first = service.startGame(host);
  const match = room.match;
  const second = service.startGame(host);

  assert.deepEqual(first, accepted);
  assert.deepEqual(second, refused('GAME_ALREADY_STARTED'));
  assert.ok(match);
  assert.equal(room.match, match);
  assert.deepEqual(announced, ['state 3']);
});

test('a match needs two players and ten characters', () => {
  const { service, makeRoom } = setUp();
  const { room, roomCode, host } = makeRoom('Archit');
  assert.deepEqual(service.startGame(host), refused('NOT_ENOUGH_PLAYERS'));

  service.joinRoom({ roomCode, username: 'Rin' });
  service.updateSettings(host, { animeCategories: ['special-mentions'] });
  assert.deepEqual(service.startGame(host), refused('POOL_TOO_SMALL'));
  assert.equal(room.match, null);
});

test('a match uses the chosen settings, seats and categories', () => {
  const { service, makeRoom } = setUp();
  const { room, host, guests } = makeRoom('Archit', 'Rin');
  service.updateSettings(host, { turnSeconds: 10, animeCategories: ['naruto'] });
  service.startGame(host);

  assert.ok(room.match);
  assert.equal(room.match.turnMs, 11_500);
  assert.equal(room.match.poolSize, 10);
  assert.ok(room.match.pool.every(({ anime }) => anime === 'Naruto'));
  assert.deepEqual(
    room.match.players.map(({ playerId, seat }) => [playerId, seat]),
    [
      [host.playerId, 0],
      [firstOf(guests).playerId, 1],
    ],
  );
  assert.deepEqual(service.updateSettings(host, { turnSeconds: 20 }), refused('GAME_ALREADY_STARTED'));
});

test('a pick is announced once, and refused picks are not announced', () => {
  const { service, announced, makeRoom } = setUp();
  const { host, guests } = makeRoom('Archit', 'Rin');
  const guest = firstOf(guests);
  const pick = { turnId: 1, attributeKey: 'speed' };
  assert.deepEqual(service.selectAttribute(host, pick), refused('GAME_NOT_ACTIVE'));
  service.startGame(host);
  announced.length = 0;

  assert.deepEqual(service.selectAttribute(guest, pick), refused('NOT_YOUR_TURN'));
  assert.deepEqual(service.selectAttribute(host, { turnId: 1, attributeKey: 'luck' }), refused('UNKNOWN_ATTRIBUTE'));
  assert.deepEqual(announced, []);

  assert.deepEqual(service.selectAttribute(host, pick), accepted);
  assert.deepEqual(service.selectAttribute(host, pick), accepted); // the same click again
  assert.deepEqual(announced, ['state 4']);

  assert.deepEqual(service.selectAttribute(host, { turnId: 1, attributeKey: 'iq' }), refused('TURN_ENDED'));
  service.selectAttribute(guest, { turnId: 2, attributeKey: 'iq' });
  assert.deepEqual(service.selectAttribute(host, { turnId: 3, attributeKey: 'speed' }), refused('ATTRIBUTE_FILLED'));
});

test('a whole match can be played to the end', () => {
  const world = setUp();
  const { room, host } = world.makeRoom('Archit', 'Rin');
  world.service.startGame(host);
  for (let pick = 0; pick < attributes.length * 2; pick += 1) {
    assert.equal(room.matchEndedAt, null);
    world.clock.now += 1_000;
    assert.deepEqual(pickOnce(world, room), accepted);
  }
  assert.equal(room.match?.status, 'finished');
  assert.equal(room.match?.results?.endReason, 'completed');
  assert.equal(room.matchEndedAt, world.clock.now);
});

// --- Leaving ----------------------------------------------------------------

test('leaving the lobby closes the gap in the seats', () => {
  const { service, announced, makeRoom } = setUp();
  const { room, roomCode, host, guests } = makeRoom('Archit', 'Rin', 'Sora');
  const rin = firstOf(guests);
  service.leaveRoom(rin);
  assert.deepEqual(seats(room), ['Archit', 'Sora']);
  assert.equal(room.hostId, host.playerId);
  assert.deepEqual(announced, [`player_left ${rin.playerId}`, 'state 4']);

  // A newcomer sits behind the others, and the name is free again.
  service.joinRoom({ roomCode, username: 'Rin' });
  assert.deepEqual(seats(room), ['Archit', 'Sora', 'Rin']);
  assert.deepEqual(service.leaveRoom(rin), refused('NOT_IN_ROOM')); // the old Rin, not the new one
});

test('when the host leaves the lobby, the next seat becomes host', () => {
  const { service, announced, makeRoom } = setUp();
  const { room, host, guests } = makeRoom('Archit', 'Rin', 'Sora');
  const rin = firstOf(guests);
  service.leaveRoom(host);
  assert.equal(room.hostId, rin.playerId);
  assert.deepEqual(announced, [`player_left ${host.playerId}`, 'state 4', `host_changed ${rin.playerId}`]);
  assert.deepEqual(service.startGame(host), refused('NOT_IN_ROOM'));
  assert.deepEqual(service.startGame(rin), accepted);
});

test('the last player to leave a lobby closes it', () => {
  const { service, announced, makeRoom } = setUp();
  const { roomCode, host } = makeRoom('Archit');
  service.leaveRoom(host);
  assert.equal(service.findRoom(roomCode), undefined);
  assert.deepEqual(announced, [`closed ${roomCode}`]);
});

test('leaving a match forfeits, and the host role skips forfeited players', () => {
  const { service, announced, makeRoom } = setUp();
  const { room, host, guests } = makeRoom('Archit', 'Rin', 'Sora', 'Kai');
  const [rin, sora] = guests;
  assert.ok(rin && sora);
  service.startGame(host);
  service.leaveRoom(rin);
  assert.equal(room.hostId, host.playerId);
  announced.length = 0;

  service.leaveRoom(host);
  assert.equal(room.hostId, sora.playerId);
  assert.equal(room.players.length, 4); // forfeited players stay in the list
  assert.deepEqual(announced, [`player_forfeited ${host.playerId}`, 'state 7', `host_changed ${sora.playerId}`]);

  // Leaving again changes nothing.
  announced.length = 0;
  assert.deepEqual(service.leaveRoom(host), accepted);
  assert.deepEqual(announced, []);
});

test('the last player left wins, and everyone can leave the results', () => {
  const { service, announced, makeRoom } = setUp();
  const { room, host, guests } = makeRoom('Archit', 'Rin');
  const rin = firstOf(guests);
  service.startGame(host);
  service.leaveRoom(host);
  assert.equal(room.match?.results?.endReason, 'walkover');
  assert.deepEqual(room.match?.results?.winnerIds, [rin.playerId]);
  announced.length = 0;

  // Nobody is left to be host, so the role stays where it was.
  service.leaveRoom(rin);
  assert.equal(room.hostId, rin.playerId);
  assert.deepEqual(announced, [`player_left ${rin.playerId}`, 'state 5']);
  assert.deepEqual(room.match?.results?.winnerIds, [rin.playerId]);
});

// --- Closing ----------------------------------------------------------------

test('a lobby closes after 30 minutes without a join, leave or settings change', () => {
  const { service, clock, announced, makeRoom } = setUp();
  const { roomCode, host } = makeRoom('Archit');
  const waitAndCheck = (milliseconds: number) => {
    clock.now += milliseconds;
    service.closeExpiredRooms();
    return service.findRoom(roomCode) !== undefined;
  };
  const almost = roomTimes.idleLobbyMs - 1;
  assert.equal(roomTimes.idleLobbyMs, 30 * 60 * 1_000);

  // Each kind of activity starts the 30 minutes again.
  assert.equal(waitAndCheck(almost), true);
  const joined = service.joinRoom({ roomCode, username: 'Rin' });
  assert.ok(joined.ok);
  assert.equal(waitAndCheck(almost), true);
  service.updateSettings(host, { turnSeconds: 10 });
  assert.equal(waitAndCheck(almost), true);
  service.leaveRoom(joined.session);
  assert.equal(waitAndCheck(almost), true);

  announced.length = 0;
  assert.equal(waitAndCheck(1), false);
  assert.deepEqual(announced, [`closed ${roomCode}`]);
});

test('refused requests do not keep a lobby open', () => {
  const { service, clock, makeRoom } = setUp();
  const { roomCode, host } = makeRoom('Archit');
  clock.now += roomTimes.idleLobbyMs;
  service.updateSettings(host, { turnSeconds: 12 });
  service.joinRoom({ roomCode, username: 'Archit' });
  service.closeExpiredRooms();
  assert.equal(service.findRoom(roomCode), undefined);
});

test('a live match is never closed, and a finished one closes after 10 minutes', () => {
  const { service, clock, makeRoom } = setUp();
  const { roomCode, host } = makeRoom('Archit', 'Rin');
  service.startGame(host);
  clock.now += roomTimes.idleLobbyMs * 10;
  service.closeExpiredRooms();
  assert.ok(service.findRoom(roomCode));

  service.leaveRoom(host); // Rin wins by walkover
  clock.now += roomTimes.endedMatchMs - 1;
  service.closeExpiredRooms();
  assert.ok(service.findRoom(roomCode));
  clock.now += 1;
  service.closeExpiredRooms();
  assert.equal(service.findRoom(roomCode), undefined);
  assert.equal(roomTimes.endedMatchMs, 10 * 60 * 1_000);
});

test('if closing one room fails, the other rooms still close', () => {
  const failures: string[] = [];
  const clock = makeFakeClock();
  let closed = 0;
  const service = createRoomService({
    catalogue,
    attributes,
    now: () => clock.now,
    schedule: clock.schedule,
    saver: noSaver,
    luck: noLuck,
    randomInt: makeRandomInt(),
    events: {
      roomChanged: () => {},
      notice: () => {},
      leftOut: () => {},
      roomClosed: () => {
        closed += 1;
        if (closed === 1) throw new Error('broken on purpose');
      },
      failed: (action) => failures.push(action),
    },
  });
  const codes = ['Archit', 'Rin'].map((username) => {
    const result = service.createRoom({ username });
    assert.ok(result.ok);
    return result.session.roomCode;
  });

  clock.now += roomTimes.idleLobbyMs;
  service.closeExpiredRooms();
  assert.equal(closed, 2);
  assert.deepEqual(failures, ['Telling players that their room closed']);
  assert.deepEqual(codes.map((code) => service.findRoom(code)), [undefined, undefined]);
});

test('rooms do not affect each other', () => {
  const { service, makeRoom } = setUp();
  const one = makeRoom('Archit', 'Rin');
  const two = makeRoom('Archit', 'Rin');
  const before = structuredClone(two.room);

  // The right player with the wrong room is a stranger there.
  const stranger = { roomCode: two.roomCode, playerId: one.host.playerId };
  assert.deepEqual(service.startGame(stranger), refused('NOT_IN_ROOM'));
  service.startGame(one.host);
  service.leaveRoom(one.host);
  assert.deepEqual(two.room, before);
});
