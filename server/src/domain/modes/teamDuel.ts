// Team duel: 2 against 2. Each team builds one character, and its players take turns.
// The order is Team 1's first player, Team 2's first, Team 1's second, Team 2's second,
// then round again. A pick goes into any free attribute of the team's build.

import {
  hasFullProfile,
  type EndReason,
  type Match,
  type MatchPlayer,
  type MatchResults,
  type RankingEntry,
  type Team,
  type TeamResult,
} from '../match.ts';
import { findBestAndWeakest, scoreOf, unscoredEntry } from '../scoring.ts';
import type { Mode, Starter } from './types.ts';

const teams = [1, 2] as const;
const teamSize = 2;

export const teamDuel: Mode = {
  key: 'team-duel',
  name: 'Team duel',
  description: '2 against 2. Each team builds one character, and teammates take turns.',
  seats: teams.length * teamSize,
  players: { min: 4, max: 4 },
  hasTeams: true,
  cards: 'dealt',
  hasVote: false, // the results come straight after the last pick
  teamForNewcomer: (current) => (current.filter((team) => team === 1).length < teamSize ? 1 : 2),
  checkStart,
  nextPlayer,
  // The picker's teammate, while they are still playing.
  suggestersOf: (match, pickerId) => {
    const { team } = match.players.find(({ playerId }) => playerId === pickerId) ?? {};
    return match.players.filter((player) => player.team === team && player.playerId !== pickerId && isPlaying(player)).map(({ playerId }) => playerId);
  },
  // When time runs out, the teammate's suggestion. Without one, a random free attribute of the team's build.
  autoPick: (match, unfilled, randomInt) =>
    unfilled.find(({ key }) => key === match.turn?.suggestion?.attributeKey) ?? unfilled[randomInt(unfilled.length)],
  findEndReason,
  buildResults,
};

/** Only with 4 connected players, 2 on each team. */
function checkStart(starters: Starter[]): 'TEAMS_NOT_READY' | null {
  const isFull = teams.every((team) => starters.filter((starter) => starter.team === team).length === teamSize);
  return isFull && starters.length === teams.length * teamSize && starters.every(({ isConnected }) => isConnected) ? null : 'TEAMS_NOT_READY';
}

/** A team's players in its order, which is their seat order. */
const playersOf = (match: Match, team: Team): MatchPlayer[] => match.players.filter((player) => player.team === team);

const countPicks = (match: Match, players: MatchPlayer[]): number =>
  match.selections.filter(({ playerId }) => players.some((player) => player.playerId === playerId)).length;

const isPlaying = ({ status }: MatchPlayer): boolean => status === 'active';

/**
 * Team 1 starts, then the teams take turns: the team with fewer picks plays next, Team 1
 * when they have the same. A turn that ended with no pick, because its player forfeited,
 * goes to the same team again. Inside a team the players take turns, so with 10
 * attributes each places 5. A player who forfeited leaves all their team's turns to their
 * teammate. A team that everyone left plays no more: the match then waits for one of the
 * other team to return, and ends.
 */
function nextPlayer(match: Match): MatchPlayer {
  const sides = teams.map((team) => {
    const players = playersOf(match, team);
    return { players, picks: countPicks(match, players) };
  });
  // sort keeps Team 1 first when the picks are equal.
  const [side] = sides.filter(({ players }) => players.some(isPlaying)).sort((a, b) => a.picks - b.picks);
  const planned = side?.players[side.picks % side.players.length];
  const next = planned && isPlaying(planned) ? planned : side?.players.find(isPlaying);
  if (!next) throw new Error('Nobody is left to take a turn.');
  return next;
}

function findEndReason(match: Match): EndReason | null {
  const [first = [], second = []] = teams.map((team) => playersOf(match, team).filter(isPlaying));
  if (first.length === 0 && second.length === 0) return 'abandoned';

  // A team that everyone left loses. If the other team's players are all reconnecting,
  // one of them must return first, as a lone player in Normal must.
  const left = first.length === 0 ? second : second.length === 0 ? first : null;
  if (left) return left.every(({ connection }) => connection === 'reconnecting') ? null : 'walkover';

  return [...first, ...second].every(({ playerId }) => hasFullProfile(match, playerId)) ? 'completed' : null;
}

/**
 * Each team is ranked by its build's score, and equal scores are a draw. Teammates share
 * the result. Only players still in the match win: one who forfeited has no rank, but
 * their picks count for their team.
 */
function buildResults(match: Match, endReason: EndReason): MatchResults {
  const scored = teams.map((team) => {
    const players = playersOf(match, team);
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
  // Best first. Teams with the same rank keep their order.
  results.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));

  const activeOf = (result: TeamResult) => scored.find(({ team }) => team === result.team)?.active ?? [];
  const ranking: RankingEntry[] = results.flatMap((result) =>
    activeOf(result).map(({ playerId }) => ({
      playerId,
      rank: result.rank,
      score: result.score,
      bestAttribute: result.bestAttribute,
      weakestAttribute: result.weakestAttribute,
    })),
  );
  const forfeited = match.players.filter(({ status }) => status === 'forfeited');

  return {
    endReason,
    winnerIds: results.filter(({ rank }) => rank === 1).flatMap((result) => activeOf(result).map(({ playerId }) => playerId)),
    ranking: [...ranking, ...forfeited.map(({ playerId }) => unscoredEntry(playerId, null))],
    teams: results,
  };
}
