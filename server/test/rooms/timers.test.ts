import type { Session } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributes, roomTimes, timing } from '../../src/config/game.ts';
import { findPlayer, type Match } from '../../src/domain/match.ts';
import { buildCatalogue } from '../../src/persistence/characterCatalogue.ts';
import type { Room } from '../../src/rooms/room.ts';
import { createRoomService } from '../../src/rooms/roomService.ts';
import { makeFakeClock } from './fakeClock.ts';
import { noSaver } from './fakeStores.ts';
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

/** A room service on a fake clock. It names players by username in everything it records. */
function setUp() {
  const clock = makeFakeClock();
  const announced: string[] = [];
  const failures: string[] = [];
  const random = { isBroken: false, next: 0 };
  const nameOf = (room: Room, playerId: string) =>
    room.players.find((player) => player.playerId === playerId)?.username ?? 'someone who left';

  const service = createRoomService({
    catalogue,
    attributes,
    now: () => clock.now,
    schedule: clock.schedule,
    saver: noSaver,
    luck: noLuck,
    randomInt: (max) => {
      if (random.isBroken) throw new Error('broken on purpose');
      random.next += 1;
      return random.next % max;
    },
    events: {
      roomChanged: () => announced.push('state'),
      notice: (room, { type, playerId }) => announced.push(`${type} ${nameOf(room, playerId)}`),
      roomClosed: () => announced.push('closed'),
      leftOut: () => announced.push('left out'),
      failed: (action, error) => failures.push(`${action}: ${error instanceof Error ? error.message : error}`),
    },
  });

  function makeRoom(...usernames: string[]) {
    const [first = 'Archit', ...others] = usernames;
    const created = service.createRoom({ username: first });
    assert.ok(created.ok);
    const sessions: Session[] = [created.session];
    for (const username of others) {
      const joined = service.joinRoom({ roomCode: created.session.roomCode, username });
      assert.ok(joined.ok);
      sessions.push(joined.session);
    }
    announced.length = 0;
    const session = (seat: number): Session => {
      const found = sessions[seat];
      assert.ok(found);
      return found;
    };
    return { room: created.room, session };
  }

  function makeMatch(...usernames: string[]) {
    const { room, session } = makeRoom(...usernames);
    assert.deepEqual(service.updateSettings(session(0), { turnSeconds: 10 }), { ok: true });
    assert.deepEqual(service.startGame(session(0)), { ok: true });
    announced.length = 0;
    assert.ok(room.match);
    return { room, match: room.match, session };
  }

  const isOpen = (room: Room) => service.findRoom(room.roomCode) === room;
  return { service, clock, announced, failures, random, makeRoom, makeMatch, isOpen };
}

const turnMs = 10_000 + timing.turnBufferMs;
const { graceMs } = timing;
const namesOf = (room: Room) => room.players.map(({ username }) => username);

function turnOf(match: Match) {
  assert.ok(match.turn, 'expected a live turn');
  return match.turn;
}

// --- Turns --------------------------------------------------------------------

test('when a turn times out, the server picks and the next turn gets full time', () => {
  const { clock, announced, makeMatch } = setUp();
  const { match, session } = makeMatch('Archit', 'Rin');
  assert.deepEqual(clock.pending(), [turnMs]);

  clock.advance(turnMs - 1);
  assert.equal(match.selections.length, 0);
  clock.advance(1);
  assert.equal(match.selections.length, 1);
  assert.equal(match.selections[0]?.source, 'auto');
  assert.deepEqual(announced, ['state', 'auto_picked Archit']);
  assert.equal(turnOf(match).playerId, session(1).playerId);
  assert.deepEqual(clock.pending(), [turnMs]);
});

test('a pick replaces the timer, so the old one never fires', () => {
  const { service, clock, makeMatch } = setUp();
  const { match, session } = makeMatch('Archit', 'Rin');
  clock.advance(8_000);
  service.selectAttribute(session(0), { turnId: 1, attributeKey: 'speed' });
  assert.deepEqual(clock.pending(), [turnMs]);
  clock.advance(turnMs - 1);
  assert.equal(match.selections.length, 1);
  assert.equal(clock.runs(), 0);
});

test('if nobody ever clicks, a full match still ends, after exactly 14 minutes and 20 seconds, and then the vote', () => {
  const { service, clock, makeRoom } = setUp();
  const { room, session } = makeRoom('Archit', 'Rin', 'Sora', 'Kai');
  service.updateSettings(session(0), { turnSeconds: 20 });
  service.startGame(session(0));
  clock.advance(860_000 - 1);
  assert.equal(room.match?.status, 'in_progress');
  clock.advance(1);
  assert.equal(room.match?.status, 'finished');
  assert.equal(room.match?.selections.length, 4 * attributes.length);
  assert.equal(room.matchEndedAt, clock.now);
  // Nobody votes either, so the results come after the vote's 30 seconds.
  assert.deepEqual(clock.pending(), [timing.voteMs]);
  assert.equal(room.rematch, null);
  clock.advance(timing.voteMs);
  assert.equal(room.vote?.endedAt, clock.now);
  assert.notEqual(room.rematch, null);
  assert.deepEqual(clock.pending(), []);
});

// --- Timers that fire early or do nothing -------------------------------------

test('a turn timer that fires early is set again, and then works once', () => {
  const { clock, announced, failures, makeMatch } = setUp();
  const { match } = makeMatch('Archit', 'Rin');
  clock.fireEarly(1);
  assert.equal(match.selections.length, 0);
  assert.deepEqual(announced, []);
  assert.deepEqual(clock.pending(), [1], 'the match would be frozen without a new timer');

  clock.advance(1);
  assert.equal(match.selections.length, 1);
  assert.equal(clock.runs(), 2);
  clock.advance(turnMs - 1);
  assert.equal(match.selections.length, 1);
  assert.deepEqual(failures, []);
});

test('a countdown that fires early is set again, and then works once', () => {
  const inMatch = setUp();
  const { match, session } = inMatch.makeMatch('Archit', 'Rin', 'Sora');
  inMatch.service.dropPlayer(session(0)); // pauses the turn, so only the countdown is left
  inMatch.clock.fireEarly(1);
  assert.equal(findPlayer(match, session(0).playerId).status, 'active');
  assert.deepEqual(inMatch.clock.pending(), [1]);
  inMatch.clock.advance(1);
  assert.equal(findPlayer(match, session(0).playerId).status, 'forfeited');
  assert.deepEqual(inMatch.clock.pending(), [turnMs]);

  const inLobby = setUp();
  const lobby = inLobby.makeRoom('Archit', 'Rin');
  inLobby.service.dropPlayer(lobby.session(1));
  inLobby.clock.fireEarly(1);
  assert.deepEqual(namesOf(lobby.room), ['Archit', 'Rin']);
  assert.deepEqual(inLobby.clock.pending(), [1]);
  inLobby.clock.advance(1);
  assert.deepEqual(namesOf(lobby.room), ['Archit']);
  assert.deepEqual([...inMatch.failures, ...inLobby.failures], []);
});

test('a due timer that changes nothing closes the room instead of looping', () => {
  // Nothing in the service can cause this today. The test edits the match behind
  // its back, to stand in for a future bug.
  const turn = setUp();
  const first = turn.makeMatch('Archit', 'Rin');
  first.match.status = 'finished'; // so every pick is refused, while the turn stays due
  turn.clock.advance(60_000);
  assert.equal(turn.clock.runs(), 1);
  assert.deepEqual(turn.clock.pending(), []);
  assert.deepEqual(turn.failures, ['A timer: The turn timer was due, but it changed nothing.']);
  assert.deepEqual(turn.announced, ['closed']);
  assert.equal(turn.isOpen(first.room), false);

  const countdown = setUp();
  const second = countdown.makeMatch('Archit', 'Rin');
  countdown.service.dropPlayer(second.session(0));
  findPlayer(second.match, second.session(0).playerId).graceEndsAt = null;
  countdown.clock.advance(60_000);
  assert.equal(countdown.clock.runs(), 1);
  assert.deepEqual(countdown.clock.pending(), []);
  assert.deepEqual(countdown.failures, ['A timer: The countdown timer was due, but it changed nothing.']);
  assert.equal(countdown.isOpen(second.room), false);
});

// --- Clearing timers ----------------------------------------------------------

test('no timer is left after a match ends, a room closes or the server stops', () => {
  const ended = setUp();
  const match = ended.makeMatch('Archit', 'Rin');
  ended.service.leaveRoom(match.session(0));
  assert.equal(match.match.status, 'finished');
  assert.deepEqual(ended.clock.pending(), []);

  const emptied = setUp();
  const lobby = emptied.makeRoom('Archit', 'Rin');
  emptied.service.dropPlayer(lobby.session(1));
  assert.equal(emptied.clock.pending().length, 1);
  emptied.service.leaveRoom(lobby.session(1));
  emptied.service.leaveRoom(lobby.session(0));
  assert.equal(emptied.isOpen(lobby.room), false);
  assert.deepEqual(emptied.clock.pending(), []);

  // The closing check can close a lobby whose countdown is still running.
  const idle = setUp();
  const quiet = idle.makeRoom('Archit', 'Rin');
  idle.clock.now += roomTimes.idleLobbyMs;
  idle.service.dropPlayer(quiet.session(1));
  idle.service.closeExpiredRooms();
  assert.equal(idle.isOpen(quiet.room), false);
  assert.deepEqual(idle.clock.pending(), []);

  const stopped = setUp();
  stopped.makeMatch('Archit', 'Rin');
  stopped.makeMatch('Archit', 'Rin');
  assert.equal(stopped.clock.pending().length, 2);
  stopped.service.stop();
  assert.deepEqual(stopped.clock.pending(), []);
});

// --- Dropping in a match ------------------------------------------------------

test('a dropped player pauses their turn, and forfeits only after 10 seconds', () => {
  const { service, clock, announced, makeMatch } = setUp();
  const { room, match, session } = makeMatch('Archit', 'Rin', 'Sora');
  clock.advance(4_000);
  service.dropPlayer(session(0));
  assert.deepEqual(announced, ['state', 'player_reconnecting Archit']);
  assert.equal(turnOf(match).pausedRemainingMs, turnMs - 4_000);
  assert.equal(room.hostId, session(0).playerId);
  assert.deepEqual(clock.pending(), [graceMs]);

  announced.length = 0;
  clock.advance(graceMs - 1);
  assert.deepEqual(announced, []);
  clock.advance(1);
  assert.deepEqual(announced, ['player_forfeited Archit', 'state', 'host_changed Rin']);
  assert.equal(turnOf(match).playerId, session(1).playerId);
  assert.equal(match.selections.length, 0);
});

test('when a waiting player drops, the turn and the countdown both keep their own time', () => {
  const { service, clock, makeMatch } = setUp();
  const { match, session } = makeMatch('Archit', 'Rin', 'Sora');
  clock.advance(5_000);
  service.dropPlayer(session(2));
  assert.deepEqual(clock.pending(), [turnMs - 5_000]); // the turn ends first
  clock.advance(turnMs - 5_000);
  assert.equal(match.selections.length, 1);
  assert.deepEqual(clock.pending(), [5_000 + graceMs - turnMs]); // then the countdown
  clock.advance(5_000 + graceMs - turnMs);
  assert.equal(findPlayer(match, session(2).playerId).status, 'forfeited');
  assert.equal(turnOf(match).turnId, 2);
});

test('leaving forfeits at once, with no countdown', () => {
  const { service, clock, announced, makeMatch } = setUp();
  const { match, session } = makeMatch('Archit', 'Rin', 'Sora');
  service.leaveRoom(session(1));
  assert.equal(findPlayer(match, session(1).playerId).status, 'forfeited');
  assert.deepEqual(announced, ['player_forfeited Rin', 'state']);
  assert.deepEqual(clock.pending(), [turnMs]);
});

test('if everyone drops, the match ends as abandoned and no timer is left', () => {
  const { service, clock, makeMatch } = setUp();
  const { match, session } = makeMatch('Archit', 'Rin');
  service.dropPlayer(session(0));
  clock.advance(3_000);
  service.dropPlayer(session(1));
  clock.advance(graceMs);
  assert.equal(match.status, 'abandoned');
  assert.deepEqual(clock.pending(), []);
});

test('after the match, the results page holds a dropped player\'s place for 2 minutes', () => {
  const { service, clock, announced, makeMatch } = setUp();
  const { match, session } = makeMatch('Archit', 'Rin');
  service.leaveRoom(session(0)); // Archit forfeits, so Rin wins by walkover
  assert.equal(match.status, 'finished');
  announced.length = 0;

  service.dropPlayer(session(1));
  const rin = findPlayer(match, session(1).playerId);
  assert.equal(rin.connection, 'reconnecting');
  assert.deepEqual(announced, ['state', 'player_reconnecting Rin']);

  clock.advance(timing.resultsSeatMs - 1);
  assert.equal(rin.connection, 'reconnecting');
  announced.length = 0;
  clock.advance(1);
  // Rin keeps the win and only loses the place for a rematch.
  assert.deepEqual([rin.status, rin.connection], ['active', 'offline']);
  assert.deepEqual(match.results?.winnerIds, [session(1).playerId]);
  assert.deepEqual(announced, ['player_left Rin', 'state']);
  assert.deepEqual(clock.pending(), []);
});

// --- Dropping in the lobby ----------------------------------------------------

test('a dropped player keeps their seat and name in the lobby for 10 seconds', () => {
  const { service, clock, announced, makeRoom } = setUp();
  const { room, session } = makeRoom('Archit', 'Rin', 'Sora');
  const { roomCode } = room;
  service.dropPlayer(session(1));
  service.dropPlayer(session(1)); // dropping twice does not start the countdown again
  assert.deepEqual(announced, ['state', 'player_reconnecting Rin']);

  clock.advance(graceMs - 1);
  assert.deepEqual(namesOf(room), ['Archit', 'Rin', 'Sora']);
  assert.deepEqual(service.joinRoom({ roomCode, username: 'Rin' }), { ok: false, code: 'USERNAME_TAKEN' });

  announced.length = 0;
  clock.advance(1);
  assert.deepEqual(namesOf(room), ['Archit', 'Sora']);
  assert.deepEqual(announced, ['player_left someone who left', 'state']);
  assert.equal(service.joinRoom({ roomCode, username: 'Rin' }).ok, true);
});

test('the host role moves only after the 10 seconds, to the next connected player', () => {
  const { service, clock, announced, makeRoom } = setUp();
  const { room, session } = makeRoom('Archit', 'Rin', 'Sora');
  service.dropPlayer(session(0));
  clock.advance(1_000);
  service.dropPlayer(session(1));
  clock.advance(graceMs - 1_001);
  assert.equal(room.hostId, session(0).playerId);
  assert.deepEqual(service.startGame(session(2)), { ok: false, code: 'NOT_HOST' });

  // Rin has the lower seat but is reconnecting too, so Sora gets the role.
  announced.length = 0;
  clock.advance(1);
  assert.equal(room.hostId, session(2).playerId);
  assert.deepEqual(announced, ['player_left someone who left', 'state', 'host_changed Sora']);
});

test('if everyone is reconnecting, the lowest seat becomes host, and an empty lobby closes', () => {
  const { service, clock, announced, makeRoom, isOpen } = setUp();
  const { room, session } = makeRoom('Archit', 'Rin', 'Sora');
  service.dropPlayer(session(0));
  clock.advance(1_000);
  service.dropPlayer(session(1));
  service.dropPlayer(session(2));
  clock.advance(graceMs - 1_000);
  assert.deepEqual(namesOf(room), ['Rin', 'Sora']);
  assert.equal(room.hostId, session(1).playerId);

  clock.advance(1_000);
  assert.equal(isOpen(room), false);
  assert.equal(announced.at(-1), 'closed');
  assert.deepEqual(clock.pending(), []);
});

test('Start includes a reconnecting player, with a fresh 10 seconds', () => {
  const { service, clock, makeRoom } = setUp();
  const { room, session } = makeRoom('Archit', 'Rin', 'Sora');
  service.dropPlayer(session(1));
  clock.advance(9_000);
  assert.deepEqual(service.startGame(session(0)), { ok: true });
  assert.ok(room.match);

  const rin = findPlayer(room.match, session(1).playerId);
  assert.equal(rin.connection, 'reconnecting');
  assert.equal(rin.graceEndsAt, clock.now + graceMs);
  clock.advance(graceMs - 1);
  assert.equal(rin.status, 'active');
  clock.advance(1);
  assert.equal(rin.status, 'forfeited');
  assert.equal(room.players.length, 3);
});

test('Start needs two connected players', () => {
  const { service, makeRoom } = setUp();
  const { room, session } = makeRoom('Archit', 'Rin');
  service.dropPlayer(session(1));
  assert.deepEqual(service.startGame(session(0)), { ok: false, code: 'NOT_ENOUGH_PLAYERS' });
  assert.equal(room.match, null);
});

// --- When a rule throws -------------------------------------------------------

test('if a pick, a leave, a drop, a reconnect or a timer throws, only that room closes', () => {
  type World = ReturnType<typeof setUp>;
  type Game = ReturnType<World['makeMatch']>;
  const cases: { action: string; run: (world: World, game: Game) => unknown; expected: unknown }[] = [
    {
      action: 'A pick',
      // The next turn needs no random number while the deck lasts, so this breaks the deck.
      run: ({ service }, { match, session }) => {
        match.deck = ['not-in-the-pool'];
        return service.selectAttribute(session(0), { turnId: 1, attributeKey: 'speed' });
      },
      expected: { ok: false, code: 'SERVER_ERROR' },
    },
    {
      action: 'Leaving',
      run: ({ service }, { match, session }) => {
        match.deck = ['not-in-the-pool'];
        return service.leaveRoom(session(0));
      },
      expected: { ok: false, code: 'SERVER_ERROR' },
    },
    {
      action: 'A lost connection',
      // Dropping needs no random number, so this breaks the match itself.
      run: ({ service }, { match, session }) => {
        match.players = [];
        return service.dropPlayer(session(0));
      },
      expected: undefined,
    },
    {
      action: 'A reconnect',
      run: ({ service }, { match, session }) => {
        match.players = [];
        return service.reconnect(session(0));
      },
      expected: { ok: false, reason: 'INVALID_SESSION' },
    },
    { action: 'A timer', run: ({ clock }) => clock.advance(turnMs - 1), expected: undefined },
  ];

  for (const { action, run, expected } of cases) {
    const world = setUp();
    const broken = world.makeMatch('Archit', 'Rin', 'Sora');
    world.clock.now += 1; // the other room's turn ends a moment later
    const other = world.makeMatch('Kai', 'Yui');

    world.random.isBroken = true;
    assert.deepEqual(run(world, broken), expected, action);
    world.random.isBroken = false;

    assert.equal(world.isOpen(broken.room), false, action);
    assert.equal(world.failures.length, 1);
    assert.ok(world.failures[0]?.startsWith(`${action}: `), world.failures[0]);
    assert.deepEqual(world.announced, ['closed']);

    // The other room has the only timer left, and it still works.
    assert.equal(world.clock.pending().length, 1);
    world.clock.advance(turnMs);
    assert.equal(other.match.selections.length, 1);
  }
});
