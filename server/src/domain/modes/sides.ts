// The rules for two teams that each build one character: a Team duel, and a Mega draft of
// 2 against 2. The teams take turns, and inside a team its players take turns. Each mode
// says who starts (see its orderOfPlay), and the rest is the same for both.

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
import { countRoundsWon } from '../clash.ts';
import { clashRoundsOf, findBestAndWeakest, scoreOf, unscoredEntry } from '../scoring.ts';
import { winRuleOf } from '../winRules/index.ts';
import type { Starter } from './types.ts';

export const teams = [1, 2] as const;

const isPlaying = ({ status }: MatchPlayer): boolean => status === 'active';

/** A team's players in the order they play, from the match's first round. */
export function playersOf(match: Match, team: Team): MatchPlayer[] {
  const place = ({ playerId }: MatchPlayer) => match.order.indexOf(playerId);
  return match.players.filter((player) => player.team === team).sort((a, b) => place(a) - place(b));
}

const countPicks = (match: Match, players: MatchPlayer[]): number =>
  match.selections.filter(({ playerId }) => players.some((player) => player.playerId === playerId)).length;

/** The team whose player took the first turn. */
const startingTeam = (match: Match): Team => match.players.find(({ playerId }) => playerId === match.order[0])?.team ?? 1;

/**
 * The first round: the starting team's first player, the other team's first, then each
 * team's second. Both lists are in the order their players should go.
 */
export function interleave(first: MatchPlayer[], second: MatchPlayer[]): string[] {
  const order: string[] = [];
  for (let index = 0; index < Math.max(first.length, second.length); index += 1) {
    for (const player of [first[index], second[index]]) if (player) order.push(player.playerId);
  }
  return order;
}

/**
 * The starting team plays first, then the teams take turns: the team with fewer picks
 * plays next, the starting team when they have the same. A turn that ended with no pick,
 * because its player forfeited, goes to the same team again. Inside a team the players
 * take turns, so with 10 attributes each places 5. A player who forfeited leaves all their
 * team's turns to their teammate. A team that everyone left plays no more: the match then
 * waits for one of the other team to return, and ends.
 */
export function sidesTakeTurns(match: Match): MatchPlayer {
  const first = startingTeam(match);
  const inOrder: Team[] = [first, first === 1 ? 2 : 1];
  const sides = inOrder.map((team) => {
    const players = playersOf(match, team);
    return { players, picks: countPicks(match, players) };
  });
  // sort keeps the starting team first when the picks are equal.
  const [side] = sides.filter(({ players }) => players.some(isPlaying)).sort((a, b) => a.picks - b.picks);
  const planned = side?.players[side.picks % side.players.length];
  const next = planned && isPlaying(planned) ? planned : side?.players.find(isPlaying);
  if (!next) throw new Error('Nobody is left to take a turn.');
  return next;
}

/** Both builds are full, one team is left (a walkover), or nobody (abandoned). */
export function sidesEnd(match: Match): EndReason | null {
  const [first = [], second = []] = teams.map((team) => playersOf(match, team).filter(isPlaying));
  if (first.length === 0 && second.length === 0) return 'abandoned';

  // A team that everyone left loses. If the other team's players are all reconnecting,
  // one of them must return first, as a lone player in Normal must.
  const left = first.length === 0 ? second : second.length === 0 ? first : null;
  if (left) return left.every(({ connection }) => connection === 'reconnecting') ? null : 'walkover';

  return [...first, ...second].every(({ playerId }) => hasFullProfile(match, playerId)) ? 'completed' : null;
}

/**
 * Each team is ranked by its build's score, by the match's way of winning, and equal scores are a draw. Teammates share
 * the result. Only players still in the match win: one who forfeited has no rank, but
 * their picks count for their team. Each team's players are listed in seat order, as in
 * the lobby, whoever played first.
 */
export function rankSides(match: Match, endReason: EndReason): MatchResults {
  const { beats } = winRuleOf(match.howToWin);
  // A Clash only after a match played to the end.
  const rounds = endReason === 'completed' ? clashRoundsOf(match) : null;
  const scored = teams.map((team) => {
    const players = match.players.filter((player) => player.team === team); // in seat order
    const active = players.filter(isPlaying);
    const [anyone] = players;
    const score = endReason === 'completed' && anyone ? scoreOf(match, anyone.playerId) : null;
    const roundsWon = rounds && anyone ? countRoundsWon(rounds, anyone.playerId) : null;
    return { team, players, active, score, roundsWon, anyone };
  });
  const standingOf = ({ score, roundsWon }: { score: number | null; roundsWon: number | null }) => ({ score: score ?? 0, roundsWon });

  const results = scored.map(({ team, players, active, score, roundsWon, anyone }): TeamResult => {
    const rank =
      endReason === 'completed'
        ? 1 + scored.filter((other) => beats(standingOf(other), standingOf({ score, roundsWon }))).length
        : endReason === 'walkover' && active.length > 0
          ? 1
          : null;
    const marks = score !== null && anyone ? findBestAndWeakest(match, anyone.playerId) : { bestAttribute: null, weakestAttribute: null };
    return { team, playerIds: players.map(({ playerId }) => playerId), rank, score, ...marks, roundsWon };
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
      roundsWon: result.roundsWon,
    })),
  );
  const forfeited = match.players.filter(({ status }) => status === 'forfeited');

  return {
    endReason,
    winnerIds: results.filter(({ rank }) => rank === 1).flatMap((result) => activeOf(result).map(({ playerId }) => playerId)),
    ranking: [...ranking, ...forfeited.map(({ playerId }) => unscoredEntry(playerId, null))],
    teams: results,
    rounds,
    luckOrSkill: null, // the room service adds it, see luckOrSkill.ts
  };
}

/** A newcomer joins Team 1 if it has room, otherwise Team 2. */
export const firstTeamWithRoom = (current: (Team | null)[], teamSize: number): Team =>
  current.filter((team) => team === 1).length < teamSize ? 1 : 2;

/** Every seat filled by a connected player, half of them on each team. */
export function checkTeams(starters: Starter[], seats: number): 'TEAMS_NOT_READY' | null {
  const teamSize = seats / teams.length;
  const isFull = teams.every((team) => starters.filter((starter) => starter.team === team).length === teamSize);
  return isFull && starters.length === seats && starters.every(({ isConnected }) => isConnected) ? null : 'TEAMS_NOT_READY';
}

/** The picker's teammate, while they are still playing. Nobody in a match without teams. */
export function teammatesOf(match: Match, pickerId: string): string[] {
  const team = match.players.find(({ playerId }) => playerId === pickerId)?.team ?? null;
  if (team === null) return [];
  return match.players.filter((player) => player.team === team && player.playerId !== pickerId && isPlaying(player)).map(({ playerId }) => playerId);
}
