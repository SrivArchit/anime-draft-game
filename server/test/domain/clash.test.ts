// The Clash: rounds, labels, the order they're fought in, and who wins.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  advanceClash,
  clashSides,
  findClashOpponents,
  isClashSkipped,
  labelFor,
  orderRounds,
  restartRound,
  shouldHoldClash,
  skipClash,
  startClash,
  type ClashSide,
} from '../../src/domain/clash.ts';
import type { ClashRound, Match, ModeKey } from '../../src/domain/match.ts';
import { modeOf } from '../../src/domain/modes/index.ts';
import { startMatch } from '../../src/domain/turns.ts';
import { shouldHoldVote } from '../../src/domain/vote.ts';
import { attributes, first, makeCharacter, startTime } from './helpers.ts';
import { seededRandom } from './simulateMatch.ts';

type Builds = Record<string, [number, number, number]>; // strength, speed, iq

/**
 * A match played to the end with these builds, won by a Clash. With teams, give only the
 * first player of each team a build: its teammate shares it.
 */
function finishedMatch(builds: Builds, { mode = 'normal', players: ids = Object.keys(builds), forfeited = [] as string[] } = {}): Match {
  const hasTeams = mode === 'team-duel';
  const players = ids.map((playerId, seat) => ({ playerId, seat, team: hasTeams ? (seat < 2 ? (1 as const) : (2 as const)) : null }));
  const pool = [makeCharacter('filler', 1, 1, 1)];
  const match = startMatch({ mode: mode as ModeKey, howToWin: 'clash', players, attributes, pool, turnSeconds: 10 }, startTime, first);
  let turnId = 0;
  match.selections = Object.entries(builds).flatMap(([playerId, ratings]) =>
    attributes.map(({ key }, index) => {
      turnId += 1;
      const characterId = `${playerId}-${key}`;
      const character = { characterId, name: characterId, title: '', anime: 'Test Anime', imageUrl: '' };
      return { turnId, playerId, attributeKey: key, character, source: 'manual' as const, rating: ratings[index]!, ratingVersion: 1, pickedAt: startTime };
    }),
  );
  for (const player of match.players) if (forfeited.includes(player.playerId)) player.status = 'forfeited';
  match.status = 'finished';
  match.turn = null;
  match.results = modeOf(match.mode).buildResults(match, 'completed');
  return match;
}

const roundsOf = (match: Match) => match.results?.rounds?.map(({ attributeKey, wonBy, label }) => `${attributeKey}: ${wonBy.join('+') || 'nobody'} ${label}`);

test('a label says how close a round was, from the gap between the best rating and the next', () => {
  const expected: [number, string][] = [
    [0, 'even'],
    [1, 'extreme'],
    [3, 'extreme'],
    [4, 'high'],
    [9, 'high'],
    [10, 'mid'],
    [19, 'mid'],
    [20, 'low'],
    [34, 'low'],
    [35, 'neg'],
    [100, 'neg'],
  ];
  assert.deepEqual(
    expected.map(([gap]) => [gap, labelFor(gap)]),
    expected,
  );
});

test('each round goes to the higher rating, and a shared best rating gives nobody the point', () => {
  const match = finishedMatch({ a: [80, 50, 30], b: [40, 50, 60] });
  assert.deepEqual(roundsOf(match), ['strength: a neg', 'speed: nobody even', 'iq: b low']);
});

test('with 3 or 4 players the best of them all gets the point, and the gap is to the next best', () => {
  const match = finishedMatch({ a: [90, 50, 20], b: [86, 70, 20], c: [10, 70, 21], d: [0, 0, 0] });
  assert.deepEqual(roundsOf(match), ['strength: a high', 'speed: nobody even', 'iq: c extreme']);
});

test('most rounds won wins, even with the lower score', () => {
  const match = finishedMatch({ a: [51, 51, 0], b: [50, 50, 100] });
  const { results } = match;
  assert.deepEqual(results?.winnerIds, ['a']);
  assert.deepEqual(
    results?.ranking.map(({ playerId, rank, roundsWon }) => [playerId, rank, roundsWon]),
    [
      ['a', 1, 2],
      ['b', 2, 1],
    ],
  );
  const [a, b] = results?.ranking ?? [];
  assert.ok(a && b && a.score! < b.score!, 'the winner has the lower score');
});

test('equal rounds go to the higher score, and an equal score too is a draw', () => {
  const closer = finishedMatch({ a: [40, 60, 50], b: [60, 40, 50] });
  assert.deepEqual(closer.results?.ranking.map(({ playerId, roundsWon }) => [playerId, roundsWon]), [
    ['b', 1],
    ['a', 1],
  ]);
  assert.deepEqual(closer.results?.winnerIds, ['b'], 'strength weighs more than speed');

  const same = finishedMatch({ a: [40, 60, 50], b: [40, 60, 50] });
  assert.deepEqual(same.results?.winnerIds, ['a', 'b']);
  assert.ok(same.results?.ranking.every(({ rank, roundsWon }) => rank === 1 && roundsWon === 0));
});

test('in a Team duel a team is one side: both players get the round, and a forfeited player’s picks still count', () => {
  const match = finishedMatch({ a: [80, 20, 50], c: [30, 70, 50] }, { mode: 'team-duel', players: ['a', 'b', 'c', 'd'], forfeited: ['a'] });
  assert.deepEqual(clashSides(match), [
    { playerIds: ['a', 'b'], builderId: 'a' },
    { playerIds: ['c', 'd'], builderId: 'c' },
  ]);
  assert.deepEqual(roundsOf(match), ['strength: a+b neg', 'speed: c+d neg', 'iq: nobody even']);
  assert.deepEqual(
    match.results?.teams?.map(({ team, roundsWon }) => [team, roundsWon]),
    [
      [1, 1],
      [2, 1],
    ],
  );
  // The forfeited player is still shown with their team, but has no rank or rounds of their own.
  assert.deepEqual(match.results?.ranking.at(-1), { playerId: 'a', rank: null, score: null, bestAttribute: null, weakestAttribute: null, roundsWon: null });
});

test('in Normal a forfeited player doesn’t take part', () => {
  const match = finishedMatch({ a: [50, 50, 50], b: [40, 40, 40], c: [99, 99, 99] }, { forfeited: ['c'] });
  assert.deepEqual(clashSides(match).map(({ builderId }) => builderId), ['a', 'b']);
  assert.deepEqual(roundsOf(match), ['strength: a mid', 'speed: a mid', 'iq: a mid']);
});

test('a flag after a Clash says what the pick was up against, and how close it was', () => {
  const match = finishedMatch({ a: [80, 50, 30], b: [40, 50, 60], c: [10, 10, 10] });
  assert.deepEqual(findClashOpponents(match, 'b', 'iq'), { againstIds: ['a-iq', 'c-iq'], label: 'low' });
  assert.deepEqual(findClashOpponents(match, 'a', 'speed'), { againstIds: ['b-speed', 'c-speed'], label: 'even' });
  // A team's pick, whoever in it placed it.
  const duel = finishedMatch({ a: [80, 20, 50], c: [30, 70, 50] }, { mode: 'team-duel', players: ['a', 'b', 'c', 'd'] });
  assert.deepEqual(findClashOpponents(duel, 'a', 'strength'), { againstIds: ['c-strength'], label: 'neg' });
  // A match without a Clash has nothing to say.
  const plain = finishedMatch({ a: [80, 50, 30], b: [40, 50, 60] });
  plain.results!.rounds = null;
  assert.equal(findClashOpponents(plain, 'a', 'strength'), null);
});

// --- The order of the rounds --------------------------------------------------

/** After which round the match is decided: one side leads and nobody can catch up or draw level. One past the end if never. */
function decidedAt(outcomes: number[], sideCount: number): number {
  const points = new Array<number>(sideCount).fill(0);
  for (let index = 0; index < outcomes.length; index += 1) {
    const outcome = outcomes[index]!;
    if (outcome < sideCount) points[outcome]! += 1;
    const left = outcomes.length - index - 1;
    const top = Math.max(...points);
    const leaders = points.filter((value) => value === top).length;
    if (leaders === 1 && points.every((value) => value === top || value + left < top)) return index + 1;
  }
  return outcomes.length + 1;
}

/** Every order of these outcomes, repeats included. Small cases only. */
function permutations(items: number[]): number[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]));
}

const sidesOf = (count: number): ClashSide[] => Array.from({ length: count }, (_, index) => ({ playerIds: [`p${index}`], builderId: `p${index}` }));
const outcomeOf = (round: ClashRound, sides: ClashSide[]) => {
  const side = sides.findIndex(({ playerIds }) => round.wonBy.includes(playerIds[0]!));
  return side === -1 ? sides.length : side;
};

test('the rounds are fought in an order that keeps the result open as long as any order can', () => {
  const random = seededRandom(7);
  for (let check = 0; check < 300; check += 1) {
    const sideCount = 2 + random(3); // 2 to 4 sides
    const sides = sidesOf(sideCount);
    const rounds: ClashRound[] = Array.from({ length: 3 + random(5) }, (_, index) => {
      const outcome = random(sideCount + 1); // sideCount means nobody
      return { attributeKey: `k${index}`, wonBy: outcome < sideCount ? [`p${outcome}`] : [], label: outcome < sideCount ? 'mid' : 'even' };
    });
    const ordered = orderRounds(rounds, sides, seededRandom(check));
    // The same rounds, each once.
    assert.deepEqual([...ordered].sort((a, b) => a.attributeKey.localeCompare(b.attributeKey)), rounds);
    const best = Math.max(...permutations(rounds.map((round) => outcomeOf(round, sides))).map((order) => decidedAt(order, sideCount)));
    assert.equal(decidedAt(ordered.map((round) => outcomeOf(round, sides)), sideCount), best, `check ${check}`);
  }
});

test('among the orders that stay open longest, one is chosen at random', () => {
  // a wins two rounds and b one. "a, a, b" is decided after two rounds; "a, b, a" and "b, a, a" only at the end.
  const sides = sidesOf(2);
  const rounds: ClashRound[] = [
    { attributeKey: 'x', wonBy: ['p0'], label: 'mid' },
    { attributeKey: 'y', wonBy: ['p0'], label: 'low' },
    { attributeKey: 'z', wonBy: ['p1'], label: 'neg' },
  ];
  const seen = new Set<string>();
  for (let seed = 1; seed <= 60; seed += 1) {
    const order = orderRounds(rounds, sides, seededRandom(seed)).map(({ attributeKey }) => attributeKey);
    assert.notEqual(order.indexOf('z'), 2, 'b’s round is never kept for last');
    seen.add(order.join(''));
  }
  // Both orders of the open patterns, and both of a’s rounds in either place.
  assert.deepEqual([...seen].sort(), ['xzy', 'yzx', 'zxy', 'zyx']);
});

// --- Running the Clash -----------------------------------------------------------

test('each round shows its characters for 2 seconds, then the result for 2, and the Clash ends after the last', () => {
  const match = finishedMatch({ a: [80, 50, 30], b: [40, 50, 60] });
  const clash = startClash(match, startTime, first);
  assert.deepEqual(clash, { round: 0, phase: 'look', phaseEndsAt: startTime + 2_000, skippedIds: [], endedAt: null });
  const steps: string[] = [];
  let now = startTime;
  let isOver = false;
  while (!isOver) {
    now = clash.phaseEndsAt;
    isOver = advanceClash(clash, 3, now);
    steps.push(isOver ? 'over' : `${clash.round} ${clash.phase} until +${clash.phaseEndsAt - startTime}`);
  }
  assert.deepEqual(steps, ['0 result until +4000', '1 look until +6000', '1 result until +8000', '2 look until +10000', '2 result until +12000', 'over']);
});

test('Skip ends the Clash once every connected player still in the match has pressed it', () => {
  const match = finishedMatch({ a: [80, 50, 30], b: [40, 50, 60], c: [1, 1, 1] }, { forfeited: ['c'] });
  const clash = startClash(match, startTime, first);
  assert.equal(skipClash(clash, 'a'), true);
  assert.equal(skipClash(clash, 'a'), false, 'pressing it again changes nothing');
  assert.equal(isClashSkipped(clash, match), false, 'b hasn’t, and c forfeited so doesn’t count');
  match.players[1]!.connection = 'reconnecting';
  assert.equal(isClashSkipped(clash, match), true, 'someone away doesn’t hold it up');
  match.players[1]!.connection = 'connected';
  skipClash(clash, 'b');
  assert.equal(isClashSkipped(clash, match), true);
});

test('after a restart, the round on show starts again from its look', () => {
  const match = finishedMatch({ a: [80, 50, 30], b: [40, 50, 60] });
  const clash = startClash(match, startTime, first);
  advanceClash(clash, 3, clash.phaseEndsAt);
  advanceClash(clash, 3, clash.phaseEndsAt);
  advanceClash(clash, 3, clash.phaseEndsAt); // round 1's result
  restartRound(clash, startTime + 60_000);
  assert.deepEqual(clash, { round: 1, phase: 'look', phaseEndsAt: startTime + 62_000, skippedIds: [], endedAt: null });
});

test('random matches with a Clash, in every mode: the rounds, the points and the winner fit together', () => {
  const shapes: { mode: ModeKey; seats: number }[] = [
    { mode: 'normal', seats: 2 },
    { mode: 'normal', seats: 3 },
    { mode: 'normal', seats: 4 },
    { mode: 'team-duel', seats: 4 },
  ];
  let byRounds = 0;
  let byScore = 0;
  for (const { mode, seats } of shapes) {
    for (let seed = 1; seed <= 150; seed += 1) {
      const random = seededRandom(seed);
      const rate = () => (seed % 2 === 0 ? random(101) : random(3) * 50);
      const ids = ['a', 'b', 'c', 'd'].slice(0, seats);
      const builders = mode === 'team-duel' ? ['a', 'c'] : ids;
      const builds = Object.fromEntries(builders.map((id) => [id, [rate(), rate(), rate()]])) as Builds;
      const match = finishedMatch(builds, { mode, players: ids });
      const where = `${mode} with ${seats}, seed ${seed}`;
      const { results } = match;
      assert.ok(results?.rounds, where);
      assert.equal(results.rounds.length, attributes.length, where);
      assert.equal(shouldHoldClash(match), true, where);
      assert.equal(shouldHoldVote(match), false, `no vote with a Clash, ${where}`);

      const sides = results.teams ?? results.ranking;
      const won = sides.map(({ roundsWon }) => roundsWon ?? NaN);
      const shared = results.rounds.filter(({ wonBy }) => wonBy.length === 0).length;
      assert.equal(won.reduce((sum, value) => sum + value, 0) + shared, results.rounds.length, `every round has one winner or none, ${where}`);
      const most = Math.max(...won);
      const leaders = sides.filter(({ roundsWon }) => roundsWon === most);
      const topScore = Math.max(...leaders.map(({ score }) => score ?? NaN));
      const winners = leaders.filter(({ score }) => score === topScore);
      assert.ok(winners.every(({ rank }) => rank === 1) && sides.filter(({ rank }) => rank === 1).length === winners.length, where);
      if (leaders.length === 1) byRounds += 1;
      else byScore += 1;
    }
  }
  assert.ok(byRounds > 50 && byScore > 50, `${byRounds} decided by rounds, ${byScore} by the score`);
});

test('a walkover has no Clash', () => {
  const players = [
    { playerId: 'a', seat: 0, team: null },
    { playerId: 'b', seat: 1, team: null },
  ];
  const match = startMatch({ howToWin: 'clash', players, attributes, pool: [makeCharacter('hero', 1, 2, 3)], turnSeconds: 10 }, startTime, first);
  match.players[1]!.status = 'forfeited';
  match.status = 'finished';
  match.turn = null;
  match.results = modeOf(match.mode).buildResults(match, 'walkover');
  assert.equal(match.results.rounds, null);
  assert.equal(shouldHoldClash(match), false);
});
