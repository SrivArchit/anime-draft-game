// Scores, and the best and weakest pick of a build. Every mode scores the same way.
// Everything here uses whole numbers, so equal scores are exactly equal.

import { countRoundsWon, fightRounds } from './clash.ts';
import { picksOf, type ClashRound, type Match, type MatchPlayer, type RankingEntry } from './match.ts';
import { winRuleOf } from './winRules/index.ts';

export const unscoredEntry = (playerId: string, rank: number | null): RankingEntry => ({
  playerId,
  rank,
  score: null,
  bestAttribute: null,
  weakestAttribute: null,
  roundsWon: null,
});

/** A Clash's rounds, in the order of the attributes, or null when the way to win has none. Only for a match played to the end. */
export const clashRoundsOf = (match: Match): ClashRound[] | null => (winRuleOf(match.howToWin).hasClash ? fightRounds(match) : null);

/**
 * Best first, by the match's way of winning: by score, or after a Clash by rounds won and
 * then score. Equal standings share a rank and the next rank is skipped: 1, 1, 3.
 */
export function rankByScore(match: Match, players: MatchPlayer[], rounds: ClashRound[] | null): RankingEntry[] {
  const { beats } = winRuleOf(match.howToWin);
  const scored = players.map(({ playerId }) => ({ playerId, score: scoreOf(match, playerId), roundsWon: rounds && countRoundsWon(rounds, playerId) }));
  scored.sort((a, b) => (beats(b, a) ? 1 : beats(a, b) ? -1 : 0)); // equal standings stay in seat order

  return scored.map((standing) => ({
    playerId: standing.playerId,
    rank: 1 + scored.filter((other) => beats(other, standing)).length,
    score: standing.score,
    ...findBestAndWeakest(match, standing.playerId),
    roundsWon: standing.roundsWon,
  }));
}

/** The weighted score of the player's build, or their team's. */
export function scoreOf(match: Match, playerId: string): number {
  const ratings = ratingsByAttribute(match, playerId);
  return match.attributes.reduce((sum, { key, weight }) => sum + (ratings.get(key) ?? 0) * weight, 0);
}

/**
 * The picks furthest above and below the pool average, times their weight. The one above
 * raised the score most, and is the best pick, unless the lowest score wins: then the one
 * below is, because it lowered the score most.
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

  const [raisedMost, loweredMost] = [best?.key ?? null, weakest?.key ?? null];
  return winRuleOf(match.howToWin).bestPick === 'raised-most'
    ? { bestAttribute: raisedMost, weakestAttribute: loweredMost }
    : { bestAttribute: loweredMost, weakestAttribute: raisedMost };
}

const ratingsByAttribute = (match: Match, playerId: string) =>
  new Map(picksOf(match, playerId).map(({ attributeKey, rating }) => [attributeKey, rating]));
