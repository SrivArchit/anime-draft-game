// Team duel lobbies, team switching, the start checks and the rematch, through the room service.

import { roomStateSchema, type Session } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributes, timing } from '../../src/config/game.ts';
import { unfilledAttributes } from '../../src/domain/match.ts';
import { buildCatalogue } from '../../src/persistence/characterCatalogue.ts';
import { buildRoomState } from '../../src/rooms/publicView.ts';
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

const catalogue = buildCatalogue([...makeCharacters('Naruto', 12), ...makeCharacters('Bleach', 12)]);
const accepted = { ok: true };
const refused = (code: string) => ({ ok: false, code });

/** A room service on a fake clock that names players by username. */
function setUp() {
  const clock = makeFakeClock();
  const announced: string[] = [];
  const names = new Map<string, string>();
  const nameOf = (playerId: string) => names.get(playerId) ?? playerId;
  let next = 0;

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
  const sessions = new Map<string, Session>();

  /** The first player creates the room and the others join, in this order. */
  function makeRoom(...usernames: string[]): Room {
    const [first = 'Archit', ...others] = usernames;
    const created = service.createRoom({ username: first });
    assert.ok(created.ok);
    sessions.set(first, created.session);
    names.set(created.session.playerId, first);
    for (const username of others) join(created.room, username);
    announced.length = 0;
    return created.room;
  }

  function join(room: Room, username: string): void {
    const joined = service.joinRoom({ roomCode: room.roomCode, username });
    assert.ok(joined.ok, username);
    sessions.set(username, joined.session);
    names.set(joined.session.playerId, username);
  }

  const as = (username: string): Session => {
    const session = sessions.get(username);
    assert.ok(session, username);
    return session;
  };

  /** A Team duel lobby with Archit and Rin in Team 1, and Kabir and Mei in Team 2. */
  function makeDuel(usernames = ['Archit', 'Rin', 'Kabir', 'Mei']): Room {
    const room = makeRoom(...usernames);
    assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'team-duel', animeCategories: ['naruto'] }), accepted);
    announced.length = 0;
    return room;
  }

  /** Each player fills their team's first free attribute, until the match ends. Returns who played. */
  function playToTheEnd(room: Room): string[] {
    const order: string[] = [];
    while (room.match?.turn) {
      const { match } = room;
      const { turnId, playerId } = room.match.turn;
      const attributeKey = unfilledAttributes(match, playerId)[0]?.key ?? '';
      assert.deepEqual(service.selectAttribute({ roomCode: room.roomCode, playerId }, { turnId, attributeKey }), accepted);
      order.push(nameOf(playerId));
    }
    return order;
  }

  /** Each player's name and team, in seat order. */
  const teams = (room: Room) => room.players.map(({ playerId, team }) => `${nameOf(playerId)} ${team ?? '-'}`);
  const waiting = (room: Room) => room.players.filter(({ wantsToSwitch }) => wantsToSwitch).map(({ playerId }) => nameOf(playerId));
  const switchTeam = (username: string, wants = true) => service.switchTeam(as(username), { wants });
  /** On the results page: the next match's players in order, with their teams and who waits to switch. */
  const lineup = (room: Room) =>
    room.rematch?.lineup.map(({ playerId, team, wantsToSwitch }) => `${nameOf(playerId)} ${team ?? '-'}${wantsToSwitch ? ' waits' : ''}`);
  /** The next match's modes that players see, the current one first. */
  const modes = (room: Room) => buildRoomState(room, attributes, clock.now).rematch?.modes;
  const readyAll = (...usernames: string[]) => {
    for (const username of usernames) assert.deepEqual(service.setRematchReady(as(username), { ready: true }), accepted, username);
  };

  return { service, clock, announced, makeRoom, makeDuel, join, as, playToTheEnd, teams, waiting, switchTeam, lineup, modes, readyAll };
}

// --- The mode ------------------------------------------------------------------

test('the host can switch the lobby to Team duel, which fixes 4 seats and makes two teams', () => {
  const { service, makeRoom, join, as, teams } = setUp();
  const room = makeRoom('Archit', 'Rin', 'Kabir');
  assert.deepEqual(teams(room), ['Archit -', 'Rin -', 'Kabir -']);
  assert.deepEqual(service.updateSettings(as('Rin'), { mode: 'team-duel' }), refused('NOT_HOST'));
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'chess' }), refused('INVALID_SETTINGS'));
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'team-duel', maxPlayers: 3 }), refused('INVALID_SETTINGS'));

  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'team-duel' }), accepted);
  assert.equal(room.settings.mode, 'team-duel');
  assert.equal(room.settings.maxPlayers, 4);
  assert.deepEqual(teams(room), ['Archit 1', 'Rin 1', 'Kabir 2']);
  assert.deepEqual(service.updateSettings(as('Archit'), { maxPlayers: 2 }), refused('INVALID_SETTINGS'), 'the seats are fixed');

  join(room, 'Mei');
  assert.deepEqual(teams(room), ['Archit 1', 'Rin 1', 'Kabir 2', 'Mei 2']);
  assert.deepEqual(service.joinRoom({ roomCode: room.roomCode, username: 'Sora' }), refused('ROOM_FULL'));

  // Back to Normal: no teams, and still 4 seats.
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'normal' }), accepted);
  assert.deepEqual(teams(room), ['Archit -', 'Rin -', 'Kabir -', 'Mei -']);
  assert.deepEqual(room.settings.maxPlayers, 4);
});

test('a newcomer takes the free seat, Team 1 first', () => {
  const { service, makeDuel, join, as, teams } = setUp();
  const room = makeDuel();
  assert.deepEqual(service.leaveRoom(as('Rin')), accepted);
  join(room, 'Sora');
  assert.deepEqual(teams(room), ['Archit 1', 'Kabir 2', 'Mei 2', 'Sora 1']);
  assert.deepEqual(service.leaveRoom(as('Mei')), accepted);
  join(room, 'Lena');
  assert.deepEqual(teams(room), ['Archit 1', 'Kabir 2', 'Sora 1', 'Lena 2']);
});

// --- Switching teams ----------------------------------------------------------

test('a player moves at once when the other team has a free seat, after whoever is there', () => {
  const { makeDuel, teams, waiting, switchTeam, announced } = setUp();
  const room = makeDuel(['Archit', 'Rin', 'Kabir']);
  assert.deepEqual(switchTeam('Rin'), accepted);
  assert.deepEqual(teams(room), ['Archit 1', 'Kabir 2', 'Rin 2']);
  assert.deepEqual(waiting(room), []);
  assert.deepEqual(announced, ['state']);
});

test('when the other team is full, a player waits as "Wants to switch", and two who wait swap places', () => {
  const { makeDuel, teams, waiting, switchTeam, announced } = setUp();
  const room = makeDuel();
  assert.deepEqual(switchTeam('Rin'), accepted);
  assert.deepEqual(teams(room), ['Archit 1', 'Rin 1', 'Kabir 2', 'Mei 2']);
  assert.deepEqual(waiting(room), ['Rin']);
  assert.deepEqual(switchTeam('Rin'), accepted, 'a second click changes nothing');
  assert.deepEqual(announced, ['state']);

  // Someone else on Rin's own team waiting changes nothing either.
  assert.deepEqual(switchTeam('Archit'), accepted);
  assert.deepEqual(waiting(room), ['Archit', 'Rin']);

  // Kabir asks too: Rin takes his place in Team 2, and Kabir the first waiting player's place in Team 1.
  assert.deepEqual(switchTeam('Kabir'), accepted);
  assert.deepEqual(teams(room), ['Kabir 1', 'Rin 1', 'Archit 2', 'Mei 2']);
  assert.deepEqual(waiting(room), ['Rin']);
});

test('a player can cancel the wait', () => {
  const { makeDuel, teams, waiting, switchTeam } = setUp();
  const room = makeDuel();
  assert.deepEqual(switchTeam('Rin'), accepted);
  assert.deepEqual(switchTeam('Rin', false), accepted);
  assert.deepEqual(waiting(room), []);
  assert.deepEqual(switchTeam('Rin', false), accepted, 'nothing to cancel');

  assert.deepEqual(switchTeam('Kabir'), accepted);
  assert.deepEqual(teams(room), ['Archit 1', 'Rin 1', 'Kabir 2', 'Mei 2'], 'Rin no longer waits, so Kabir waits');
  assert.deepEqual(waiting(room), ['Kabir']);
});

test('a player who waits takes a seat that is freed on the other team', () => {
  const { service, makeDuel, join, as, teams, waiting, switchTeam } = setUp();
  const room = makeDuel();
  assert.deepEqual(switchTeam('Rin'), accepted);
  assert.deepEqual(service.leaveRoom(as('Kabir')), accepted);
  assert.deepEqual(teams(room), ['Archit 1', 'Mei 2', 'Rin 2']);
  assert.deepEqual(waiting(room), []);
  join(room, 'Sora');
  assert.deepEqual(teams(room), ['Archit 1', 'Mei 2', 'Rin 2', 'Sora 1']);
});

test('a waiting player keeps waiting when their own team loses a player', () => {
  const { service, makeDuel, as, teams, waiting, switchTeam } = setUp();
  const room = makeDuel();
  assert.deepEqual(switchTeam('Rin'), accepted);
  assert.deepEqual(service.leaveRoom(as('Archit')), accepted);
  assert.deepEqual(teams(room), ['Rin 1', 'Kabir 2', 'Mei 2']);
  assert.deepEqual(waiting(room), ['Rin']);
});

test('a mode change clears the waits and arranges the teams again', () => {
  const { service, makeDuel, as, teams, waiting, switchTeam } = setUp();
  const room = makeDuel();
  assert.deepEqual(switchTeam('Rin'), accepted);
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'normal' }), accepted);
  assert.deepEqual(waiting(room), []);
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'team-duel' }), accepted);
  assert.deepEqual(teams(room), ['Archit 1', 'Rin 1', 'Kabir 2', 'Mei 2']);
});

test('teams exist only in a Team duel lobby', () => {
  const { service, makeRoom, makeDuel, as, switchTeam } = setUp();
  makeRoom('Sora', 'Lena');
  assert.deepEqual(service.switchTeam(as('Lena'), { wants: true }), refused('NOT_TEAM_DUEL'));

  const room = makeDuel();
  assert.deepEqual(service.startGame(as('Archit')), accepted);
  assert.deepEqual(switchTeam('Rin'), refused('GAME_ALREADY_STARTED'));
  assert.equal(room.match?.mode, 'team-duel');
});

// --- Starting -----------------------------------------------------------------

test('a Team duel starts only with 4 connected players, 2 on each team', () => {
  const { service, clock, makeDuel, join, as } = setUp();
  const room = makeDuel(['Archit', 'Rin', 'Kabir']);
  assert.deepEqual(service.startGame(as('Archit')), refused('TEAMS_NOT_READY'));

  join(room, 'Mei');
  service.dropPlayer(as('Mei'));
  assert.deepEqual(service.startGame(as('Archit')), refused('TEAMS_NOT_READY'), 'Mei is reconnecting');
  clock.advance(1_000);
  assert.ok(service.reconnect(as('Mei')).ok);

  assert.deepEqual(service.startGame(as('Archit')), accepted);
  const { match } = room;
  assert.ok(match);
  assert.equal(match.mode, 'team-duel');
  assert.deepEqual(
    match.players.map(({ seat, team }) => [seat, team]),
    [
      [0, 1],
      [1, 1],
      [2, 2],
      [3, 2],
    ],
  );
  assert.equal(match.turn?.playerId, as('Archit').playerId, 'Team 1’s first player starts');
});

test('a whole Team duel: the players take turns, and the results come with no vote', () => {
  const { service, makeDuel, as, playToTheEnd } = setUp();
  const room = makeDuel();
  assert.deepEqual(service.startGame(as('Archit')), accepted);
  const order = playToTheEnd(room);
  assert.equal(order.length, 2 * attributes.length);
  assert.deepEqual(order.slice(0, 8), ['Archit', 'Kabir', 'Rin', 'Mei', 'Archit', 'Kabir', 'Rin', 'Mei']);

  assert.equal(room.match?.status, 'finished');
  assert.equal(room.vote, null);
  assert.ok(room.rematch, 'the rematch is offered at once');
  const teamResults = room.match?.results?.teams ?? [];
  assert.deepEqual(
    teamResults.map(({ team }) => team).sort(),
    [1, 2],
  );
  assert.equal(service.castVote(as('Rin'), { choiceId: as('Archit').playerId }).ok, false);
});

// --- Suggestions ------------------------------------------------------------

test('the picker’s teammate suggests, everyone sees it, and the next turn starts without it', () => {
  const { service, clock, makeDuel, as, announced } = setUp();
  const room = makeDuel();
  assert.deepEqual(service.startGame(as('Archit')), accepted);
  const view = () => buildRoomState(room, attributes, clock.now).turn;
  const free = (username: string) => unfilledAttributes(room.match!, as(username).playerId).map(({ key }) => key);
  const turnId = view()?.turnId ?? 0;
  const [first = '', second = ''] = free('Archit');
  announced.length = 0;

  // Archit picks for Team 1, so only Rin may suggest.
  assert.deepEqual(view()?.suggesterIds, [as('Rin').playerId]);
  assert.deepEqual(service.suggestAttribute(as('Kabir'), { turnId, attributeKey: second }), refused('NOT_TEAMMATE'));
  assert.deepEqual(service.suggestAttribute(as('Archit'), { turnId, attributeKey: second }), refused('NOT_TEAMMATE'));
  assert.deepEqual(service.suggestAttribute(as('Rin'), { turnId, attributeKey: second }), accepted);
  assert.deepEqual(service.suggestAttribute(as('Rin'), { turnId, attributeKey: second }), accepted);
  assert.deepEqual(announced, ['state'], 'the same suggestion twice is announced once');
  assert.deepEqual(view()?.suggestion, { playerId: as('Rin').playerId, attributeKey: second });

  // The picker decides.
  assert.deepEqual(service.selectAttribute(as('Archit'), { turnId, attributeKey: first }), accepted);
  assert.equal(view()?.suggestion, null);
  assert.deepEqual(view()?.suggesterIds, [as('Mei').playerId], 'Kabir picks, and Mei may suggest');

  // When Kabir's time runs out, the server takes Mei's suggestion.
  const tip = free('Kabir')[2] ?? '';
  assert.deepEqual(service.suggestAttribute(as('Mei'), { turnId: turnId + 1, attributeKey: tip }), accepted);
  clock.advance(room.settings.turnSeconds * 1_000 + timing.turnBufferMs);
  const last = room.match?.selections.at(-1);
  assert.deepEqual([last?.playerId, last?.attributeKey, last?.source], [as('Kabir').playerId, tip, 'auto']);
  assert.ok(announced.includes('auto_picked Kabir'));
});

test('a teammate who leaves or stays away takes their suggestion with them, so everyone still gets the state', () => {
  for (const isLeaving of [true, false]) {
    const { service, clock, makeDuel, as } = setUp();
    const room = makeDuel();
    assert.deepEqual(service.startGame(as('Archit')), accepted);
    assert.deepEqual(service.suggestAttribute(as('Rin'), { turnId: 1, attributeKey: 'speed' }), accepted);
    if (isLeaving) assert.deepEqual(service.leaveRoom(as('Rin')), accepted);
    else {
      service.dropPlayer(as('Rin'));
      const { turn } = roomStateSchema.parse(buildRoomState(room, attributes, clock.now));
      assert.equal(turn?.suggestion?.attributeKey, 'speed', 'it stays while Rin may still come back');
      clock.advance(timing.graceMs);
    }

    // A state that doesn't fit its schema is never sent, and every page would wait for the next turn.
    const { turn } = roomStateSchema.parse(buildRoomState(room, attributes, clock.now));
    assert.deepEqual([turn?.turnId, turn?.suggestion, turn?.suggesterIds], [1, null, []]);
  }
});

// --- Rematch ------------------------------------------------------------------

test('a Team duel rematch keeps the teams and needs all 4 players ready', () => {
  const { service, makeDuel, as, playToTheEnd } = setUp();
  const room = makeDuel();
  assert.deepEqual(service.startGame(as('Archit')), accepted);
  playToTheEnd(room);
  const first = room.match;

  for (const username of ['Archit', 'Rin', 'Kabir']) assert.deepEqual(service.setRematchReady(as(username), { ready: true }), accepted);
  assert.deepEqual(service.startRematch(as('Archit')), refused('TEAMS_NOT_READY'));

  assert.deepEqual(service.setRematchReady(as('Mei'), { ready: true }), accepted);
  assert.deepEqual(service.startRematch(as('Archit')), accepted);
  assert.notEqual(room.match, first);
  assert.equal(room.match?.mode, 'team-duel');
  assert.deepEqual(
    room.match?.players.map(({ playerId, team }) => [playerId, team]),
    ['Archit', 'Rin', 'Kabir', 'Mei'].map((username, seat) => [as(username).playerId, seat < 2 ? 1 : 2]),
  );
  assert.equal(room.match?.turn?.playerId, as('Archit').playerId, 'Team 1 starts again');
  assert.equal(first?.status, 'finished', 'the old match is unchanged');
});

test('after a forfeit, a Team duel rematch is impossible', () => {
  const { service, makeDuel, as, playToTheEnd } = setUp();
  const room = makeDuel();
  assert.deepEqual(service.startGame(as('Archit')), accepted);
  assert.deepEqual(service.leaveRoom(as('Mei')), accepted);
  assert.equal(room.match?.status, 'in_progress', 'Kabir plays on for Team 2');
  playToTheEnd(room);

  assert.equal(room.match?.results?.endReason, 'completed');
  assert.equal(room.match?.results?.winnerIds.includes(as('Mei').playerId), false);
  assert.deepEqual(service.setRematchReady(as('Mei'), { ready: true }), refused('GAME_NOT_ACTIVE'));
  for (const username of ['Archit', 'Rin', 'Kabir']) assert.deepEqual(service.setRematchReady(as(username), { ready: true }), accepted);
  assert.deepEqual(service.startRematch(as('Archit')), refused('TEAMS_NOT_READY'));
});

// --- The results page: the next match's teams and mode -----------------------------

test('on the results page, players switch teams for the next match, and the finished match keeps its own', () => {
  const { service, clock, makeDuel, as, playToTheEnd, teams, switchTeam, lineup, readyAll } = setUp();
  const room = makeDuel();
  assert.deepEqual(service.startGame(as('Archit')), accepted);
  playToTheEnd(room);
  const first = room.match;
  assert.deepEqual(lineup(room), ['Archit 1', 'Rin 1', 'Kabir 2', 'Mei 2']);
  readyAll('Rin');

  // Team 2 is full, so Rin waits until someone there asks too. Then each takes the other's place.
  assert.deepEqual(switchTeam('Rin'), accepted);
  assert.deepEqual(switchTeam('Rin'), accepted, 'a second click changes nothing');
  assert.deepEqual(lineup(room), ['Archit 1', 'Rin 1 waits', 'Kabir 2', 'Mei 2']);
  assert.deepEqual(switchTeam('Kabir'), accepted);
  assert.deepEqual(lineup(room), ['Archit 1', 'Kabir 1', 'Rin 2', 'Mei 2']);
  // Archit waits, then thinks better of it.
  assert.deepEqual(switchTeam('Archit'), accepted);
  assert.deepEqual(switchTeam('Archit', false), accepted);
  assert.deepEqual(lineup(room), ['Archit 1', 'Kabir 1', 'Rin 2', 'Mei 2']);
  assert.deepEqual(room.rematch?.readyIds, [as('Rin').playerId], 'switching keeps Rin ready');

  // Everyone sees the next teams. The results keep the teams that played.
  const state = buildRoomState(room, attributes, clock.now);
  const seat = (username: string, team: 1 | 2) => ({ playerId: as(username).playerId, team, wantsToSwitch: false });
  assert.deepEqual(state.rematch?.teams, [seat('Archit', 1), seat('Kabir', 1), seat('Rin', 2), seat('Mei', 2)]);
  assert.deepEqual(state.players.map(({ team }) => team), [1, 1, 2, 2]);
  assert.deepEqual(teams(room), ['Archit 1', 'Rin 1', 'Kabir 2', 'Mei 2']);

  readyAll('Archit', 'Kabir', 'Mei');
  assert.deepEqual(service.startRematch(as('Archit')), accepted);
  assert.deepEqual(teams(room), ['Archit 1', 'Kabir 1', 'Rin 2', 'Mei 2']);
  assert.deepEqual(playToTheEnd(room).slice(0, 4), ['Archit', 'Rin', 'Kabir', 'Mei'], 'each team’s first player, then each team’s second');
  assert.deepEqual(
    first?.players.map(({ playerId, team }) => [playerId, team]),
    ['Archit', 'Rin', 'Kabir', 'Mei'].map((username, seat) => [as(username).playerId, seat < 2 ? 1 : 2]),
    'the old match is unchanged',
  );
});

test('teams change on the results page only in a Team duel, and only for players still there', () => {
  const { service, clock, makeRoom, makeDuel, as, playToTheEnd, switchTeam } = setUp();
  const room = makeDuel();
  assert.deepEqual(service.startGame(as('Archit')), accepted);
  assert.deepEqual(switchTeam('Rin'), refused('GAME_ALREADY_STARTED'), 'not during the match');
  playToTheEnd(room);
  assert.deepEqual(service.leaveRoom(as('Mei')), accepted);
  assert.deepEqual(switchTeam('Mei'), refused('GAME_NOT_ACTIVE'), 'Mei has left the results page');

  const normal = makeRoom('Ana', 'Ben');
  assert.deepEqual(service.updateSettings(as('Ana'), { animeCategories: ['naruto'] }), accepted);
  assert.deepEqual(service.startGame(as('Ana')), accepted);
  playToTheEnd(normal);
  assert.deepEqual(switchTeam('Ben'), refused('GAME_ALREADY_STARTED'), 'during the vote');
  clock.advance(timing.voteMs);
  assert.ok(normal.rematch);
  assert.deepEqual(switchTeam('Ben'), refused('NOT_TEAM_DUEL'));
});

test('a player who leaves the results page frees their place for someone waiting, and comes back into the team with room', () => {
  const { service, clock, makeDuel, as, playToTheEnd, switchTeam, lineup } = setUp();
  const room = makeDuel();
  assert.deepEqual(service.startGame(as('Archit')), accepted);
  playToTheEnd(room);

  assert.deepEqual(switchTeam('Kabir'), accepted);
  assert.deepEqual(service.leaveRoom(as('Rin')), accepted);
  assert.deepEqual(lineup(room), ['Archit 1', 'Mei 2', 'Kabir 1'], 'Kabir takes the free place in Team 1');
  assert.equal(service.reconnect(as('Rin')).ok, true);
  assert.deepEqual(lineup(room), ['Archit 1', 'Mei 2', 'Kabir 1', 'Rin 2'], 'Rin joins the team with room');

  // A lost connection keeps the place for the 2 minutes of the results page.
  service.dropPlayer(as('Mei'));
  clock.advance(timing.resultsSeatMs - 1);
  assert.deepEqual(lineup(room), ['Archit 1', 'Mei 2', 'Kabir 1', 'Rin 2']);
  clock.advance(1);
  assert.deepEqual(lineup(room), ['Archit 1', 'Kabir 1', 'Rin 2']);
});

test('the host can make a Team duel rematch Normal and back with all 4 here, and a Team duel needs exactly 4', () => {
  const { service, makeDuel, as, playToTheEnd, teams, switchTeam, lineup, modes, readyAll, announced } = setUp();
  const room = makeDuel();
  assert.deepEqual(service.startGame(as('Archit')), accepted);
  playToTheEnd(room);
  assert.deepEqual(modes(room), ['team-duel', 'normal', 'mega-draft', 'bid-war']);
  assert.deepEqual(service.updateSettings(as('Rin'), { mode: 'normal' }), refused('NOT_HOST'));
  readyAll('Rin');
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'normal' }), accepted, 'with all 4 here');
  assert.deepEqual(lineup(room), ['Archit -', 'Rin -', 'Kabir -', 'Mei -']);
  assert.deepEqual(modes(room), ['normal', 'team-duel', 'mega-draft', 'bid-war']);
  assert.deepEqual(room.rematch?.readyIds, [as('Rin').playerId], 'Rin stays ready');
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'team-duel' }), accepted, 'and back');
  assert.deepEqual(lineup(room), ['Archit 1', 'Rin 1', 'Kabir 2', 'Mei 2']);

  assert.deepEqual(service.leaveRoom(as('Mei')), accepted);
  assert.deepEqual(modes(room), ['team-duel', 'normal']);
  assert.deepEqual(service.updateSettings(as('Rin'), { mode: 'normal' }), refused('NOT_HOST'));
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'normal', maxPlayers: 3 }), refused('INVALID_SETTINGS'), 'a rematch keeps its seats');
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'normal' }), accepted);
  assert.deepEqual(room.rematch?.settings, { mode: 'normal', howToWin: 'highest-score', maxPlayers: 4, turnSeconds: room.settings.turnSeconds, animeCategories: ['naruto'] });
  assert.deepEqual(lineup(room), ['Archit -', 'Rin -', 'Kabir -']);
  assert.deepEqual(modes(room), ['normal'], 'a Team duel needs all 4');
  assert.deepEqual(switchTeam('Rin'), refused('NOT_TEAM_DUEL'));
  assert.equal(room.settings.mode, 'team-duel', 'the finished match keeps its mode');

  // Mei comes back, so the host may choose a Team duel again. The teams are made as in the lobby.
  assert.equal(service.reconnect(as('Mei')).ok, true);
  assert.deepEqual(lineup(room), ['Archit -', 'Rin -', 'Kabir -', 'Mei -'], 'in the finished match’s order');
  assert.deepEqual(modes(room), ['normal', 'team-duel', 'mega-draft', 'bid-war']);
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'team-duel' }), accepted);
  assert.deepEqual(lineup(room), ['Archit 1', 'Rin 1', 'Kabir 2', 'Mei 2']);

  // Mei leaves for good, so the rematch is Normal with three.
  assert.deepEqual(service.leaveRoom(as('Mei')), accepted);
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'normal' }), accepted);
  readyAll('Archit', 'Rin', 'Kabir');
  announced.length = 0;
  assert.deepEqual(service.startRematch(as('Archit')), accepted);
  assert.equal(announced[0], 'left out Mei');
  assert.equal(room.match?.mode, 'normal');
  assert.equal(room.settings.mode, 'normal');
  assert.deepEqual(teams(room), ['Archit -', 'Rin -', 'Kabir -']);
});

test('a 4-player Normal rematch can become a Team duel, and the host can undo it', () => {
  const { service, clock, makeRoom, as, playToTheEnd, teams, lineup, modes, readyAll } = setUp();
  const room = makeRoom('Archit', 'Rin', 'Kabir', 'Mei');
  assert.deepEqual(service.updateSettings(as('Archit'), { animeCategories: ['naruto'] }), accepted);
  assert.deepEqual(service.startGame(as('Archit')), accepted);
  playToTheEnd(room);
  clock.advance(timing.voteMs);
  assert.deepEqual(lineup(room), ['Archit -', 'Rin -', 'Kabir -', 'Mei -']);
  assert.deepEqual(modes(room), ['normal', 'team-duel', 'mega-draft', 'bid-war']);

  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'team-duel' }), accepted);
  assert.deepEqual(lineup(room), ['Archit 1', 'Rin 1', 'Kabir 2', 'Mei 2']);
  assert.deepEqual(modes(room), ['team-duel', 'normal', 'mega-draft', 'bid-war']);
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'normal' }), accepted);
  assert.deepEqual(lineup(room), ['Archit -', 'Rin -', 'Kabir -', 'Mei -']);

  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'team-duel' }), accepted);
  readyAll('Archit', 'Rin', 'Kabir', 'Mei');
  assert.deepEqual(service.startRematch(as('Archit')), accepted);
  assert.equal(room.match?.mode, 'team-duel');
  assert.deepEqual(teams(room), ['Archit 1', 'Rin 1', 'Kabir 2', 'Mei 2']);
});
