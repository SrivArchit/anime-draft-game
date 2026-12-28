// A whole Team duel over real sockets. socketTest checks every message for ratings,
// weights, coming cards and early results.

import type { RoomState } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { expectTeamResults, withoutLuck } from './expectedResults.ts';
import { codeOf, done, type Player } from './players.ts';
import { attributes, catalogue, socketTest } from './socketTest.ts';
import { checkNoEarlyResults, checkNothingBlocked, checkSameStates, look, lookAtTurn, openTable, start, takeTurn, think } from './table.ts';

const pool = catalogue.characters.filter(({ categoryKey }) => categoryKey === 'naruto');

/** Each player's name and team, and whether they want to switch, in seat order. */
const teamsOf = (state: RoomState) =>
  state.players.map(({ username, team, wantsToSwitch }) => `${username} ${team}${wantsToSwitch ? ' wants to switch' : ''}`);

socketTest('a Team duel: two players swap teams, 20 turns in team order, a forfeit, and team results with no vote', async (world) => {
  const names = ['Archit Red', 'Rin Red', 'Kabir Red', 'Mei Red'];
  const table = await openTable(world, names, { mode: 'team-duel', animeCategories: ['naruto'] });
  const [archit, rin, kabir, mei] = table.players as [Player, Player, Player, Player];
  assert.deepEqual(teamsOf(await look(table)), ['Archit Red 1', 'Rin Red 1', 'Kabir Red 2', 'Mei Red 2']);

  // Rin waits, because Team 2 is full, and swaps places with Kabir when he asks too.
  think(world);
  assert.deepEqual(await rin.client.ask('switch_team', { wants: true }), done);
  assert.deepEqual(teamsOf(await look(table)), ['Archit Red 1', 'Rin Red 1 wants to switch', 'Kabir Red 2', 'Mei Red 2']);
  assert.equal(codeOf(await rin.client.ask('switch_team', { wants: 'yes' })), 'INVALID_PAYLOAD');
  assert.equal(codeOf(await rin.client.ask('switch_team', { wants: true, team: 2 })), 'INVALID_PAYLOAD');
  think(world);
  assert.deepEqual(await kabir.client.ask('switch_team', { wants: true }), done);
  assert.deepEqual(teamsOf(await look(table)), ['Archit Red 1', 'Kabir Red 1', 'Rin Red 2', 'Mei Red 2']);
  assert.equal(codeOf(await archit.client.ask('update_lobby_settings', { maxPlayers: 3 })), 'INVALID_SETTINGS');

  think(world);
  await start(table);
  const { settings } = await look(table);
  assert.equal(settings.mode, 'team-duel');
  assert.equal(codeOf(await mei.client.ask('switch_team', { wants: true })), 'GAME_ALREADY_STARTED');

  // Kabir suggests a free attribute to Archit, his teammate, and everyone sees it. Rin can't.
  const { turn } = await look(table);
  assert.ok(turn);
  const tip = turn.availableAttributes[1] ?? '';
  assert.deepEqual(turn.suggesterIds, [kabir.session.playerId]);
  think(world);
  assert.equal(codeOf(await rin.client.ask('suggest_attribute', { turnId: turn.turnId, attributeKey: tip })), 'NOT_TEAMMATE');
  assert.equal(codeOf(await kabir.client.ask('suggest_attribute', { turnId: turn.turnId, attributeKey: 7 })), 'INVALID_PAYLOAD');
  assert.equal(codeOf(await kabir.client.ask('suggest_attribute', { turnId: turn.turnId })), 'INVALID_PAYLOAD');
  think(world);
  assert.deepEqual(await kabir.client.ask('suggest_attribute', { turnId: turn.turnId, attributeKey: tip }), done);
  assert.deepEqual((await look(table)).turn?.suggestion, { playerId: kabir.session.playerId, attributeKey: tip });
  for (const client of table.clients) assert.ok(client.states().some((state) => state.turn?.suggestion?.attributeKey === tip));

  // Team 1's first player, Team 2's first, Team 1's second, Team 2's second.
  const order: string[] = [];
  const play = async () => {
    think(world);
    const { player } = await lookAtTurn(table);
    order.push(['Archit', 'Rin', 'Kabir', 'Mei'][table.players.indexOf(player)] ?? '');
    await takeTurn(table);
  };
  for (let turns = 0; turns < 4; turns += 1) await play();
  assert.deepEqual(order, ['Archit', 'Rin', 'Kabir', 'Mei']);
  assert.equal((await look(table)).turn?.suggestion, null, 'each turn starts without one');

  // Mei leaves on Archit's turn, so Rin plays all of Team 2's turns from now on.
  think(world);
  assert.deepEqual(await mei.client.ask('leave_room'), done);
  while ((await look(table)).turn) await play();
  const rest = order.slice(4);
  assert.equal(order.length, 2 * attributes.length);
  assert.deepEqual(rest, Array.from(rest, (_, turn) => ['Archit', 'Rin', 'Kabir', 'Rin'][turn % 4]));

  const state = await look(table);
  assert.equal(state.status, 'finished');
  assert.equal(state.vote, null);
  const ids = (players: Player[]) => players.map(({ session }) => session.playerId);
  const expected = expectTeamResults({
    attributes,
    pool,
    teams: [
      { team: 1, playerIds: ids([archit, kabir]) },
      { team: 2, playerIds: ids([rin, mei]) },
    ],
    forfeitedIds: ids([mei]),
    picks: table.picks,
  });
  assert.deepEqual(withoutLuck(state.results), expected);
  assert.deepEqual(state.results?.winnerIds.includes(mei.session.playerId), false);

  // Nobody ever saw a vote, and the results came only at the end.
  for (const client of table.clients) assert.ok(client.states().every(({ status }) => status !== 'voting'));
  table.clients = table.clients.filter((client) => client !== mei.client);
  // The server's picks are the ones the test made, each with its player.
  const seen = state.selections.map(({ playerId, character, attributeKey }) => ({ playerId, characterId: character.characterId, attributeKey }));
  assert.deepEqual(seen, table.picks);
  checkNothingBlocked(table);
  checkNoEarlyResults(table);
  assert.ok(checkSameStates(table).compared > 10);

  // On the results page Mei is out, so Team 2 has a free place and Kabir moves there at once.
  const seat = ({ session }: Player, team: 1 | 2) => ({ playerId: session.playerId, team, wantsToSwitch: false });
  think(world);
  assert.deepEqual(await kabir.client.ask('switch_team', { wants: true }), done);
  let next = await look(table);
  assert.deepEqual(next.rematch?.teams, [seat(archit, 1), seat(rin, 2), seat(kabir, 2)]);
  assert.deepEqual(next.players.map(({ team }) => team), [1, 1, 2, 2], 'the results keep the teams that played');
  // With 3 players left, the host can make the rematch Normal.
  assert.deepEqual(next.rematch?.modes, ['team-duel', 'normal']);
  think(world);
  assert.equal(codeOf(await rin.client.ask('update_lobby_settings', { mode: 'normal' })), 'NOT_HOST');
  think(world);
  assert.deepEqual(await archit.client.ask('update_lobby_settings', { mode: 'normal' }), done);
  next = await look(table);
  assert.deepEqual([next.rematch?.settings.mode, next.rematch?.modes, next.rematch?.teams], ['normal', ['normal'], null]);
  assert.equal(next.settings.mode, 'team-duel');
  think(world);
  assert.equal(codeOf(await rin.client.ask('switch_team', { wants: true })), 'NOT_TEAM_DUEL');
});
