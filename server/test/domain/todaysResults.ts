// A copy of how results were worked out before there were ways to win, kept so that
// winRules.test.ts can check that Highest score still gives exactly the same results.
// Don't change it to follow the game: it is the record of what Highest score must do.

import { isTeamMatch, picksOf, type EndReason, type Match, type MatchPlayer, type MatchResults as NewResults, type RankingEntry as NewEntry, type TeamResult as NewTeamResult } from '../../src/domain/match.ts';

// The results as they were then, before Clash rounds were counted.
type RankingEntry = Omit<NewEntry, 'roundsWon'>;
type TeamResult = Omit<NewTeamResult, 'roundsWon'>;
export type MatchResults = Omit<NewResults, 'ranking' | 'teams' | 'rounds' | 'luckOrSkill'> & { ranking: RankingEntry[]; teams: TeamResult[] | null };

const unscoredEntry = (playerId: string, rank: number | null): RankingEntry => ({ playerId, rank, score: null, bestAttribute: null, weakestAttribute: null });

const ratingsByAttribute = (match: Match, playerId: string) =>
  new Map(picksOf(match, playerId).map(({ attributeKey, rating }) => [attributeKey, rating]));

function scoreOf(match: Match, playerId: string): number {
  const ratings = ratingsByAttribute(match, playerId);
  return match.attributes.reduce((sum, { key, weight }) => sum + (ratings.get(key) ?? 0) * weight, 0);
}

function findBestAndWeakest(match: Match, playerId: string) {
  const ratings = ratingsByAttribute(match, playerId);
  let best: { key: string; value: number } | null = null;
  let weakest: { key: string; value: number } | null = null;
  for (const { key, weight } of match.attributes) {
    const rating = ratings.get(key);
    const total = match.poolTotals[key];
    if (rating === undefined || total === undefined) continue;
    const value = (rating * match.poolSize - total) * weight;
    if (!best || value > best.value) best = { key, value };
    if (!weakest || value < weakest.value) weakest = { key, value };
  }
  return { bestAttribute: best?.key ?? null, weakestAttribute: weakest?.key ?? null };
}

function rankByScore(match: Match, players: MatchPlayer[]): RankingEntry[] {
  const scored = players.map(({ playerId }) => ({ playerId, score: scoreOf(match, playerId) }));
  scored.sort((a, b) => b.score - a.score);
  return scored.map(({ playerId, score }) => ({
    playerId,
    rank: 1 + scored.filter((other) => other.score > score).length,
    score,
    ...findBestAndWeakest(match, playerId),
  }));
}

function normalResults(match: Match, endReason: EndReason): MatchResults {
  const left = match.players.filter(({ status }) => status === 'active');
  const forfeited = match.players.filter(({ status }) => status === 'forfeited');
  const ranked = endReason === 'completed' ? rankByScore(match, left) : left.map(({ playerId }) => unscoredEntry(playerId, 1));
  return {
    endReason,
    winnerIds: ranked.filter(({ rank }) => rank === 1).map(({ playerId }) => playerId),
    ranking: [...ranked, ...forfeited.map(({ playerId }) => unscoredEntry(playerId, null))],
    teams: null,
  };
}

function teamResults(match: Match, endReason: EndReason): MatchResults {
  const isPlaying = ({ status }: MatchPlayer) => status === 'active';
  const scored = ([1, 2] as const).map((team) => {
    const players = match.players.filter((player) => player.team === team);
    const active = players.filter(isPlaying);
    const [anyone] = players;
    const score = endReason === 'completed' && anyone ? scoreOf(match, anyone.playerId) : null;
    return { team, players, active, score, anyone };
  });
  const results = scored.map(({ team, players, active, score, anyone }): TeamResult => {
    const rank =
      endReason === 'completed'
        ? 1 + scored.filter((other) => (other.score ?? 0) > (score ?? 0)).length
        : endReason === 'walkover' && active.length > 0
          ? 1
          : null;
    const marks = score !== null && anyone ? findBestAndWeakest(match, anyone.playerId) : { bestAttribute: null, weakestAttribute: null };
    return { team, playerIds: players.map(({ playerId }) => playerId), rank, score, ...marks };
  });
  results.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
  const activeOf = (result: TeamResult) => scored.find(({ team }) => team === result.team)?.active ?? [];
  const ranking: RankingEntry[] = results.flatMap((result) =>
    activeOf(result).map(({ playerId }) => ({ playerId, rank: result.rank, score: result.score, bestAttribute: result.bestAttribute, weakestAttribute: result.weakestAttribute })),
  );
  const forfeited = match.players.filter(({ status }) => status === 'forfeited');
  return {
    endReason,
    winnerIds: results.filter(({ rank }) => rank === 1).flatMap((result) => activeOf(result).map(({ playerId }) => playerId)),
    ranking: [...ranking, ...forfeited.map(({ playerId }) => unscoredEntry(playerId, null))],
    teams: results,
  };
}

/** The results as the game worked them out before there were ways to win. */
export const todaysResults = (match: Match, endReason: EndReason): MatchResults =>
  isTeamMatch(match) ? teamResults(match, endReason) : normalResults(match, endReason);
