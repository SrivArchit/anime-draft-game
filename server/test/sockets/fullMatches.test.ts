// Whole matches, with real connections, the real limits and players who take a
// few seconds for everything. The harness checks every message for leaks.

import assert from 'node:assert/strict';
import { attributes as realAttributes, limits, lobbyOptions, timing } from '../../src/config/game.ts';
import { buildCatalogue, type CharacterCatalogue } from '../../src/persistence/characterCatalogue.ts';
import { buildRoomState } from '../../src/rooms/publicView.ts';
import { expectResults, withoutLuck, withoutScore } from './expectedResults.ts';
import { codeOf, comeBack, countMessages, done, drop, firstOf, playerIn, since, sync } from './players.ts';
import { attributes, catalogue, socketTest, type World } from './socketTest.ts';
import {
  checkApart,
  checkNoEarlyResults,
  checkNothingBlocked,
  checkSameStates,
  look,
  lookAtTurn,
  openTable,
  reseat,
  start,
  takeTurn,
  think,
  vote,
  type Table,
} from './table.ts';

const pool = catalogue.characters;

/** Every HTTP address the game has, and two that it doesn't have. */
async function visitAll({ visit }: World, current: CharacterCatalogue = catalogue): Promise<void> {
  const pages = [];
  for (const path of ['/api/health', '/api/config', '/api/showcase', '/api/ratings', '/match']) pages.push(await visit(path));
  assert.deepEqual(pages.map(({ status }) => status), [200, 200, 200, 404, 404]);

  // /api/config always uses the real weights, such as 10, which are too normal to
  // search for. So the first three must be exactly what players may see.
  const [health, config, showcase] = pages.map(({ body }) => body);
  assert.deepEqual(JSON.parse(health ?? ''), { status: 'ok', database: 'connected', characters: current.characters.length });
  assert.deepEqual(JSON.parse(config ?? ''), {
    attributes: realAttributes.map(({ key, name, description, kanji, short }) => ({
      key,
      name,
      description,
      kanji,
      short,
      clashNote: key === 'trashBin' ? 'The more useless character wins this round.' : null,
    })),
    animeCategories: current.categories,
    modes: [
      {
        key: 'normal',
        name: 'Normal',
        description: '2 to 4 players. Each builds their own character.',
        seats: [2, 3, 4],
        fillsEverySeat: false,
        minPlayers: 2,
        maxPlayers: 4,
        hasVote: true,
        minPool: 10,
        lookSeconds: null,
      },
      {
        key: 'team-duel',
        name: 'Team duel',
        description: '2 against 2. Each team builds one character, and teammates take turns.',
        seats: [4],
        fillsEverySeat: true,
        minPlayers: 4,
        maxPlayers: 4,
        hasVote: false,
        minPool: 10,
        lookSeconds: null,
      },
      {
        key: 'mega-draft',
        name: 'Mega draft',
        description: '30 cards lie open. 1 against 1 or 2 against 2.',
        seats: [2, 4],
        fillsEverySeat: true,
        minPlayers: 2,
        maxPlayers: 4,
        hasVote: false,
        minPool: 30,
        lookSeconds: 15,
      },
      {
        key: 'bid-war',
        name: 'Bid war',
        description: 'Bid in secret for the first pick.',
        seats: [2, 4],
        fillsEverySeat: true,
        minPlayers: 2,
        maxPlayers: 4,
        hasVote: false,
        minPool: 30,
        lookSeconds: null,
      },
    ],
    winRules: [
      { key: 'highest-score', name: 'Highest score', description: 'The highest score wins.', notice: null },
      {
        key: 'clash',
        name: 'Clash',
        description: 'After the last pick, the attributes fight one by one. Most rounds won wins.',
        notice: 'Clash after the last pick',
      },
      { key: 'lowest-score', name: 'Lowest score', description: 'The worst build wins: the lowest score wins.', notice: 'Lowest score wins' },
    ],
    // Only the names: the gaps that decide them stay on the server.
    clashLabels: [
      { key: 'neg', name: 'Neg diff', phrase: 'Not even close' },
      { key: 'low', name: 'Low diff', phrase: 'Easy win' },
      { key: 'mid', name: 'Mid diff', phrase: 'Solid win' },
      { key: 'high', name: 'High diff', phrase: 'Tough fight' },
      { key: 'extreme', name: 'Extreme diff', phrase: 'Close call' },
      { key: 'even', name: 'Dead even', phrase: 'No point' },
    ],
    reactions: { emoji: ['😂', '😱', '🔥', '💀', '👏', '😭'], gapSeconds: 2 },
    lobbyOptions,
    reconnectSeconds: timing.graceMs / 1_000,
    rematchSeatSeconds: timing.resultsSeatMs / 1_000,
    voteSeconds: timing.voteMs / 1_000,
  });
  const { characters, ...others } = JSON.parse(showcase ?? '') as { characters: { characterId: string }[] };
  assert.deepEqual(others, {});
  assert.equal(new Set(characters.map(({ characterId }) => characterId)).size, 12);
  for (const character of characters) {
    const source = current.characters.find(({ slug }) => slug === character.characterId);
    assert.ok(source);
    // No title either: players see it only in a match.
    const { slug, name, anime, imageUrl } = source;
    assert.deepEqual(character, { characterId: slug, name, anime, imageUrl });
  }
}

/** The results that everyone must see, worked out without the server. */
function expectFor(table: Table, forfeitedIds: string[] = [], characters = pool) {
  const ids = table.players.map(({ session }) => session.playerId);
  const finishedIds = ids.filter((id) => !forfeitedIds.includes(id));
  return expectResults({ attributes, pool: characters, finishedIds, forfeitedIds, picks: table.picks });
}

/** The server's list of picks must be the one that the test kept. */
async function checkPicks(table: Table): Promise<void> {
  const { selections } = await look(table);
  const seen = selections.map(({ playerId, character, attributeKey }) => ({
    playerId,
    characterId: character.characterId,
    attributeKey,
  }));
  assert.deepEqual(seen, table.picks);
}

function checkMessages(table: Table): void {
  checkNothingBlocked(table);
  checkNoEarlyResults(table);
  assert.ok(checkSameStates(table).compared > 10);
}

// --- Match A ------------------------------------------------------------------

// A deck never deals one character twice in a row, so this match uses twins: 10 pairs
// of characters with the same ratings. A random number of 0 keeps every shuffle in
// order, so each twin comes straight after the other, and both players get equal
// profiles. The ratings are as easy to recognise as the usual ones, so the leak check
// still searches for them.
const twins = buildCatalogue(
  Array.from({ length: 2 * attributes.length }, (_, index) => ({
    slug: `trigun-${index}`,
    name: `Trigun ${index}`,
    title: 'The Tester',
    anime: 'Trigun',
    imageUrl: 'https://example.com/a.png',
    ratings: Object.fromEntries(
      attributes.map(({ key }, column) => [key, 615_243_001 + Math.floor(index / 2) * 1_013 + column * 17]),
    ),
    ratingVersion: 700_000_001,
  })),
);

socketTest('match A: two players with equal profiles draw', async (world) => {
  const table = await openTable(world, ['Archit Red', 'Rin Red'], { maxPlayers: 2 });
  await start(table);
  await visitAll(world, twins);

  for (let round = 0; round < attributes.length; round += 1) {
    think(world);
    const { turn } = await lookAtTurn(table);
    assert.equal(turn.character?.characterId, `trigun-${2 * round}`);
    const key = turn.availableAttributes[round % turn.availableAttributes.length];
    await takeTurn(table, key);
    think(world);
    assert.equal((await lookAtTurn(table)).turn.character?.characterId, `trigun-${2 * round + 1}`, 'its twin');
    await takeTurn(table, key);
  }

  think(world);
  await vote(table);
  const { results, selections } = await look(table);
  assert.deepEqual(withoutLuck(results), expectFor(table, [], twins.characters));
  assert.deepEqual(results?.winnerIds, table.players.map(({ session }) => session.playerId));
  assert.deepEqual(results?.ranking.map(({ rank }) => rank), [1, 1]);
  assert.equal(new Set(selections.map(({ character }) => character.characterId)).size, 2 * attributes.length);
  await checkPicks(table);
  checkMessages(table);
}, { limits, randomInt: () => 0, catalogue: twins });

// --- Matches B and C, at the same time ----------------------------------------

// A bug that puts private data into the text of an error. Null when all is well.
let viewError: string | null = null;
const buildState: typeof buildRoomState = (...details) => {
  if (viewError !== null) throw new Error(viewError);
  return buildRoomState(...details);
};

socketTest('matches B and C: an auto-pick, a return, a closed tab, a forfeit and a Leave, in two rooms at once', async (world) => {
  const b = await openTable(world, ['Archit Red', 'Rin Red', 'Sora Red'], { maxPlayers: 3, turnSeconds: 10 });
  const c = await openTable(world, ['Kai Blue', 'Lena Blue', 'Omar Blue', 'Yuki Blue'], { turnSeconds: 20 });
  const [archit, rin, sora] = b.players;
  const [kai, lena, omar, yuki] = c.players;
  assert.ok(archit && rin && sora && kai && lena && omar && yuki);
  await start(b);
  await start(c);
  await visitAll(world);

  // Both play four turns. Then it is Rin's turn in room B.
  for (let turn = 1; turn <= 4; turn += 1) {
    think(world);
    await takeTurn(b);
    await takeTurn(c);
  }
  const waiting = await lookAtTurn(b);
  assert.equal(waiting.player, rin);

  // Requests that must fail. Their replies are checked for leaks like everything else.
  const { turnId } = waiting.turn;
  const firstPick = b.picks.find(({ playerId }) => playerId === rin.session.playerId);
  const pickAgain = { turnId, attributeKey: firstPick?.attributeKey };
  assert.equal(codeOf(await sora.client.ask('select_attribute', { turnId, attributeKey: 'aura' })), 'NOT_YOUR_TURN');
  assert.equal(codeOf(await rin.client.ask('select_attribute', pickAgain)), 'ATTRIBUTE_FILLED');
  assert.equal(codeOf(await rin.client.ask('select_attribute', { turnId: 'five', ratings: true })), 'INVALID_PAYLOAD');

  // Sora's real token with Rin's ID.
  const stranger = await world.connect({ ...rin.session, token: sora.session.token });
  await stranger.flush();
  assert.deepEqual(stranger.messages[0], { event: 'session_ended', payload: { reason: 'INVALID_SESSION' } });

  // Two errors whose text holds the ratings on the table and the weights. The
  // first is in this match, and the second goes through the last safety net.
  const match = world.server.rooms.findRoom(b.roomCode)?.match;
  const secret = JSON.stringify({ character: match?.turn?.character, attributes: match?.attributes, total: match?.poolTotals });
  assert.ok(secret.includes('"ratings":{"strength":') && secret.includes('"weight":40009'));
  viewError = secret;
  assert.equal(codeOf(await archit.client.ask('request_sync')), 'SERVER_ERROR');
  viewError = null;
  world.breakNextRandomNumber(secret);
  assert.equal(codeOf(await stranger.ask('create_room', { username: 'Stranger' })), 'SERVER_ERROR');
  assert.equal(world.errors.length, 2);
  for (const error of world.errors) assert.ok(error.includes(secret), 'the errors must really have held ratings');
  world.errors.length = 0;

  // Rin does nothing, so the server picks after 11.5 seconds. Room C plays on.
  for (let wait = 1; wait <= 6; wait += 1) {
    assert.equal((await lookAtTurn(b)).turn.turnId, turnId);
    think(world);
    await takeTurn(c);
    if (wait === 2) assert.equal((await sync(archit)).turn?.remainingMs, 6_000);
  }
  const afterAuto = await lookAtTurn(b);
  assert.equal(afterAuto.turn.turnId, turnId + 1);
  for (const { client } of b.players) {
    const notice = client.notices().at(-1);
    assert.ok(notice?.type === 'auto_picked' && notice.playerId === rin.session.playerId);
    if (client !== rin.client) continue;
    assert.ok(waiting.turn.character);
    const { characterId } = waiting.turn.character;
    b.picks.push({ playerId: notice.playerId, characterId, attributeKey: notice.attributeKey });
  }

  // Sora loses the connection on Sora's own turn, and at the same time Yuki does in room C.
  assert.equal(afterAuto.player, sora);
  assert.equal((await lookAtTurn(c)).player, omar);
  // The server picked at 11.5 seconds, and 12 have passed.
  const left = afterAuto.turn.remainingMs - 500;
  await drop(world, sora);
  await drop(world, yuki);
  think(world);
  await takeTurn(c);
  think(world);
  assert.equal((await lookAtTurn(c)).turn.paused, true, "it is Yuki's turn, so it waits");
  const back = await comeBack(world, sora.session);
  reseat(b, back);
  assert.deepEqual(back.state.turn, { ...afterAuto.turn, remainingMs: left });

  // Yuki never returns, and forfeits after 10 seconds.
  for (let wait = 1; wait <= 3; wait += 1) {
    assert.equal(playerIn(world, yuki.session)?.status, 'active');
    think(world);
    await takeTurn(b);
  }
  assert.equal(3 * 2_000 + 2 * 2_000, timing.graceMs);
  assert.equal(playerIn(world, yuki.session)?.status, 'forfeited');
  await takeTurn(c);

  // Lena clicks Leave on Lena's own turn.
  think(world);
  assert.equal((await lookAtTurn(c)).player, lena);
  assert.deepEqual(await lena.client.ask('leave_room'), done);
  const lenaMessages = countMessages(lena.client);

  // The rest. Archit is the first in room B with a full profile, and closes the tab.
  let hasArchitLeft = false;
  while ((await look(b)).turn || (await look(c)).turn) {
    think(world);
    if ((await look(b)).turn) await takeTurn(b);
    if ((await look(c)).turn) await takeTurn(c);
    const isFull = b.picks.filter(({ playerId }) => playerId === archit.session.playerId).length === attributes.length;
    if (isFull && !hasArchitLeft) {
      await look(b);
      assert.equal(b.picks.length, 3 * attributes.length - 2, 'two turns must be left');
      await drop(world, archit);
      hasArchitLeft = true;
    }
  }
  // Archit closed the tab, so only the other two vote in room B.
  think(world);
  await vote(b);
  await vote(c);
  await visitAll(world);

  // Room B: all three are ranked, also the one who closed the tab.
  const endOfB = await look(b);
  assert.deepEqual(withoutLuck(endOfB.results), expectFor(b));
  const entry = endOfB.results?.ranking.find(({ playerId }) => playerId === archit.session.playerId);
  assert.ok(entry?.score && entry.rank);
  assert.deepEqual(endOfB.players.map(({ status, connection }) => [status, connection]), [
    ['active', 'offline'],
    ['active', 'connected'],
    ['active', 'connected'],
  ]);
  assert.equal(endOfB.selections.filter(({ source }) => source === 'auto').length, 1);
  assert.ok(archit.client.states().every(({ results }) => results === null), 'Archit left before the end');
  const opened = await comeBack(world, archit.session); // their session still opens the results
  reseat(b, opened);
  assert.deepEqual(opened.state.results, endOfB.results);

  // Room C: two ranked and explained, two without a score.
  const endOfC = await look(c);
  assert.deepEqual(withoutLuck(endOfC.results), expectFor(c, [lena.session.playerId, yuki.session.playerId]));
  assert.deepEqual(endOfC.results?.ranking.map(({ rank }) => rank), [1, 2, null, null]);
  await lena.client.flush();
  assert.deepEqual(since(lena.client, lenaMessages).filter(({ event }) => event !== null), []);

  for (const table of [b, c]) {
    await checkPicks(table);
    checkMessages(table);
  }
  assert.equal(checkSameStates(b).sentAgain, 1);
  checkApart(b.clients, c);
  checkApart(c.clients, b);
  for (const table of [b, c]) checkApart([stranger], table);
  checkSavedNumbers(world, b, endOfB.results);
}, { limits, buildState });

/** Nothing on the way may reject, round or cap the unusual numbers, or the leak check would search for the wrong ones. */
function checkSavedNumbers(world: World, table: Table, results: object | null): void {
  const saved = world.findSaved(table.roomCode);
  assert.ok(saved);
  const weights = saved.attributes.map(({ key, weight }) => [key, weight]);
  assert.deepEqual(weights, attributes.map(({ key, weight }) => [key, weight]));
  for (const { key } of attributes) {
    assert.equal(saved.poolTotals[key], pool.reduce((sum, { ratings }) => sum + (ratings[key] ?? NaN), 0));
  }
  for (const { rating, ratingVersion, character, attributeKey } of saved.selections) {
    const original = pool.find(({ slug }) => slug === character.characterId);
    assert.deepEqual([rating, ratingVersion], [original?.ratings[attributeKey], original?.ratingVersion]);
    assert.ok(rating > 100);
  }
  const asSaved = { endReason: saved.endReason, winnerIds: saved.winnerIds, ranking: saved.results, teams: saved.teamResults, rounds: saved.clashRounds, luckOrSkill: saved.luckOrSkill };
  assert.deepEqual(asSaved, results);
  // Above this, a normal number can't hold every whole number exactly.
  for (const { score } of saved.results) assert.ok(Number.isSafeInteger(score));
}

// --- Match D ------------------------------------------------------------------

socketTest('match D: the host clicks nine anime in a second, and a Leave halfway gives a walkover with no scores', async (world) => {
  const table = await openTable(world, ['Archit Red', 'Rin Red'], { maxPlayers: 2 });
  const [archit, rin] = table.players;
  assert.ok(archit && rin);

  // The busiest normal moment: nine clicks and then Start, all within one second.
  const all = catalogue.categories.map(({ key }) => key);
  for (let click = 1; click <= 9; click += 1) {
    const animeCategories = click % 2 === 1 ? all.slice(0, 2) : all;
    assert.deepEqual(await archit.client.ask('update_lobby_settings', { animeCategories }), done);
    world.clock.advance(100);
  }
  await start(table);
  await visitAll(world);

  for (let turn = 1; turn <= 8; turn += 1) {
    think(world);
    await takeTurn(table);
  }
  think(world);
  assert.equal((await lookAtTurn(table)).player, archit);
  assert.deepEqual(await rin.client.ask('leave_room'), done);

  const state = await look(table);
  const [winner, loser] = [archit.session.playerId, rin.session.playerId];
  assert.deepEqual(state.results, {
    endReason: 'walkover',
    winnerIds: [winner],
    ranking: [withoutScore(winner, 1), withoutScore(loser, null)],
    teams: null,
    rounds: null,
    luckOrSkill: null,
  });
  await checkPicks(table);
  checkMessages(table);
  assert.ok(rin.client.states().every(({ results }) => results === null));
  assert.equal(firstOf(world.findSaved(table.roomCode)?.results ?? []).score, null);
}, { limits });
