// Mega draft lobbies, the look at the cards, taking and suggesting cards, the timers and
// the rematch, through the room service.

import { roomStateSchema, type Session } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributes, timing } from '../../src/config/game.ts';
import { freeCards, unfilledAttributes } from '../../src/domain/match.ts';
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

// Naruto alone has enough for a Mega draft. Bleach and Special Mentions (Monster's 9) together don't.
const catalogue = buildCatalogue([...makeCharacters('Naruto', 35), ...makeCharacters('Bleach', 20), ...makeCharacters('Monster', 9)]);
const accepted = { ok: true };
const refused = (code: string) => ({ ok: false, code });
const lookMs = 15_000;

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

  function join(room: Room, username: string) {
    const joined = service.joinRoom({ roomCode: room.roomCode, username });
    if (joined.ok) {
      sessions.set(username, joined.session);
      names.set(joined.session.playerId, username);
    }
    return joined;
  }

  const as = (username: string): Session => {
    const session = sessions.get(username);
    assert.ok(session, username);
    return session;
  };

  /** A Mega draft lobby on Naruto, 1 against 1 with two players and 2 against 2 with four. */
  function makeDraft(...usernames: string[]): Room {
    const room = makeRoom(...usernames);
    const maxPlayers = usernames.length === 2 ? 2 : 4;
    assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'mega-draft', maxPlayers, animeCategories: ['naruto'] }), accepted);
    announced.length = 0;
    return room;
  }

  /** Starts the match and waits out the look at the cards. */
  function startAndLook(room: Room): void {
    assert.deepEqual(service.startGame(as('Archit')), accepted);
    clock.advance(lookMs);
    assert.ok(room.match?.turn, 'the first turn started after the look');
  }

  /** Whoever's turn it is takes the first free card into their first free attribute. Returns who played. */
  function playTurn(room: Room): string {
    const { match } = room;
    assert.ok(match?.turn);
    const { turnId, playerId } = match.turn;
    const attributeKey = unfilledAttributes(match, playerId)[0]?.key ?? '';
    const [characterId = ''] = freeCards(match);
    assert.deepEqual(service.takeCard({ roomCode: room.roomCode, playerId }, { turnId, characterId, attributeKey }), accepted);
    return nameOf(playerId);
  }

  function playToTheEnd(room: Room): string[] {
    const order: string[] = [];
    while (room.match?.turn) order.push(playTurn(room));
    return order;
  }

  const view = (room: Room) => buildRoomState(room, attributes, clock.now);
  /** Each player's name and team, in seat order. */
  const teams = (room: Room) => room.players.map(({ playerId, team }) => `${nameOf(playerId)} ${team ?? '-'}`);
  const lineup = (room: Room) => room.rematch?.lineup.map(({ playerId, team }) => `${nameOf(playerId)} ${team ?? '-'}`);
  const modes = (room: Room) => view(room).rematch?.modes;
  const readyAll = (...usernames: string[]) => {
    for (const username of usernames) assert.deepEqual(service.setRematchReady(as(username), { ready: true }), accepted, username);
  };

  return { service, clock, announced, nameOf, makeRoom, makeDraft, join, as, startAndLook, playTurn, playToTheEnd, view, teams, lineup, modes, readyAll };
}

// --- The lobby ---------------------------------------------------------------------

test('choosing Mega draft sets 20-second turns and keeps 2 or 4 seats, and 3 seats become 4', () => {
  const { service, makeRoom, as, teams } = setUp();
  const room = makeRoom('Archit', 'Rin', 'Kabir');
  assert.deepEqual(service.updateSettings(as('Archit'), { maxPlayers: 3, turnSeconds: 10 }), accepted);
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'mega-draft', maxPlayers: 3 }), refused('INVALID_SETTINGS'), 'never 3');

  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'mega-draft' }), accepted);
  assert.deepEqual([room.settings.maxPlayers, room.settings.turnSeconds], [4, 20]);
  assert.deepEqual(teams(room), ['Archit 1', 'Rin 1', 'Kabir 2'], '2 against 2 has teams, as in a Team duel');
  assert.deepEqual(service.updateSettings(as('Archit'), { maxPlayers: 2 }), refused('INVALID_SETTINGS'), 'three players don’t fit 1 against 1');

  // The host can still change the turn length, and it stays when nothing else about the mode changes.
  assert.deepEqual(service.updateSettings(as('Archit'), { turnSeconds: 15 }), accepted);
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'mega-draft', animeCategories: ['naruto'] }), accepted);
  assert.equal(room.settings.turnSeconds, 15);

  // Back to Normal: the seats and the turn length stay, and nobody has a team.
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'normal' }), accepted);
  assert.deepEqual(room.settings, { mode: 'normal', howToWin: 'highest-score', maxPlayers: 4, turnSeconds: 15, animeCategories: ['naruto'] });
  assert.deepEqual(teams(room), ['Archit -', 'Rin -', 'Kabir -']);
});

test('1 against 1 has two plain seats, and 2 against 2 has teams that players can switch', () => {
  const { service, makeRoom, join, as, teams, view } = setUp();
  const room = makeRoom('Archit', 'Rin');
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'mega-draft', maxPlayers: 2 }), accepted);
  assert.deepEqual(teams(room), ['Archit -', 'Rin -']);
  assert.deepEqual(service.switchTeam(as('Rin'), { wants: true }), refused('NOT_TEAM_DUEL'));
  assert.equal(join(room, 'Kabir').ok, false, 'both seats are taken');

  assert.deepEqual(service.updateSettings(as('Archit'), { maxPlayers: 4 }), accepted);
  assert.deepEqual(teams(room), ['Archit 1', 'Rin 1']);
  assert.deepEqual(service.switchTeam(as('Rin'), { wants: true }), accepted);
  assert.deepEqual(teams(room), ['Archit 1', 'Rin 2']);
  assert.ok(join(room, 'Kabir').ok);
  assert.deepEqual(teams(room), ['Archit 1', 'Rin 2', 'Kabir 1']);
  assert.deepEqual(view(room).openCards, null, 'no cards in the lobby');

  // With only two players again, the host can go back to 1 against 1, and the teams go.
  assert.deepEqual(service.leaveRoom(as('Kabir')), accepted);
  assert.deepEqual(service.updateSettings(as('Archit'), { maxPlayers: 2 }), accepted);
  assert.deepEqual(teams(room), ['Archit -', 'Rin -']);
});

test('a Mega draft starts only with every seat filled by a connected player, and 30 characters', () => {
  const { service, makeRoom, makeDraft, join, as } = setUp();
  const lonely = makeRoom('Archit');
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'mega-draft', maxPlayers: 2, animeCategories: ['naruto'] }), accepted);
  assert.deepEqual(service.startGame(as('Archit')), refused('NOT_ENOUGH_PLAYERS'));
  join(lonely, 'Rin');
  service.dropPlayer(as('Rin'));
  assert.deepEqual(service.startGame(as('Archit')), refused('NOT_ENOUGH_PLAYERS'), 'Rin is away');
  assert.equal(service.reconnect(as('Rin')).ok, true);

  // Bleach and Special Mentions have 29 characters together, one too few.
  assert.deepEqual(service.updateSettings(as('Archit'), { animeCategories: ['bleach', 'special-mentions'] }), accepted);
  assert.deepEqual(service.startGame(as('Archit')), refused('POOL_TOO_SMALL'));
  assert.deepEqual(service.updateSettings(as('Archit'), { animeCategories: ['bleach', 'special-mentions', 'naruto'] }), accepted);
  assert.deepEqual(service.startGame(as('Archit')), accepted);

  const teamsNotReady = makeDraft('Archit', 'Rin', 'Kabir', 'Mei');
  assert.deepEqual(service.switchTeam(as('Kabir'), { wants: true }), accepted, 'Kabir waits, as Team 1 is full');
  assert.deepEqual(service.leaveRoom(as('Mei')), accepted);
  assert.equal(teamsNotReady.players.length, 3);
  assert.deepEqual(service.startGame(as('Archit')), refused('TEAMS_NOT_READY'));
});

// --- The look and the turns -----------------------------------------------------------

test('everyone looks at the 30 cards for 15 seconds, and then the chosen player starts', () => {
  const { service, clock, makeDraft, as, view, announced, nameOf } = setUp();
  const room = makeDraft('Archit', 'Rin');
  assert.deepEqual(service.startGame(as('Archit')), accepted);
  const { match } = room;
  assert.ok(match);
  assert.equal(match.turn, null);

  const looking = view(room);
  assert.equal(looking.status, 'in_progress');
  assert.equal(looking.openCards?.length, 30);
  assert.ok(looking.openCards?.every(({ anime }) => anime === 'Naruto'));
  assert.deepEqual(looking.look, { remainingMs: lookMs, starterId: match.order[0] });
  assert.equal(looking.turn, null);

  const [card] = match.openCards;
  const take = { turnId: 1, characterId: card ?? '', attributeKey: 'strength' };
  assert.deepEqual(service.takeCard(as(nameOf(match.order[0] ?? '')), take), refused('GAME_NOT_ACTIVE'), 'nobody takes a card yet');

  clock.advance(lookMs - 1);
  assert.equal(match.turn, null);
  announced.length = 0;
  clock.advance(1);
  assert.deepEqual(announced, ['state']);
  const playing = view(room);
  assert.equal(playing.look, null);
  assert.deepEqual([playing.turn?.playerId, playing.turn?.character, playing.turn?.remainingMs], [match.order[0], null, 20_000]);
});

test('a player takes an open card into a free attribute, and the server refuses anything else', () => {
  const { service, makeDraft, as, startAndLook, nameOf, view } = setUp();
  const room = makeDraft('Archit', 'Rin');
  startAndLook(room);
  const { match } = room;
  assert.ok(match?.turn);
  const { turnId, playerId } = match.turn;
  const picker = as(nameOf(playerId));
  const other = as(nameOf(match.order[1] ?? ''));
  const [card = '', second = ''] = match.openCards;
  const closed = catalogue.characters.find(({ slug, anime }) => anime === 'Naruto' && !match.openCards.includes(slug))?.slug ?? '';

  assert.deepEqual(service.takeCard(other, { turnId, characterId: card, attributeKey: 'strength' }), refused('NOT_YOUR_TURN'));
  assert.deepEqual(service.takeCard(picker, { turnId, characterId: closed, attributeKey: 'strength' }), refused('CARD_NOT_OPEN'));
  assert.deepEqual(service.selectAttribute(picker, { turnId, attributeKey: 'strength' }), refused('CARD_NOT_OPEN'), 'a card must be named');
  assert.deepEqual(service.takeCard(picker, { turnId, characterId: card, attributeKey: 'strength' }), accepted);
  assert.deepEqual(service.takeCard(picker, { turnId, characterId: card, attributeKey: 'strength' }), accepted, 'a second click changes nothing');
  assert.equal(match.selections.length, 1);

  // The card stays on the table, taken.
  const state = view(room);
  assert.equal(state.openCards?.length, 30);
  assert.deepEqual(state.selections.map(({ character }) => character.characterId), [card]);
  assert.deepEqual(service.takeCard(other, { turnId: turnId + 1, characterId: card, attributeKey: 'speed' }), refused('CARD_NOT_OPEN'));
  assert.deepEqual(service.takeCard(other, { turnId: turnId + 1, characterId: second, attributeKey: 'speed' }), accepted);
});

test('a whole 2 against 2: the sides take turns, there is no vote, and nobody else’s card is sent', () => {
  const { makeDraft, startAndLook, playToTheEnd, view, nameOf } = setUp();
  const room = makeDraft('Archit', 'Rin', 'Kabir', 'Mei');
  startAndLook(room);
  const { match } = room;
  assert.ok(match);
  const order = match.order.map(nameOf);
  const played = playToTheEnd(room);
  assert.equal(played.length, 2 * attributes.length);
  assert.deepEqual(played.slice(0, 4), order, 'the first round follows the chosen order');
  assert.deepEqual(played.slice(4, 8), order, 'and so does every round after it');
  const state = view(room);
  assert.equal(state.status, 'finished', 'straight to the results, with no vote');
  assert.equal(state.vote, null);
  assert.equal(state.results?.teams?.length, 2);
  const shown = new Set([...(state.openCards ?? []), ...state.selections.map(({ character }) => character)].map(({ characterId }) => characterId));
  assert.deepEqual([...shown].sort(), [...match.openCards].sort(), 'only the 30 cards are ever shown');
});

test('a teammate suggests a card, everyone sees it, and it is taken when time runs out', () => {
  const { service, clock, makeDraft, as, startAndLook, nameOf, view } = setUp();
  const room = makeDraft('Archit', 'Rin', 'Kabir', 'Mei');
  startAndLook(room);
  const { match } = room;
  assert.ok(match?.turn);
  const { turnId, playerId } = match.turn;
  const pickerTeam = match.players.find((player) => player.playerId === playerId)?.team;
  const mate = match.players.find((player) => player.team === pickerTeam && player.playerId !== playerId);
  const rival = match.players.find((player) => player.team !== pickerTeam);
  assert.ok(mate && rival);
  const card = match.openCards[12] ?? '';

  assert.deepEqual(service.suggestCard(as(nameOf(rival.playerId)), { turnId, characterId: card }), refused('NOT_TEAMMATE'));
  assert.deepEqual(service.suggestAttribute(as(nameOf(mate.playerId)), { turnId, attributeKey: 'speed' }), refused('NOT_TEAM_DUEL'));
  assert.deepEqual(service.suggestCard(as(nameOf(mate.playerId)), { turnId, characterId: card }), accepted);
  assert.deepEqual(view(room).turn?.suggestedCard, { playerId: mate.playerId, characterId: card });

  clock.advance(20_000 + timing.turnBufferMs);
  const [pick] = match.selections;
  assert.deepEqual([pick?.playerId, pick?.character.characterId, pick?.source], [playerId, card, 'auto']);
  assert.equal(view(room).turn?.suggestedCard, null, 'the next turn starts without it');
});

test('a teammate who leaves takes their suggested card with them, so everyone still gets the state', () => {
  const { service, makeDraft, as, startAndLook, nameOf, view } = setUp();
  const room = makeDraft('Archit', 'Rin', 'Kabir', 'Mei');
  startAndLook(room);
  const { match } = room;
  assert.ok(match?.turn);
  const { turnId, playerId } = match.turn;
  const team = match.players.find((player) => player.playerId === playerId)?.team;
  const mate = match.players.find((player) => player.team === team && player.playerId !== playerId);
  assert.ok(mate);
  assert.deepEqual(service.suggestCard(as(nameOf(mate.playerId)), { turnId, characterId: match.openCards[12] ?? '' }), accepted);
  assert.deepEqual(service.leaveRoom(as(nameOf(mate.playerId))), accepted);

  // A state that doesn't fit its schema is never sent, and every page would wait for the next turn.
  const { turn } = roomStateSchema.parse(view(room));
  assert.deepEqual([turn?.turnId, turn?.suggestedCard, turn?.suggesterIds], [turnId, null, []]);
});

test('a player who leaves a 1 against 1 during the look loses by walkover', () => {
  const { service, makeDraft, as, view } = setUp();
  const room = makeDraft('Archit', 'Rin');
  assert.deepEqual(service.startGame(as('Archit')), accepted);
  assert.deepEqual(service.leaveRoom(as('Rin')), accepted);
  const state = view(room);
  assert.equal(state.status, 'finished');
  assert.equal(state.results?.endReason, 'walkover');
  assert.equal(state.look, null);
});

// --- The rematch -----------------------------------------------------------------------

test('a Mega draft rematch lays out 30 fresh cards, keeps the size, and needs every player ready', () => {
  const { service, clock, makeDraft, as, startAndLook, playToTheEnd, modes, readyAll, view } = setUp();
  const room = makeDraft('Archit', 'Rin');
  startAndLook(room);
  playToTheEnd(room);
  const before = room.match?.openCards ?? [];
  assert.deepEqual(modes(room), ['mega-draft', 'normal', 'bid-war'], 'a Team duel needs 4');

  readyAll('Archit');
  assert.deepEqual(service.startRematch(as('Archit')), refused('NOT_ENOUGH_PLAYERS'), 'Rin isn’t ready');
  readyAll('Rin');
  assert.deepEqual(service.startRematch(as('Archit')), accepted);
  assert.deepEqual(service.startRematch(as('Archit')), refused('GAME_ALREADY_STARTED'), 'a second click starts nothing');
  const { match } = room;
  assert.ok(match);
  assert.equal(match.openCards.length, 30);
  assert.notDeepEqual(match.openCards, before, 'new cards');
  assert.equal(match.turn, null, 'everyone looks at the new cards first');
  assert.equal(view(room).look?.remainingMs, lookMs);
  clock.advance(lookMs);
  assert.ok(match.turn);
});

test('on the results page, the host can make a 2 against 2 into 1 against 1 when only two are left', () => {
  const { service, makeDraft, as, startAndLook, playToTheEnd, modes, lineup, readyAll } = setUp();
  const room = makeDraft('Archit', 'Rin', 'Kabir', 'Mei');
  startAndLook(room);
  playToTheEnd(room);
  assert.deepEqual(modes(room), ['mega-draft', 'normal', 'team-duel', 'bid-war']);

  assert.deepEqual(service.leaveRoom(as('Mei')), accepted);
  assert.deepEqual(modes(room), ['mega-draft', 'normal'], 'with 3 here, only Normal fits');
  assert.deepEqual(service.updateSettings(as('Archit'), { maxPlayers: 2 }), refused('INVALID_SETTINGS'));
  assert.deepEqual(service.leaveRoom(as('Kabir')), accepted);
  assert.deepEqual(service.updateSettings(as('Rin'), { maxPlayers: 2 }), refused('NOT_HOST'));
  assert.deepEqual(service.updateSettings(as('Archit'), { maxPlayers: 3 }), refused('INVALID_SETTINGS'));
  assert.deepEqual(service.updateSettings(as('Archit'), { maxPlayers: 2 }), accepted);
  assert.deepEqual(lineup(room), ['Archit -', 'Rin -']);
  assert.equal(room.settings.maxPlayers, 4, 'the finished match keeps its own');

  readyAll('Archit', 'Rin');
  assert.deepEqual(service.startRematch(as('Archit')), accepted);
  assert.deepEqual(room.settings, { mode: 'mega-draft', howToWin: 'highest-score', maxPlayers: 2, turnSeconds: 20, animeCategories: ['naruto'] });
  assert.deepEqual(room.match?.players.map(({ team }) => team), [null, null]);
});

test('someone who comes back to a next match made for two doesn’t lock the host out of its settings', () => {
  const { service, clock, makeDraft, as, startAndLook, playToTheEnd, modes, lineup, readyAll } = setUp();
  const room = makeDraft('Archit', 'Rin', 'Kabir', 'Mei');
  startAndLook(room);
  playToTheEnd(room);
  for (const name of ['Kabir', 'Mei']) service.dropPlayer(as(name));
  clock.advance(timing.resultsSeatMs);
  assert.deepEqual(service.updateSettings(as('Archit'), { maxPlayers: 2 }), accepted);
  assert.ok(service.reconnect(as('Kabir')).ok);
  assert.deepEqual(lineup(room), ['Archit -', 'Rin -', 'Kabir -']);

  // Three are here now, for two seats. That says nothing about the turns, the anime or how to win.
  for (const change of [{ turnSeconds: 10 }, { howToWin: 'clash' }, { animeCategories: ['naruto', 'bleach'] }]) {
    assert.deepEqual(service.updateSettings(as('Archit'), change), accepted, JSON.stringify(change));
  }
  assert.deepEqual(room.rematch?.settings, { mode: 'mega-draft', howToWin: 'clash', maxPlayers: 2, turnSeconds: 10, animeCategories: ['bleach', 'naruto'] });
  assert.deepEqual(service.updateSettings(as('Archit'), { maxPlayers: 3 }), refused('INVALID_SETTINGS'));

  // The page offers Normal, and Normal has a seat for each of them.
  assert.deepEqual(modes(room), ['mega-draft', 'normal']);
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'normal' }), accepted);
  assert.equal(room.rematch?.settings.maxPlayers, 4, 'the seats of the match just played');
  readyAll('Archit', 'Rin', 'Kabir');
  assert.deepEqual(service.startRematch(as('Archit')), accepted);
  assert.equal(room.match?.players.length, 3);
});

test('a Normal rematch can become a Mega draft with 2 or 4 players here, with 20-second turns', () => {
  const { service, clock, makeRoom, as, modes, lineup, readyAll } = setUp();
  const room = makeRoom('Archit', 'Rin', 'Kabir');
  assert.deepEqual(service.updateSettings(as('Archit'), { animeCategories: ['naruto'], turnSeconds: 10 }), accepted);
  assert.deepEqual(service.startGame(as('Archit')), accepted);
  while (room.match?.turn) {
    const { turnId, playerId } = room.match.turn;
    const attributeKey = unfilledAttributes(room.match, playerId)[0]?.key ?? '';
    assert.deepEqual(service.selectAttribute({ roomCode: room.roomCode, playerId }, { turnId, attributeKey }), accepted);
  }
  clock.advance(timing.voteMs);
  assert.deepEqual(modes(room), ['normal'], 'neither fits 3 players');
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'mega-draft' }), refused('INVALID_SETTINGS'));

  assert.deepEqual(service.leaveRoom(as('Kabir')), accepted);
  assert.deepEqual(modes(room), ['normal', 'mega-draft', 'bid-war']);
  assert.deepEqual(service.updateSettings(as('Archit'), { mode: 'mega-draft' }), accepted);
  assert.deepEqual(room.rematch?.settings, { mode: 'mega-draft', howToWin: 'highest-score', maxPlayers: 2, turnSeconds: 20, animeCategories: ['naruto'] });
  assert.deepEqual(lineup(room), ['Archit -', 'Rin -']);
  readyAll('Archit', 'Rin');
  assert.deepEqual(service.startRematch(as('Archit')), accepted);
  assert.equal(room.match?.mode, 'mega-draft');
  assert.equal(room.match?.openCards.length, 30);
});
