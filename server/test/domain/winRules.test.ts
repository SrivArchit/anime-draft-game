import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leaveMatch } from '../../src/domain/connection.ts';
import type { Match, MatchResults, ModeKey, RandomInt, TeamResult, WinRuleKey } from '../../src/domain/match.ts';
import { completeStep } from '../../src/domain/bidWar.ts';
import { completeTurn, openFirstTurn, startMatch } from '../../src/domain/turns.ts';
import { shouldHoldVote } from '../../src/domain/vote.ts';
import { attributes, makeCharacter, startTime } from './helpers.ts';
import { seededRandom } from './simulateMatch.ts';
import { todaysResults, type MatchResults as OldResults } from './todaysResults.ts';

/** Checks that results without a Clash count no rounds, and takes those fields out, as the old results had none. */
function withoutClash({ rounds, ranking, teams, ...rest }: MatchResults): OldResults {
  assert.equal(rounds, null);
  return {
    ...rest,
    ranking: ranking.map(({ roundsWon, ...entry }) => (assert.equal(roundsWon, null), entry)),
    teams: teams?.map(({ roundsWon, ...team }) => (assert.equal(roundsWon, null), team)) ?? null,
  };
}

const shapes: { mode: ModeKey; seats: number }[] = [
  { mode: 'normal', seats: 2 },
  { mode: 'normal', seats: 3 },
  { mode: 'normal', seats: 4 },
  { mode: 'team-duel', seats: 4 },
  { mode: 'mega-draft', seats: 2 },
  { mode: 'mega-draft', seats: 4 },
  { mode: 'bid-war', seats: 2 },
  { mode: 'bid-war', seats: 4 },
];

/**
 * A match in this shape, where every turn times out and the server picks at random, and
 * now and then someone leaves. The seed decides everything except the way to win, so two
 * ways to win with the same seed see exactly the same picks.
 */
function playRandomMatch(seed: number, { mode, seats }: (typeof shapes)[number], howToWin: WinRuleKey): Match {
  const randomInt: RandomInt = seededRandom(seed);
  // Coarse ratings in half of the matches, so that equal scores and draws come up.
  const rate = () => (seed % 2 === 0 ? randomInt(101) : randomInt(3) * 50);
  const pool = Array.from({ length: 30 + randomInt(10) }, (_, index) => makeCharacter(`c${index}`, rate(), rate(), rate()));
  const hasTeams = mode === 'team-duel' || ((mode === 'mega-draft' || mode === 'bid-war') && seats === 4);
  const players = ['a', 'b', 'c', 'd'].slice(0, seats).map((playerId, seat) => ({ playerId, seat, team: hasTeams ? (seat < seats / 2 ? (1 as const) : (2 as const)) : null }));
  const match = startMatch({ mode, howToWin, players, attributes, pool, turnSeconds: 10 }, startTime, randomInt);
  let now = startTime;
  while (match.status === 'in_progress') {
    now += 20_000;
    if (match.lookEndsAt !== null) {
      openFirstTurn(match, now, randomInt);
    } else if (randomInt(12) === 0) {
      const active = match.players.filter(({ status }) => status === 'active');
      leaveMatch(match, active[randomInt(active.length)]!.playerId, now, randomInt);
    } else if (match.round) {
      completeStep(match, { source: 'auto', stepId: match.round.stepId }, now, randomInt);
    } else {
      assert.ok(match.turn);
      completeTurn(match, { source: 'auto', turnId: match.turn.turnId }, now, randomInt);
    }
  }
  return match;
}

test('Highest score gives exactly the results the game gave before there were ways to win, in every mode', () => {
  const seen = new Set<string>();
  for (const shape of shapes) {
    for (let seed = 1; seed <= 400; seed += 1) {
      const match = playRandomMatch(seed, shape, 'highest-score');
      assert.ok(match.results, `${shape.mode} ${seed}`);
      assert.deepEqual(withoutClash(match.results), todaysResults(match, match.results.endReason), `${shape.mode} with ${shape.seats}, seed ${seed}`);
      seen.add(match.results.endReason);
      if (match.results.winnerIds.length > 1 && !match.results.teams) seen.add('draw');
      if (match.results.teams?.every(({ rank }) => rank === 1)) seen.add('team draw');
    }
  }
  // Proof that the run covered the cases that matter. Leaving never abandons a match here:
  // the last player left wins it by walkover first.
  assert.deepEqual([...seen].sort(), ['completed', 'draw', 'team draw', 'walkover']);
});

test('Lowest score: the lowest score wins, equal scores share a rank, and best and weakest pick swap places', () => {
  let draws = 0;
  for (const shape of shapes) {
    for (let seed = 1; seed <= 300; seed += 1) {
      const highest = playRandomMatch(seed, shape, 'highest-score');
      const lowest = playRandomMatch(seed, shape, 'lowest-score');
      // The same seed, so the same picks: only the results differ.
      assert.deepEqual(lowest.selections, highest.selections);
      const { results } = lowest;
      assert.ok(results && highest.results);
      if (results.endReason !== 'completed') {
        assert.deepEqual(results, highest.results, 'a walkover or an abandoned match is the same either way');
        continue;
      }
      const where = `${shape.mode} with ${shape.seats}, seed ${seed}`;
      const before = new Map(highest.results.ranking.map((entry) => [entry.playerId, entry]));
      const scored = results.ranking.filter(({ score }) => score !== null);
      // A rank counts the sides that did better: players, or in a team match the teams.
      const sides = results.teams ?? scored;
      for (const entry of results.ranking) {
        const old = before.get(entry.playerId);
        assert.ok(old, where);
        assert.equal(entry.score, old.score, `the score itself doesn't change, ${where}`);
        if (entry.score === null) continue;
        const score = entry.score;
        assert.equal(entry.rank, 1 + sides.filter((other) => other.score! < score).length, `rank, ${where}`);
        assert.equal(entry.bestAttribute, old.weakestAttribute, `best pick, ${where}`);
        assert.equal(entry.weakestAttribute, old.bestAttribute, `weakest pick, ${where}`);
      }
      // Lowest first, in order.
      const scores = scored.map(({ score }) => score!);
      assert.deepEqual(scores, [...scores].sort((a, b) => a - b), where);
      const lowestScore = Math.min(...scores);
      const winners = results.ranking.filter(({ score }) => score === lowestScore).map(({ playerId }) => playerId);
      assert.deepEqual([...results.winnerIds].sort(), [...winners].sort(), `winners, ${where}`);
      if (winners.length > 1) draws += 1;
      for (const team of results.teams ?? []) {
        const oldTeam: TeamResult | undefined = highest.results.teams?.find((other) => other.team === team.team);
        assert.equal(team.bestAttribute, oldTeam?.weakestAttribute, where);
        assert.equal(team.weakestAttribute, oldTeam?.bestAttribute, where);
      }
    }
  }
  assert.ok(draws > 10, `only ${draws} draws`);
});

test('a lowest-score match still has the friends’ vote in Normal, and none in the other modes', () => {
  for (const { mode, seats } of shapes) {
    // The first seed whose match was played to the end by at least two players.
    let checked = false;
    for (let seed = 1; !checked; seed += 1) {
      const match = playRandomMatch(seed, { mode, seats }, 'lowest-score');
      if (match.results?.endReason !== 'completed' || match.players.filter(({ status }) => status === 'active').length < 2) continue;
      assert.equal(shouldHoldVote(match), mode === 'normal', `${mode} with ${seats}`);
      checked = true;
    }
  }
});

test('a match started without a way to win is won by the highest score', () => {
  const players = [{ playerId: 'a', seat: 0 }, { playerId: 'b', seat: 1 }];
  const match = startMatch({ players, attributes, pool: [makeCharacter('hero', 1, 2, 3)], turnSeconds: 10 }, startTime, () => 0);
  assert.equal(match.howToWin, 'highest-score');
});
