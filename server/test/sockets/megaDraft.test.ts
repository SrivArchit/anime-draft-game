// Whole Mega drafts over real sockets, 1 against 1 and 2 against 2. socketTest checks
// every message for ratings, weights and coming cards, and that the open cards are
// exactly the 30 the server laid out.

import type { RoomState } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { timing } from '../../src/config/game.ts';
import { buildCatalogue } from '../../src/persistence/characterCatalogue.ts';
import { expectResults, expectTeamResults } from './expectedResults.ts';
import { codeOf, done, type Player } from './players.ts';
import { attributes, makeCharacters, socketTest } from './socketTest.ts';
import { checkNothingBlocked, checkSameStates, look, lookAtTurn, openTable, start, think, type Table } from './table.ts';

// Naruto has more than the 30 cards, so some characters are never shown.
const catalogue = buildCatalogue([...makeCharacters('Naruto', 36, 827_364_001), ...makeCharacters('Bleach', 12, 918_273_001)]);
const pool = catalogue.characters.filter(({ categoryKey }) => categoryKey === 'naruto');
const lookMs = 15_000;
const turnMs = 20_000 + timing.turnBufferMs;

/** The cards nobody has taken yet. */
const freeCardsOf = (state: RoomState) =>
  (state.openCards ?? []).map(({ characterId }) => characterId).filter((id) => !state.selections.some(({ character }) => character.characterId === id));

/** Whoever's turn it is takes a free card into a free attribute, not always the first of either. */
async function takeCard(table: Table): Promise<string> {
  const state = await look(table);
  const { turn, player } = await lookAtTurn(table);
  const free = freeCardsOf(state);
  const characterId = free[(turn.turnId * 7) % free.length] ?? '';
  const attributeKey = turn.availableAttributes[(turn.turnId * 3) % turn.availableAttributes.length] ?? '';
  assert.equal(turn.character, null, 'no card is dealt');
  assert.deepEqual(await player.client.ask('take_card', { turnId: turn.turnId, characterId, attributeKey }), done);
  table.picks.push({ playerId: turn.playerId, characterId, attributeKey });
  return player.session.playerId;
}

const ids = (players: Player[]) => players.map(({ session }) => session.playerId);

socketTest(
  'a Mega draft of 1 against 1: the look, bad requests, 20 turns in the chosen order, results with no vote, and a rematch',
  async (world) => {
    const table = await openTable(world, ['Archit Red', 'Rin Red'], { mode: 'mega-draft', maxPlayers: 2, animeCategories: ['naruto'] });
    const [archit, rin] = table.players as [Player, Player];
    const lobby = await look(table);
    assert.deepEqual([lobby.settings.maxPlayers, lobby.settings.turnSeconds], [2, 20], 'Mega draft sets 20-second turns');
    assert.deepEqual([lobby.openCards, lobby.look], [null, null]);
    assert.deepEqual(lobby.players.map(({ team }) => team), [null, null], '1 against 1 has no teams');
    think(world);
    assert.equal(codeOf(await archit.client.ask('update_lobby_settings', { maxPlayers: 3 })), 'INVALID_SETTINGS');

    think(world);
    await start(table);
    const looking = await look(table);
    assert.equal(looking.status, 'in_progress');
    assert.equal(looking.turn, null);
    assert.equal(looking.openCards?.length, 30);
    assert.equal(looking.look?.remainingMs, lookMs);
    const starterId = looking.look?.starterId;
    assert.ok(starterId === archit.session.playerId || starterId === rin.session.playerId);
    const [card = ''] = freeCardsOf(looking);
    assert.equal(codeOf(await archit.client.ask('take_card', { turnId: 1, characterId: card, attributeKey: 'iq' })), 'GAME_NOT_ACTIVE');

    world.clock.advance(lookMs);
    const { turn, player } = await lookAtTurn(table);
    assert.equal(turn.playerId, starterId, 'the player shown during the look starts');
    assert.equal(turn.remainingMs, 20_000);
    const closed = pool.find(({ slug }) => !looking.openCards?.some(({ characterId }) => characterId === slug))?.slug ?? '';
    const ask = (payload: object) => player.client.ask('take_card', payload);
    assert.equal(codeOf(await ask({ turnId: turn.turnId, characterId: closed, attributeKey: 'iq' })), 'CARD_NOT_OPEN');
    assert.equal(codeOf(await ask({ turnId: turn.turnId, attributeKey: 'iq' })), 'INVALID_PAYLOAD');
    assert.equal(codeOf(await ask({ turnId: turn.turnId, characterId: card, attributeKey: 'iq', extra: 1 })), 'INVALID_PAYLOAD');
    assert.equal(codeOf(await player.client.ask('select_attribute', { turnId: turn.turnId, attributeKey: 'iq' })), 'CARD_NOT_OPEN');
    const other = player === archit ? rin : archit;
    assert.equal(codeOf(await other.client.ask('suggest_card', { turnId: turn.turnId, characterId: card })), 'NOT_TEAMMATE');

    const order: string[] = [];
    while ((await look(table)).turn) {
      think(world);
      order.push(await takeCard(table));
    }
    assert.equal(order.length, 2 * attributes.length);
    const other1 = starterId === archit.session.playerId ? rin.session.playerId : archit.session.playerId;
    assert.deepEqual(order, Array.from(order, (_, index) => (index % 2 === 0 ? starterId : other1)), 'the two take turns');

    const state = await look(table);
    assert.equal(state.status, 'finished', 'no vote');
    assert.equal(state.vote, null);
    assert.equal(state.results?.teams, null);
    const expected = expectResults({ attributes, pool, finishedIds: ids([archit, rin]), forfeitedIds: [], picks: table.picks });
    assert.deepEqual(state.results, expected);
    for (const client of table.clients) assert.ok(client.states().every(({ status }) => status !== 'voting'));
    checkNothingBlocked(table);
    assert.ok(checkSameStates(table).compared > 10);

    // Both play again: 30 new cards, and a new look at them.
    assert.deepEqual(state.rematch?.modes, ['mega-draft', 'normal', 'bid-war']);
    for (const { client } of [archit, rin]) assert.deepEqual(await client.ask('set_rematch_ready', { ready: true }), done);
    think(world);
    assert.deepEqual(await archit.client.ask('start_rematch'), done);
    const again = await look(table);
    assert.deepEqual([again.status, again.matchNumber, again.openCards?.length, again.look?.remainingMs], ['in_progress', 2, 30, lookMs]);
    assert.notDeepEqual(again.openCards, looking.openCards);
  },
  { catalogue },
);

socketTest(
  'a Mega draft of 2 against 2: suggestions, a timeout that takes the suggested card, a forfeit, and team results with no vote',
  async (world) => {
    const names = ['Archit Red', 'Rin Red', 'Kabir Red', 'Mei Red'];
    const table = await openTable(world, names, { mode: 'mega-draft', animeCategories: ['naruto'] });
    const [archit, rin, kabir, mei] = table.players as [Player, Player, Player, Player];
    const lobby = await look(table);
    assert.deepEqual([lobby.settings.maxPlayers, lobby.settings.turnSeconds], [4, 20]);
    assert.deepEqual(lobby.players.map(({ team }) => team), [1, 1, 2, 2]);

    think(world);
    await start(table);
    world.clock.advance(lookMs);
    const state = await look(table);
    const { turn, player } = await lookAtTurn(table);
    const teamOf = (someone: Player) => state.players.find(({ playerId }) => playerId === someone.session.playerId)?.team;
    const mate = table.players.find((someone) => someone !== player && teamOf(someone) === teamOf(player));
    const rival = table.players.find((someone) => teamOf(someone) !== teamOf(player));
    assert.ok(mate && rival);
    assert.deepEqual(turn.suggesterIds, [mate.session.playerId]);

    // The teammate suggests a card, and everyone sees it. The other team can't.
    const tip = freeCardsOf(state)[17] ?? '';
    think(world);
    assert.equal(codeOf(await rival.client.ask('suggest_card', { turnId: turn.turnId, characterId: tip })), 'NOT_TEAMMATE');
    assert.equal(codeOf(await mate.client.ask('suggest_card', { turnId: turn.turnId, characterId: 7 })), 'INVALID_PAYLOAD');
    assert.equal(codeOf(await mate.client.ask('suggest_attribute', { turnId: turn.turnId, attributeKey: 'iq' })), 'NOT_TEAM_DUEL');
    assert.deepEqual(await mate.client.ask('suggest_card', { turnId: turn.turnId, characterId: tip }), done);
    assert.deepEqual((await look(table)).turn?.suggestedCard, { playerId: mate.session.playerId, characterId: tip });
    for (const client of table.clients) assert.ok(client.states().some((seen) => seen.turn?.suggestedCard?.characterId === tip));

    // The picker lets the time run out, so the suggested card is taken, into a random free attribute.
    world.clock.advance(turnMs);
    const afterAuto = await look(table);
    const [auto] = afterAuto.selections;
    assert.deepEqual([auto?.playerId, auto?.character.characterId, auto?.source], [player.session.playerId, tip, 'auto']);
    table.picks.push({ playerId: player.session.playerId, characterId: tip, attributeKey: auto?.attributeKey ?? '' });
    assert.equal(afterAuto.turn?.suggestedCard, null, 'the next turn starts without it');

    // Three more turns, then Mei leaves, so her teammate takes the team's turns.
    for (let turns = 0; turns < 3; turns += 1) {
      think(world);
      await takeCard(table);
    }
    think(world);
    assert.deepEqual(await mei.client.ask('leave_room'), done);
    table.clients = table.clients.filter((client) => client !== mei.client);
    while ((await look(table)).turn) {
      think(world);
      const playerId = await takeCard(table);
      assert.notEqual(playerId, mei.session.playerId);
    }

    const finished = await look(table);
    assert.equal(finished.status, 'finished');
    assert.equal(finished.vote, null);
    const expected = expectTeamResults({
      attributes,
      pool,
      teams: [
        { team: 1, playerIds: ids([archit, rin]) },
        { team: 2, playerIds: ids([kabir, mei]) },
      ],
      forfeitedIds: ids([mei]),
      picks: table.picks,
    });
    assert.deepEqual(finished.results, expected);
    const taken = finished.selections.map(({ character }) => character.characterId);
    assert.equal(new Set(taken).size, 2 * attributes.length, 'no card was taken twice');
    checkNothingBlocked(table);
  },
  { catalogue },
);
