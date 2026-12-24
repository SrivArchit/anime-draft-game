// The friends' vote: after the last pick and before the scores, everyone guesses who won.
// A vote never changes a score. These rules know nothing about rooms, sockets or the clock.

import type { Match } from './match.ts';

export type Ballot = { voterId: string; choiceId: string };

export type Vote = {
  /** When the vote ends if someone who is here hasn't voted. */
  endsAt: number;
  /** One for each player who voted, in the order they first voted. */
  ballots: Ballot[];
  /** When it ended. Null while it is open. */
  endedAt: number | null;
};

/** right: most votes went to a winner. wrong: most went to someone else. split: as many each way. none: nobody voted. */
export type Verdict = 'right' | 'wrong' | 'split' | 'none';

export type VoteCount = { playerId: string; votes: number };

/** Only after a match played to the end, by at least two players still in it. A walkover has nothing to guess. */
export function shouldHoldVote(match: Match): boolean {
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
 * It ends at its time, or once everyone who is connected has voted. Someone who left or
 * lost their connection doesn't hold it up. With nobody connected, only the time ends it,
 * so that a server restart doesn't end it before anyone is back.
 */
export function isVoteOver(vote: Vote, match: Match, now: number): boolean {
  if (now >= vote.endsAt) return true;
  const here = match.players.filter(({ status, connection }) => status === 'active' && connection === 'connected');
  return here.length > 0 && here.every(({ playerId }) => vote.ballots.some(({ voterId }) => voterId === playerId));
}

/**
 * How many votes each player got, in seat order, and whether the vote got it right. A vote
 * for any winner is right, so in a draw a vote for either of them is.
 */
export function countVotes(vote: Vote, match: Match): { counts: VoteCount[]; verdict: Verdict } {
  const counts = match.players
    .filter(({ status }) => status === 'active')
    .map(({ playerId }) => ({ playerId, votes: vote.ballots.filter(({ choiceId }) => choiceId === playerId).length }));
  const winnerIds = match.results?.winnerIds ?? [];
  const right = vote.ballots.filter(({ choiceId }) => winnerIds.includes(choiceId)).length;
  const wrong = vote.ballots.length - right;
  const verdict = vote.ballots.length === 0 ? 'none' : right > wrong ? 'right' : wrong > right ? 'wrong' : 'split';
  return { counts, verdict };
}
