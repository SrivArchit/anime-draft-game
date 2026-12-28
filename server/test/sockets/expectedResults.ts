// Works out the results of a match a second time, so the tests don't have to trust
// the server's own sums. Import nothing from the server here, or both could be
// wrong in the same way.

import type { LuckOrSkill, MatchResults, RankingEntry, Team, TeamResult } from '@anime-draft/shared';

export type Pick = { playerId: string; characterId: string; attributeKey: string };

type FinishedMatch = {
  /** In the configured order, which decides ties. */
  attributes: { key: string; weight: number }[];
  /** Every character that could have been drawn. */
  pool: { slug: string; ratings: Record<string, number> }[];
  /** In seat order. */
  finishedIds: string[];
  forfeitedIds: string[];
  picks: Pick[];
};

type Build = {
  score: bigint;
  best: string | null;
  weakest: string | null;
  /** The best score that its characters could have reached, and how much of it they did. */
  bestScore: bigint;
  placing: { gained: bigint; possible: bigint };
};

/** The score of the build that these players made together, and its best and weakest pick. */
function scoreBuild({ attributes, pool, picks }: Omit<FinishedMatch, 'finishedIds' | 'forfeitedIds'>, builders: string[]): Build {
  const ratingOf = (slug: string, key: string): bigint => {
    const rating = pool.find((character) => character.slug === slug)?.ratings[key];
    if (rating === undefined) throw new Error(`The pool has no ${slug} with a rating for ${key}.`);
    return BigInt(rating); // whole numbers of any size, so these sums can't be rounded
  };

  let score = 0n;
  const values: { key: string; value: bigint }[] = [];
  const worth: bigint[][] = [];
  for (const { key, weight } of attributes) {
    const own = picks.filter((pick) => builders.includes(pick.playerId) && pick.attributeKey === key);
    const [pick] = own;
    if (!pick || own.length > 1) throw new Error(`Expected one pick for ${key}, but found ${own.length}.`);

    const rating = ratingOf(pick.characterId, key);
    score += rating * BigInt(weight);
    // How far it is above or below each character in the pool, added up. The
    // server uses the pool's total instead, which gives the same order.
    let value = 0n;
    for (const { slug } of pool) value += (rating - ratingOf(slug, key)) * BigInt(weight);
    values.push({ key, value });
    worth.push(attributes.map((other) => ratingOf(pick.characterId, other.key) * BigInt(other.weight)));
  }
  // Sorting keeps equal values in order, so a tie goes to the attribute listed first.
  const bestFirst = [...values].sort((a, b) => compare(b.value, a.value));
  const worstFirst = [...values].sort((a, b) => compare(a.value, b.value));
  // On average, a random order brings in the whole table divided by the number of slots.
  const all = worth.flat().reduce((sum, value) => sum + value, 0n);
  const slots = BigInt(worth.length);
  const bestScore = findBestScore(worth);
  const placing = { gained: slots * score - all, possible: slots * bestScore - all };
  return { score, best: bestFirst[0]?.key ?? null, weakest: worstFirst[0]?.key ?? null, bestScore, placing };
}

/**
 * The best score of every order of these characters. Trying all 3.6 million orders of ten
 * takes too long, so it remembers the best way to use each group of free slots.
 */
function findBestScore(worth: bigint[][]): bigint {
  const known = new Map<string, bigint>();
  const bestFrom = (character: number, freeSlots: number[]): bigint => {
    const row = worth[character];
    if (!row) return 0n;
    const name = freeSlots.join();
    const before = known.get(name);
    if (before !== undefined) return before;
    const scores = freeSlots.map((slot) => (row[slot] ?? 0n) + bestFrom(character + 1, freeSlots.filter((other) => other !== slot)));
    const best = scores.reduce((most, score) => (score > most ? score : most));
    known.set(name, best);
    return best;
  };
  return bestFrom(0, worth.map((_, slot) => slot));
}

/**
 * "Luck or skill?" for these builds, best first. Without the luck labels, because those come
 * from random cards. withoutLuck takes them out of the real results.
 */
function expectLuckOrSkill(builds: (Build & { playerIds: string[] })[]): LuckOrSkill {
  const percentOf = ({ placing: { gained, possible } }: Build) => (possible === 0n ? 100 : gained <= 0n ? 0 : Number((100n * gained) / possible));
  const [winner, ...others] = builds;
  const second = others[0];
  if (!winner || !second) throw new Error('Expected at least two builds.');
  const seconds = others.filter(({ score }) => score === second.score);
  const isClose = seconds.some(({ score }) => winner.score - score < 50n);
  const hasBetterCards = seconds.every(({ bestScore }) => winner.bestScore > bestScore);
  const hasBetterPlacing = seconds.every((other) => percentOf(winner) > percentOf(other));
  // The same percentage can still hide a better order, such as 0% and 0%.
  const isAhead = seconds.every(({ placing }) => winner.placing.gained * placing.possible > placing.gained * winner.placing.possible);
  const verdict = isClose ? 'close' : hasBetterCards ? (hasBetterPlacing ? 'cards-and-placing' : 'cards') : isAhead ? 'placing' : 'close';
  return { sides: builds.map((build) => ({ playerIds: build.playerIds, placing: percentOf(build), luck: null })), verdict };
}

/** The results without the labels for luck. Checks first that every side has one. */
export function withoutLuck(results: MatchResults | null): MatchResults {
  if (!results?.luckOrSkill) throw new Error('Expected results with "Luck or skill?".');
  const { sides, verdict } = results.luckOrSkill;
  if (sides.some(({ luck }) => luck === null)) throw new Error('A side has no label for its luck.');
  return { ...results, luckOrSkill: { sides: sides.map((side) => ({ ...side, luck: null })), verdict } };
}

export function expectResults(match: FinishedMatch): MatchResults {
  const { finishedIds, forfeitedIds } = match;
  const finished = finishedIds.map((playerId) => ({ playerId, playerIds: [playerId], ...scoreBuild(match, [playerId]) }));
  finished.sort((a, b) => compare(b.score, a.score));

  const ranking: RankingEntry[] = finished.map(({ playerId, score, best, weakest }) => ({
    playerId,
    rank: 1 + finished.filter((other) => other.score > score).length,
    score: Number(score),
    bestAttribute: best,
    weakestAttribute: weakest,
    roundsWon: null,
  }));

  return {
    endReason: 'completed',
    winnerIds: ranking.filter(({ rank }) => rank === 1).map(({ playerId }) => playerId),
    ranking: [...ranking, ...forfeitedIds.map((playerId) => withoutScore(playerId, null))],
    teams: null,
    rounds: null,
    // Someone who left early has empty slots, and then there is nothing to compare.
    luckOrSkill: forfeitedIds.length > 0 ? null : expectLuckOrSkill(finished),
  };
}

type TeamDuel = Omit<FinishedMatch, 'finishedIds'> & {
  /** Each team's players, in seat order. */
  teams: { team: Team; playerIds: string[] }[];
};

/** A Team duel played to the end: each team's build is scored, and teammates share it. */
export function expectTeamResults(match: TeamDuel): MatchResults {
  const { teams, forfeitedIds } = match;
  const scored = teams.map(({ team, playerIds }) => ({ team, playerIds, ...scoreBuild(match, playerIds) }));
  scored.sort((a, b) => compare(b.score, a.score));
  const results: TeamResult[] = scored.map(({ team, playerIds, score, best, weakest }) => ({
    team,
    playerIds,
    rank: 1 + scored.filter((other) => other.score > score).length,
    score: Number(score),
    bestAttribute: best,
    weakestAttribute: weakest,
    roundsWon: null,
  }));
  const isActive = (playerId: string) => !forfeitedIds.includes(playerId);
  const ranking: RankingEntry[] = results.flatMap(({ playerIds, rank, score, bestAttribute, weakestAttribute }) =>
    playerIds.filter(isActive).map((playerId) => ({ playerId, rank, score, bestAttribute, weakestAttribute, roundsWon: null })),
  );

  return {
    endReason: 'completed',
    winnerIds: ranking.filter(({ rank }) => rank === 1).map(({ playerId }) => playerId),
    ranking: [...ranking, ...forfeitedIds.map((playerId) => withoutScore(playerId, null))],
    teams: results,
    rounds: null,
    // A teammate who left has no empty slots, because the other one filled them.
    luckOrSkill: expectLuckOrSkill(scored),
  };
}

export const withoutScore = (playerId: string, rank: number | null): RankingEntry => ({
  playerId,
  rank,
  score: null,
  bestAttribute: null,
  weakestAttribute: null,
  roundsWon: null,
});

const compare = (a: bigint, b: bigint): number => (a < b ? -1 : a > b ? 1 : 0);
