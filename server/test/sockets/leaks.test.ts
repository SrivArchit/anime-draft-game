// Leak check 2. The same match is played twice, with different ratings, weights
// and rating versions. If a client could tell the two apart before the results,
// something private leaked: a rounded rating, a label such as "strong", or a list
// in order of strength. Searching for private numbers finds none of those.
//
// The numbers here are in the real range, and the results are worked out by hand.

import type { RankingEntry } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertValidAttributes, limits, type Attribute } from '../../src/config/game.ts';
import { buildCatalogue, type CharacterCatalogue } from '../../src/persistence/characterCatalogue.ts';
import { expectResults } from './expectedResults.ts';
import { codeOf, done } from './players.ts';
import { socketTest, type Message, type World } from './socketTest.ts';
import { checkNoEarlyResults, checkNothingBlocked, checkSameStates, look, lookAtTurn, openTable, start, takeTurn, think } from './table.ts';

type Numbers = {
  weights: number[];
  ratingVersion: number;
  /** One row for each character. Every column adds up to 500, so every pool average is 50. */
  ratings: number[][];
};

const keys = ['strength', 'speed', 'durability', 'abilities', 'support', 'iq', 'battleIq', 'aura'];

const first: Numbers = {
  weights: [20, 10, 10, 15, 10, 15, 10, 10],
  ratingVersion: 1,
  ratings: [
    [60, 52, 51, 64, 42, 30, 40, 52],
    [45, 39, 72, 39, 53, 60, 58, 32],
    [37, 70, 47, 49, 39, 55, 60, 54],
    [59, 90, 58, 35, 56, 41, 35, 41],
    [46, 60, 40, 53, 36, 58, 38, 65],
    [66, 35, 44, 80, 58, 38, 60, 75],
    [41, 45, 62, 50, 45, 60, 47, 62],
    [52, 31, 20, 33, 66, 47, 67, 37],
    [38, 49, 42, 55, 55, 68, 42, 48],
    [56, 29, 64, 42, 50, 43, 53, 34],
  ],
};

const second: Numbers = {
  weights: [5, 15, 20, 10, 15, 10, 5, 20],
  ratingVersion: 8,
  ratings: [
    [90, 45, 55, 40, 46, 75, 63, 43],
    [70, 60, 34, 57, 41, 55, 41, 62],
    [55, 30, 51, 52, 58, 44, 20, 41],
    [34, 40, 46, 69, 37, 61, 95, 55],
    [49, 39, 80, 48, 56, 39, 60, 45],
    [28, 56, 63, 10, 35, 58, 39, 60],
    [44, 51, 42, 50, 49, 37, 54, 34],
    [39, 68, 30, 67, 28, 52, 33, 51],
    [56, 46, 60, 46, 65, 31, 50, 46],
    [35, 65, 39, 61, 85, 48, 45, 63],
  ],
};

// Both runs have these picks. Turn 6 is the server's pick, so it must choose
// abilities both times. That character's best free attribute is abilities in the
// first run, but durability in the second.
const archit = { strength: 0, speed: 2, durability: 4, abilities: 6, support: 8, iq: 0, battleIq: 2, aura: 4 };
const rin = { strength: 1, speed: 3, durability: 7, abilities: 5, support: 9, iq: 1, battleIq: 3, aura: 5 };
const autoTurn = 6;

const expectedInFirst = {
  archit: {
    rank: 2,
    // rating x weight: 1200 + 700 + 400 + 750 + 550 + 450 + 600 + 650
    score: 60 * 20 + 70 * 10 + 40 * 10 + 50 * 15 + 55 * 10 + 30 * 15 + 60 * 10 + 65 * 10,
    // (60 - 50) x 20 and (70 - 50) x 10 are both 200, so strength wins as the one listed first.
    bestAttribute: 'strength',
    weakestAttribute: 'iq', // (30 - 50) x 15 = -300
    roundsWon: null, // no Clash
  },
  rin: {
    rank: 1,
    score: 45 * 20 + 90 * 10 + 20 * 10 + 80 * 15 + 50 * 10 + 60 * 15 + 35 * 10 + 75 * 10,
    bestAttribute: 'abilities', // (80 - 50) x 15 = 450, and speed is (90 - 50) x 10 = 400
    weakestAttribute: 'durability', // (20 - 50) x 10 = -300
    roundsWon: null, // no Clash
  },
};

const expectedInSecond = {
  archit: {
    rank: 1,
    score: 90 * 5 + 30 * 15 + 80 * 20 + 50 * 10 + 65 * 15 + 75 * 10 + 20 * 5 + 45 * 20,
    bestAttribute: 'durability', // (80 - 50) x 20 = 600
    weakestAttribute: 'speed', // (30 - 50) x 15 = -300
    roundsWon: null, // no Clash
  },
  rin: {
    rank: 2,
    score: 70 * 5 + 40 * 15 + 30 * 20 + 10 * 10 + 85 * 15 + 55 * 10 + 95 * 5 + 60 * 20,
    bestAttribute: 'support', // (85 - 50) x 15 = 525
    // (30 - 50) x 20 and (10 - 50) x 10 are both -400, so durability is the one listed first.
    weakestAttribute: 'durability',
    roundsWon: null, // no Clash
  },
};

// --- Playing it -----------------------------------------------------------------

function build({ weights, ratingVersion, ratings }: Numbers): { catalogue: CharacterCatalogue; attributes: Attribute[] } {
  const attributes = keys.map((key, index) => ({
    key,
    name: key,
    description: `About ${key}`,
    weight: weights[index] ?? NaN,
  }));
  assertValidAttributes(attributes);
  keys.forEach((key, column) => {
    assert.equal(ratings.reduce((sum, row) => sum + (row[column] ?? NaN), 0), 500, `the average ${key} must be 50`);
  });

  const characters = ratings.map((row, index) => ({
    slug: `trigun-${index}`,
    name: `Trigun ${index}`,
    title: 'The Tester',
    anime: 'Trigun',
    imageUrl: 'https://example.com/a.png',
    ratings: Object.fromEntries(keys.map((key, column) => [key, row[column] ?? NaN])),
    ratingVersion,
  }));
  return { catalogue: buildCatalogue(characters), attributes };
}

/**
 * The same for both runs. 0 keeps every shuffle in order, so the deck deals 0 to 9, and
 * the next deck 0 to 9 again. The auto-pick gets 1, so it takes the second free attribute.
 */
const random = { isAutoPick: false };
function makeRandomInt() {
  return () => (random.isAutoPick ? 1 : 0);
}

/** What each client received before the results, and then the rest. */
type Recording = { before: Message[]; results: unknown; restOfLastState: unknown }[];

async function playOnce(world: World): Promise<{ recording: Recording; ranking: Omit<RankingEntry, 'playerId'>[]; pages: unknown }> {
  const table = await openTable(world, ['Archit Red', 'Rin Red'], { maxPlayers: 2, turnSeconds: 10 });
  const [host, guest] = table.players;
  assert.ok(host && guest);
  await start(table);

  while ((await look(table)).turn) {
    const { turn, player } = await lookAtTurn(table);
    assert.ok(turn.character);
    const character = Number(turn.character.characterId.replace('trigun-', ''));
    if (turn.turnId === autoTurn) {
      // The same refused requests in both runs, then the time runs out.
      const ask = (key: string, sender = player) =>
        sender.client.ask('select_attribute', { turnId: turn.turnId, attributeKey: key });
      assert.equal(codeOf(await ask('aura', host)), 'NOT_YOUR_TURN');
      assert.equal(codeOf(await ask('speed')), 'ATTRIBUTE_FILLED');
      assert.equal(codeOf(await ask('')), 'INVALID_PAYLOAD');
      random.isAutoPick = true;
      for (let wait = 1; wait <= 6; wait += 1) think(world);
      random.isAutoPick = false;

      const { selections } = await look(table);
      const pick = selections.at(-1);
      assert.deepEqual([pick?.source, pick?.attributeKey], ['auto', 'abilities']);
      table.picks.push({ playerId: turn.playerId, characterId: turn.character.characterId, attributeKey: 'abilities' });
      continue;
    }
    think(world);
    const plan = player === host ? archit : rin;
    // Not in the order of availableAttributes, so that a leak through that order is found below.
    const key = keys.find((free) => turn.availableAttributes.includes(free) && plan[free as keyof typeof plan] === character);
    assert.ok(key, `turn ${turn.turnId} does not fit the plan`);
    await takeTurn(table, key);
  }

  // Both vote for Archit, in both runs. Nobody knows the scores yet, so the vote must look
  // the same in both. Only whether it got it right may differ, and that comes with the results.
  assert.equal((await look(table)).status, 'voting');
  for (const { client } of [guest, host]) assert.deepEqual(await client.ask('cast_vote', { choiceId: host.session.playerId }), done);

  const { results, vote } = await look(table);
  assert.deepEqual(vote?.isOpen === false && vote.counts.map(({ votes }) => votes), [2, 0]);
  checkNothingBlocked(table);
  checkNoEarlyResults(table);
  checkSameStates(table);

  const pages = [];
  for (const path of ['/api/health', '/api/config', '/api/showcase', '/api/showcase?categories=trigun', '/api/ratings']) pages.push(await world.visit(path));
  const rankingOf = (playerId: string) => {
    const entry = results?.ranking.find((candidate) => candidate.playerId === playerId);
    assert.ok(entry);
    const { playerId: _, ...rest } = entry;
    return rest;
  };

  // IDs and tokens are random, so each one gets a fixed name instead.
  const secrets = table.players.flatMap(({ session }, seat) => [
    { text: session.playerId, name: `player ${seat}` },
    { text: session.token, name: `token ${seat}` },
  ]);
  const recording = table.clients.map(({ messages }) => {
    let text = JSON.stringify(messages);
    for (const { text: secret, name } of secrets) text = text.replaceAll(secret, name);
    const all = JSON.parse(text) as Message[];
    const end = all.findIndex(({ payload }) => (payload as { results?: unknown } | undefined)?.results);
    assert.ok(end > 0);
    const { results: ending, vote: verdict, ...restOfLastState } = all[end]?.payload as { results: unknown; vote: unknown };
    return { before: all.slice(0, end), results: { ending, verdict }, restOfLastState };
  });
  return {
    recording,
    ranking: table.players.map(({ session }) => rankingOf(session.playerId)),
    pages: pages.map(({ status, body }) => ({ status, body })),
  };
}

type Run = Awaited<ReturnType<typeof playOnce>>;
let firstRun: Run | null = null;

for (const [name, numbers, expected] of [
  ['first', first, expectedInFirst],
  ['second', second, expectedInSecond],
] as const) {
  const realNumbers = build(numbers);

  socketTest(`leak check 2, ${name} run: the results match the ones worked out by hand`, async (world) => {
    const run = await playOnce(world);
    assert.deepEqual(run.ranking, [expected.archit, expected.rin]);
    if (name === 'first') return void (firstRun = run);

    // Different scores and a different winner, so these really were two matches.
    assert.ok(firstRun, 'the first run must come first');
    assert.deepEqual([firstRun.ranking[0]?.score, run.ranking[0]?.score], [5_300, 5_725]);
    assert.deepEqual([firstRun.ranking[1]?.score, run.ranking[1]?.score], [5_700, 5_150]);

    for (const [seat, { before, results, restOfLastState }] of run.recording.entries()) {
      const other: Recording[number] | undefined = firstRun.recording[seat];
      assert.ok(other && before.length > 30);
      const isVoting = ({ payload }: Message) => (payload as { status?: string } | undefined)?.status === 'voting';
      assert.ok(before.filter(isVoting).length >= 2, 'the vote is among the messages that must not differ');
      // Both voted for Archit, who lost the first run and won the second.
      const verdictOf = (recording: Recording[number]) => (recording.results as { verdict: { verdict: string } }).verdict.verdict;
      assert.deepEqual([verdictOf(other), verdictOf({ before, results, restOfLastState })], ['wrong', 'right']);
      assert.deepEqual(before, other.before, 'LEAK CHECK: the messages before the results differ');
      assert.deepEqual(restOfLastState, other.restOfLastState, 'LEAK CHECK: more than the results differs at the end');
      assert.notDeepEqual(results, other.results);
    }
    assert.deepEqual(run.pages, firstRun.pages, 'LEAK CHECK: the HTTP replies differ');
  }, { limits, realNumbers, randomInt: makeRandomInt() });
}

test('the separate calculation agrees with the results worked out by hand', () => {
  for (const [numbers, expected] of [[first, expectedInFirst], [second, expectedInSecond]] as const) {
    const { attributes, catalogue } = build(numbers);
    const picks = Object.entries({ archit, rin }).flatMap(([playerId, plan]) =>
      Object.entries(plan).map(([attributeKey, index]) => ({ playerId, characterId: `trigun-${index}`, attributeKey })),
    );
    const finishedIds = ['archit', 'rin'];
    const { ranking } = expectResults({ attributes, pool: catalogue.characters, finishedIds, forfeitedIds: [], picks });
    for (const { playerId, ...rest } of ranking) assert.deepEqual(rest, expected[playerId as keyof typeof expected]);
  }
});
