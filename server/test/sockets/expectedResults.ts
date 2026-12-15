// Works out the results of a match a second time, so the tests don't have to trust
// the server's own sums. Import nothing from the server here, or both could be
// wrong in the same way.

import type { MatchResults, RankingEntry } from '@anime-draft/shared';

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

export function expectResults({ attributes, pool, finishedIds, forfeitedIds, picks }: FinishedMatch): MatchResults {
  const ratingOf = (slug: string, key: string): bigint => {
    const rating = pool.find((character) => character.slug === slug)?.ratings[key];
    if (rating === undefined) throw new Error(`The pool has no ${slug} with a rating for ${key}.`);
    return BigInt(rating); // whole numbers of any size, so these sums can't be rounded
  };

  const finished = finishedIds.map((playerId) => {
    let score = 0n;
    const values: { key: string; value: bigint }[] = [];
    for (const { key, weight } of attributes) {
      const own = picks.filter((pick) => pick.playerId === playerId && pick.attributeKey === key);
      const [pick] = own;
      if (!pick || own.length > 1) throw new Error(`Expected one pick for ${key}, but found ${own.length}.`);

      const rating = ratingOf(pick.characterId, key);
      score += rating * BigInt(weight);
      // How far it is above or below each character in the pool, added up. The
      // server uses the pool's total instead, which gives the same order.
      let value = 0n;
      for (const { slug } of pool) value += (rating - ratingOf(slug, key)) * BigInt(weight);
      values.push({ key, value });
    }
    // Sorting keeps equal values in order, so a tie goes to the attribute listed first.
    const bestFirst = [...values].sort((a, b) => compare(b.value, a.value));
    const worstFirst = [...values].sort((a, b) => compare(a.value, b.value));
    return { playerId, score, best: bestFirst[0]?.key ?? null, weakest: worstFirst[0]?.key ?? null };
  });

  const ranking: RankingEntry[] = [...finished]
    .sort((a, b) => compare(b.score, a.score))
    .map(({ playerId, score, best, weakest }) => ({
      playerId,
      rank: 1 + finished.filter((other) => other.score > score).length,
      score: Number(score),
      bestAttribute: best,
      weakestAttribute: weakest,
    }));

  return {
    endReason: 'completed',
    winnerIds: ranking.filter(({ rank }) => rank === 1).map(({ playerId }) => playerId),
    ranking: [...ranking, ...forfeitedIds.map((playerId) => withoutScore(playerId, null))],
  };
}

export const withoutScore = (playerId: string, rank: number | null): RankingEntry => ({
  playerId,
  rank,
  score: null,
  bestAttribute: null,
  weakestAttribute: null,
});

const compare = (a: bigint, b: bigint): number => (a < b ? -1 : a > b ? 1 : 0);
