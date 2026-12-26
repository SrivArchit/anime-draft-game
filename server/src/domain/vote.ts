// The friends' vote: after the last pick and before the scores, everyone guesses who won.
// It is only a guess: the scores alone decide who wins, and a vote never changes one.
// These rules know nothing about rooms, sockets or the clock.

import type { Match } from './match.ts';
import { modeOf } from './modes/index.ts';
import { winRuleOf } from './winRules/index.ts';

export type Ballot = { voterId: string; choiceId: string };

export type Vote = {
  /** When the vote ends if someone who is here hasn't voted. */
  endsAt: number;
  /** One for each player who voted, in the order they first voted. */
  ballots: Ballot[];
  /** When it ended. Null while it is open. */
  endedAt: number | null;
};

/**
 * Decided by the team or teams with the most votes. right: all of them won. wrong: none of
 * them won. split: a winner shares the most votes with someone who didn't win. none: nobody voted.
 */
export type Verdict = 'right' | 'wrong' | 'split' | 'none';

export type VoteCount = { playerId: string; votes: number };

/** Only after a match played to the end, by at least two players still in it. A walkover has nothing to guess. */
export function shouldHoldVote(match: Match): boolean {
  if (!modeOf(match.mode).hasVote) return false; // Team duel goes straight to the results
  if (!winRuleOf(match.howToWin).hasVote) return false;
  if (match.status !== 'finished' || match.results?.endReason !== 'completed') return false;
  return match.players.filter(({ status }) => status === 'active').length >= 2;
}

export const startVote = (now: number, lengthMs: number): Vote => ({ endsAt: now + lengthMs, ballots: [], endedAt: null });

/** Everyone still in the match can vote, and be voted for. That includes voting for yourself. */
export const isInVote = (match: Match, playerId: string): boolean =>
  match.players.some((player) => player.playerId === playerId && player.status === 'active');

/** Records a vote, or changes it. Returns false if this was already the player's vote. */
export function castBallot(vote: Vote, voterId: string, choiceId: string): boolean {
  const ballot = vote.ballots.find((candidate) => candidate.voterId === voterId);
  if (ballot?.choiceId === choiceId) return false;
  if (ballot) ballot.choiceId = choiceId;
  else vote.ballots.push({ voterId, choiceId });
  return true;
}

/**
 * It ends at its time, or once every player who hasn't left has voted. A player who lost
 * their connection is waited for until the time runs out, and so is everyone after a server
 * restart. Only a player shown as offline doesn't hold it up: one who pressed Leave, or who
 * dropped with a full profile before the last pick.
 */
export function isVoteOver(vote: Vote, match: Match, now: number): boolean {
  if (now >= vote.endsAt) return true;
  const stillIn = match.players.filter(({ status, connection }) => status === 'active' && connection !== 'offline');
  return stillIn.length > 0 && stillIn.every(({ playerId }) => vote.ballots.some(({ voterId }) => voterId === playerId));
}

/** How many votes each player still in the match got, in seat order, and whether the vote got it right. */
export function countVotes(vote: Vote, match: Match): { counts: VoteCount[]; verdict: Verdict } {
  const counts = match.players
    .filter(({ status }) => status === 'active')
    .map(({ playerId }) => ({ playerId, votes: vote.ballots.filter(({ choiceId }) => choiceId === playerId).length }));
  return { counts, verdict: findVerdict(counts, match.results?.winnerIds ?? []) };
}

/**
 * Whether the vote got it right, judged by the team or teams with the most votes. In a draw,
 * every winner counts as having won. The game and the sample pages both use this one function.
 */
export function findVerdict(counts: VoteCount[], winnerIds: string[]): Verdict {
  const most = Math.max(0, ...counts.map(({ votes }) => votes));
  if (most === 0) return 'none';
  const leaders = counts.filter(({ votes }) => votes === most);
  const won = leaders.filter(({ playerId }) => winnerIds.includes(playerId)).length;
  return won === leaders.length ? 'right' : won === 0 ? 'wrong' : 'split';
}
