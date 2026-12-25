// Scores, and the best and weakest pick of a build. Every mode scores the same way.
// Everything here uses whole numbers, so equal scores are exactly equal.

import { picksOf, type Match, type MatchPlayer, type RankingEntry } from './match.ts';

export const unscoredEntry = (playerId: string, rank: number | null): RankingEntry => ({
  playerId,
  rank,
  score: null,
  bestAttribute: null,
  weakestAttribute: null,
});

/** Equal scores share a rank and the next rank is skipped: 1, 1, 3. */
export function rankByScore(match: Match, players: MatchPlayer[]): RankingEntry[] {
  const scored = players.map(({ playerId }) => ({ playerId, score: scoreOf(match, playerId) }));
  scored.sort((a, b) => b.score - a.score); // equal scores stay in seat order

  return scored.map(({ playerId, score }) => ({
    playerId,
    rank: 1 + scored.filter((other) => other.score > score).length,
    score,
    ...findBestAndWeakest(match, playerId),
  }));
}

/** The weighted score of the player's build, or their team's. */
export function scoreOf(match: Match, playerId: string): number {
  const ratings = ratingsByAttribute(match, playerId);
  return match.attributes.reduce((sum, { key, weight }) => sum + (ratings.get(key) ?? 0) * weight, 0);
}

/**
 * The picks furthest above and below the pool average, times their weight.
 *
 * (rating - total / size) * weight has decimals, so this compares
 * (rating * size - total) * weight instead. That is the same value multiplied
 * by the pool size, so the order is the same and ties are exact.
 */
export function findBestAndWeakest(match: Match, playerId: string) {
  const ratings = ratingsByAttribute(match, playerId);
  let best: { key: string; value: number } | null = null;
  let weakest: { key: string; value: number } | null = null;

  for (const { key, weight } of match.attributes) {
    const rating = ratings.get(key);
    const total = match.poolTotals[key];
    if (rating === undefined || total === undefined) continue;

    const value = (rating * match.poolSize - total) * weight;
    // A tie changes nothing, so the attribute listed first keeps its place.
    if (!best || value > best.value) best = { key, value };
    if (!weakest || value < weakest.value) weakest = { key, value };
  }

  return { bestAttribute: best?.key ?? null, weakestAttribute: weakest?.key ?? null };
}

const ratingsByAttribute = (match: Match, playerId: string) =>
  new Map(picksOf(match, playerId).map(({ attributeKey, rating }) => [attributeKey, rating]));
