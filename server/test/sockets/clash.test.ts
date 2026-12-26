// The Clash with real connections. The harness checks every message for ratings and
// weights, for results during the Clash, and for any round before it is fought.
//
// The last test plays the same match twice, with ratings that give every round the same
// winner and label but a different gap. Everything before the results must be the same.

import type { RoomState } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { assertValidAttributes, attributes as realAttributes, clashTiming, limits, timing, type Attribute } from '../../src/config/game.ts';
import { buildCatalogue, type CharacterCatalogue } from '../../src/persistence/characterCatalogue.ts';
import { codeOf, comeBack, done, drop, lastState, makeRoom, playAllPicks, sync, type Player } from './players.ts';
import { attributes, socketTest, type Message, type World } from './socketTest.ts';
import { checkNothingBlocked, checkSameStates, look, lookAtTurn, openTable, start, takeTurn, think } from './table.ts';

const roundMs = clashTiming.lookMs + clashTiming.resultMs;

/** Starts a match won by a Clash with these players, and makes every pick. The Clash then runs. */
async function playToTheClash(world: World, ...names: [string, ...string[]]) {
  const table = await makeRoom(world, ...names);
  assert.deepEqual(await table.host.client.ask('update_lobby_settings', { howToWin: 'clash' }), done);
  assert.deepEqual(await table.host.client.ask('start_game'), done);
  await playAllPicks(world, table.players);
  await flushAll(table.players);
  for (const player of table.players) assert.equal(lastState(player).status, 'clash');
  return table;
}

async function flushAll(players: Player[]): Promise<void> {
  for (const { client } of players) if (client.isConnected()) await client.flush();
}

function clashOf(player: Player): NonNullable<RoomState['clash']> {
  const { clash } = lastState(player);
  assert.ok(clash, 'expected the Clash to run');
  return clash;
}

const skip = ({ client }: Player) => client.ask('skip_clash');
const idsOf = (...players: Player[]) => players.map(({ session }) => session.playerId);

socketTest('the Clash shows one round at a time: 2 seconds to look, 2 for the result, then the results', async (world) => {
  const { players } = await playToTheClash(world, 'Archit', 'Rin');
  const [archit, rin] = players as [Player, Player];
  const start = lastState(archit);
  assert.deepEqual([start.results, start.rematch, start.vote], [null, null, null], 'no results, rematch or vote yet');
  const first = clashOf(archit);
  assert.deepEqual(first, {
    round: 1,
    roundCount: attributes.length,
    phase: 'look',
    remainingMs: clashTiming.lookMs,
    attributeKey: first.attributeKey,
    wonBy: null,
    label: null,
    past: [],
    points: [
      { playerIds: idsOf(archit), points: 0 },
      { playerIds: idsOf(rin), points: 0 },
    ],
    skippedIds: [],
  });

  // Every round, to the end. The harness checks that each shows only what was fought.
  const fought: RoomState['clash'][] = [];
  for (let round = 1; round <= attributes.length; round += 1) {
    world.clock.advance(clashTiming.lookMs - 1);
    await flushAll(players);
    assert.deepEqual([clashOf(rin).round, clashOf(rin).phase], [round, 'look']);
    world.clock.advance(1);
    await flushAll(players);
    const shown = clashOf(rin);
    assert.deepEqual([shown.round, shown.phase, shown.remainingMs], [round, 'result', clashTiming.resultMs]);
    assert.ok(shown.label && shown.wonBy);
    fought.push(shown);
    world.clock.advance(clashTiming.resultMs);
    await flushAll(players);
  }

  const end = lastState(archit);
  assert.deepEqual([end.status, end.clash], ['finished', null]);
  const rounds = end.results?.rounds;
  assert.ok(rounds);
  assert.deepEqual(
    rounds,
    fought.map((round) => ({ attributeKey: round?.attributeKey, wonBy: round?.wonBy, label: round?.label })),
  );
  assert.deepEqual(new Set(rounds.map(({ attributeKey }) => attributeKey)), new Set(attributes.map(({ key }) => key)), 'each attribute once');
  const lastPoints = fought.at(-1)?.points ?? [];
  for (const { playerId, roundsWon } of end.results?.ranking ?? []) {
    assert.equal(roundsWon, lastPoints.find(({ playerIds }) => playerIds.includes(playerId))?.points);
  }
  assert.notEqual(end.rematch, null);
  assert.equal(end.vote, null, 'no vote with a Clash');
});

socketTest('Skip opens the results once every connected player in the match has pressed it, and can’t be undone', async (world) => {
  const { players } = await playToTheClash(world, 'Archit', 'Rin', 'Sora');
  const [archit, rin, sora] = players as [Player, Player, Player];
  assert.deepEqual(await skip(archit), done);
  assert.deepEqual(await skip(archit), done, 'pressing it again changes nothing');
  await flushAll(players);
  assert.deepEqual(clashOf(sora).skippedIds, idsOf(archit));
  assert.deepEqual(await skip(rin), done);
  await flushAll(players);
  assert.equal(lastState(sora).status, 'clash', 'Sora hasn’t pressed it');

  // Sora leaves instead, which keeps their result. The two still here have both skipped.
  assert.deepEqual(await sora.client.ask('leave_room'), done);
  await flushAll([archit, rin]);
  const after = lastState(archit);
  assert.deepEqual([after.status, after.clash], ['finished', null]);
  assert.equal(after.results?.ranking.filter(({ rank }) => rank !== null).length, 3);
  assert.equal(codeOf(await skip(archit)), 'CLASH_OVER');
});

socketTest('nobody can forfeit in the Clash: who leaves or drops keeps their result, and the 2-minute seat hold applies', async (world) => {
  const { players } = await playToTheClash(world, 'Archit', 'Rin', 'Sora');
  const [archit, rin, sora] = players as [Player, Player, Player];
  assert.deepEqual(await rin.client.ask('leave_room'), done);
  await drop(world, sora);
  await flushAll([archit]);
  const during = lastState(archit);
  assert.equal(during.status, 'clash');
  assert.deepEqual(
    during.players.map(({ status, connection, graceRemainingMs }) => [status, connection, graceRemainingMs]),
    [
      ['active', 'connected', null],
      ['active', 'offline', null],
      ['active', 'reconnecting', timing.resultsSeatMs],
    ],
  );
  // All three still take part.
  assert.deepEqual(clashOf(archit).points.map(({ playerIds }) => playerIds), [idsOf(archit), idsOf(rin), idsOf(sora)]);
  assert.equal(codeOf(await skip(rin)), 'NOT_IN_ROOM', 'Rin has left the room');

  world.clock.advance(attributes.length * roundMs);
  await flushAll([archit]);
  assert.equal(lastState(archit).status, 'finished');
  assert.equal(lastState(archit).results?.ranking.filter(({ score }) => score !== null).length, 3);
});

socketTest('a reload in the Clash shows the round on show, with its time left', async (world) => {
  const { players } = await playToTheClash(world, 'Archit', 'Rin');
  const [archit, rin] = players as [Player, Player];
  world.clock.advance(roundMs + clashTiming.lookMs + 500); // the second round's result, 1.5 seconds left
  await flushAll(players);
  const before = clashOf(rin);
  await drop(world, archit);
  const back = await comeBack(world, archit.session);
  assert.equal(back.state.status, 'clash');
  assert.deepEqual(back.state.clash, { ...before, remainingMs: clashTiming.resultMs - 500 });
  assert.equal(back.state.results, null);
});

socketTest('there is no Clash after a walkover, and Skip is refused outside one', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin');
  assert.deepEqual(await host.client.ask('update_lobby_settings', { howToWin: 'clash' }), done);
  assert.equal(codeOf(await host.client.ask('skip_clash')), 'CLASH_OVER', 'not in the lobby');
  assert.deepEqual(await host.client.ask('start_game'), done);
  assert.equal(codeOf(await host.client.ask('skip_clash')), 'CLASH_OVER', 'not during the match');
  assert.equal(codeOf(await host.client.ask('skip_clash', { now: true })), 'INVALID_PAYLOAD');
  assert.deepEqual(await guests[0]?.client.ask('leave_room'), done);
  await host.client.flush();
  const state = lastState(host);
  assert.deepEqual([state.status, state.results?.endReason, state.clash, state.results?.rounds], ['finished', 'walkover', null, null]);
  assert.ok(state.rematch);
  assert.equal(codeOf(await host.client.ask('skip_clash')), 'CLASH_OVER');
});

socketTest('flags wait for the Clash, and after it say what the pick was up against', async (world) => {
  const { players } = await playToTheClash(world, 'Archit', 'Rin');
  const [archit, rin] = players as [Player, Player];
  const { selections } = lastState(archit);
  const mine = selections.find(({ playerId }) => playerId === archit.session.playerId);
  assert.ok(mine);
  assert.equal(codeOf(await archit.client.ask('flag_pick', { turnId: mine.turnId, direction: 'worse' })), 'NOT_ON_RESULTS');

  for (const player of players) assert.deepEqual(await skip(player), done);
  await flushAll(players);
  const { results } = lastState(archit);
  assert.deepEqual(await archit.client.ask('flag_pick', { turnId: mine.turnId, direction: 'worse' }), done);
  const against = selections.find(({ playerId, attributeKey }) => playerId === rin.session.playerId && attributeKey === mine.attributeKey);
  const label = results?.rounds?.find(({ attributeKey }) => attributeKey === mine.attributeKey)?.label;
  assert.ok(against && label);
  assert.deepEqual(
    world.flags.flags.map(({ clash }) => clash),
    [{ againstIds: [against.character.characterId], label }],
  );
});

socketTest('a rematch can change the way to win, and every rematch with a Clash has its own', async (world) => {
  const { host, players } = await playToTheClash(world, 'Archit', 'Rin');
  for (const player of players) assert.deepEqual(await skip(player), done);
  const ready = async () => {
    for (const { client } of players) assert.deepEqual(await client.ask('set_rematch_ready', { ready: true }), done);
  };
  await ready();
  assert.deepEqual(await host.client.ask('start_rematch'), done);
  await playAllPicks(world, players);
  await flushAll(players);
  const second = lastState(host);
  assert.deepEqual([second.status, second.matchNumber, second.clash?.round, second.clash?.skippedIds], ['clash', 2, 1, []]);

  world.clock.advance(attributes.length * roundMs);
  await flushAll(players);
  assert.equal(lastState(host).status, 'finished');
  assert.deepEqual(await host.client.ask('update_lobby_settings', { howToWin: 'highest-score' }), done);
  await ready();
  assert.deepEqual(await host.client.ask('start_rematch'), done);
  await playAllPicks(world, players);
  await flushAll(players);
  const third = lastState(host);
  assert.deepEqual([third.status, third.matchNumber, third.clash, third.settings.howToWin], ['voting', 3, null, 'highest-score']);
});

socketTest('a ready player’s request during the Clash is refused: the rematch comes after it', async (world) => {
  const { host } = await playToTheClash(world, 'Archit', 'Rin');
  // As during the vote.
  assert.equal(codeOf(await host.client.ask('set_rematch_ready', { ready: true })), 'GAME_NOT_ACTIVE');
  assert.equal(codeOf(await host.client.ask('start_rematch')), 'GAME_NOT_ACTIVE');
  const state = await sync(host);
  assert.deepEqual([state.status, state.rematch], ['clash', null]);
});

// --- The same rounds, with different gaps -------------------------------------------

/**
 * For each attribute, the ratings of the two cards fought over it: the first player's and
 * the second's. Both runs give each round the same winner and label. Only the gaps differ.
 */
const fights = {
  first: [
    [90, 40], // Neg diff, 50
    [30, 55], // Low diff, 25
    [70, 58], // Mid diff, 12
    [45, 50], // High diff, 5
    [61, 60], // Extreme diff, 1
    [50, 50], // Dead even
    [20, 95], // Neg diff, 75
    [66, 50], // Mid diff, 16
    [47, 49], // Extreme diff, 2
    [77, 77], // Dead even
  ],
  second: [
    [80, 10], // 70
    [40, 74], // 34
    [69, 50], // 19
    [60, 69], // 9
    [33, 30], // 3
    [20, 20],
    [40, 75], // 35
    [90, 80], // 10
    [12, 13], // 1
    [5, 5],
  ],
};

const keys = realAttributes.map(({ key }) => key);

/**
 * Card 2n is fought over attribute n against card 2n + 1. The other ratings are filler,
 * different in each run. 0 keeps every shuffle in order, so the deck deals 0 to 19.
 */
function build(pairs: number[][], filler: number, weights: number[]): { catalogue: CharacterCatalogue; attributes: Attribute[] } {
  const builtAttributes = realAttributes.map((attribute, index) => ({ ...attribute, weight: weights[index] ?? NaN }));
  assertValidAttributes(builtAttributes);
  const characters = Array.from({ length: keys.length * 2 }, (_, card) => ({
    slug: `trigun-${card}`,
    name: `Trigun ${card}`,
    title: 'The Tester',
    anime: 'Trigun',
    imageUrl: 'https://example.com/a.png',
    ratings: Object.fromEntries(keys.map((key, column) => [key, column === Math.floor(card / 2) ? (pairs[column]?.[card % 2] ?? NaN) : filler])),
    ratingVersion: filler,
  }));
  return { catalogue: buildCatalogue(characters), attributes: builtAttributes };
}

const runs = [
  build(fights.first, 50, [10, 10, 10, 10, 10, 10, 10, 10, 10, 10]),
  build(fights.second, 31, [5, 15, 10, 10, 10, 10, 15, 5, 12, 8]),
];

async function playOnce(world: World): Promise<{ before: Message[][]; labels: (string | null)[] }> {
  const table = await openTable(world, ['Archit Red', 'Rin Red'], { maxPlayers: 2, turnSeconds: 10, howToWin: 'clash' });
  await start(table);
  while ((await look(table)).turn) {
    const { turn } = await lookAtTurn(table);
    const card = Number(turn.character?.characterId.replace('trigun-', ''));
    think(world);
    await takeTurn(table, keys[Math.floor(card / 2)]);
  }
  const labels: (string | null)[] = [];
  while ((await look(table)).status === 'clash') {
    world.clock.advance(clashTiming.lookMs);
    labels.push((await look(table)).clash?.label ?? null);
    world.clock.advance(clashTiming.resultMs);
  }
  checkNothingBlocked(table);
  checkSameStates(table);

  // IDs and tokens are random, so each one gets a fixed name instead.
  const secrets = table.players.flatMap(({ session }, seat) => [
    { text: session.playerId, name: `player ${seat}` },
    { text: session.token, name: `token ${seat}` },
  ]);
  const before = table.clients.map(({ messages }) => {
    let text = JSON.stringify(messages);
    for (const { text: secret, name } of secrets) text = text.replaceAll(secret, name);
    const all = JSON.parse(text) as Message[];
    const end = all.findIndex(({ payload }) => (payload as { results?: unknown } | undefined)?.results);
    assert.ok(end > 0);
    return all.slice(0, end);
  });
  return { before, labels };
}

let firstRun: Awaited<ReturnType<typeof playOnce>> | null = null;
for (const [index, realNumbers] of runs.entries()) {
  socketTest(`Clash leak check, run ${index + 1}: the same winners and labels with different gaps send the same messages`, async (world) => {
    const run = await playOnce(world);
    // Every label comes up, so the check covers them all.
    assert.deepEqual(new Set(run.labels), new Set(['neg', 'low', 'mid', 'high', 'extreme', 'even']));
    if (!firstRun) return void (firstRun = run);
    assert.deepEqual(run.labels, firstRun.labels);
    assert.deepEqual(run.before, firstRun.before, 'LEAK CHECK: the messages before the results differ');
  }, { limits, realNumbers, randomInt: () => 0 });
}
