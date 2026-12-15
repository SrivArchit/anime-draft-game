// When a match ends, who won, and each player's best and weakest pick.
// Everything here uses whole numbers, so equal scores are exactly equal.

import {
  hasFullProfile,
  picksOf,
  type EndReason,
  type Match,
  type MatchPlayer,
  type MatchResults,
  type RankingEntry,
} from './match.ts';

/** Ends the match if nothing is left to play. Returns true if it ended. */
export function finishIfOver(match: Match): boolean {
  const endReason = findEndReason(match);
  if (!endReason) return false;

  match.status = endReason === 'abandoned' ? 'abandoned' : 'finished';
  match.turn = null;
  match.results = buildResults(match, endReason);
  return true;
}

function findEndReason(match: Match): EndReason | null {
  const left = match.players.filter(({ status }) => status === 'active');
  const [first] = left;
  if (!first) return 'abandoned';

  // A lone player who is reconnecting must return before they can win.
  // A lone player who is offline has a full profile, so they win at once.
  if (left.length === 1) return first.connection === 'reconnecting' ? null : 'walkover';

  return left.every(({ playerId }) => hasFullProfile(match, playerId)) ? 'completed' : null;
}

function buildResults(match: Match, endReason: EndReason): MatchResults {
  const left = match.players.filter(({ status }) => status === 'active');
  const forfeited = match.players.filter(({ status }) => status === 'forfeited');

  const ranked =
    endReason === 'completed' ? rankByScore(match, left) : left.map(({ playerId }) => unscoredEntry(playerId, 1));

  return {
    endReason,
    winnerIds: ranked.filter(({ rank }) => rank === 1).map(({ playerId }) => playerId),
    ranking: [...ranked, ...forfeited.map(({ playerId }) => unscoredEntry(playerId, null))],
  };
}

const unscoredEntry = (playerId: string, rank: number | null): RankingEntry => ({
  playerId,
  rank,
  score: null,
  bestAttribute: null,
  weakestAttribute: null,
});

/** Equal scores share a rank and the next rank is skipped: 1, 1, 3. */
function rankByScore(match: Match, players: MatchPlayer[]): RankingEntry[] {
  const scored = players.map(({ playerId }) => ({ playerId, score: scoreOf(match, playerId) }));
  scored.sort((a, b) => b.score - a.score); // equal scores stay in seat order

  return scored.map(({ playerId, score }) => ({
    playerId,
    rank: 1 + scored.filter((other) => other.score > score).length,
    score,
    ...findBestAndWeakest(match, playerId),
  }));
}

function scoreOf(match: Match, playerId: string): number {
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
function findBestAndWeakest(match: Match, playerId: string) {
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
