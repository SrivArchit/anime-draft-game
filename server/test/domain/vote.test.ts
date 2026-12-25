import assert from 'node:assert/strict';
import { test } from 'node:test';
import { disconnectPlayer, holdResultsAfterRestart, leaveMatch } from '../../src/domain/connection.ts';
import type { Match } from '../../src/domain/match.ts';
import { castBallot, countVotes, findVerdict, isInVote, isVoteOver, shouldHoldVote, startVote } from '../../src/domain/vote.ts';
import { first, makeMatch, pick, startTime } from './helpers.ts';

const voteMs = 30_000;

/** Every player still in the match takes strength, then speed, then IQ. */
function playToTheEnd(match: Match): Match {
  for (const key of ['strength', 'speed', 'iq']) {
    const playing = match.players.filter(({ status }) => status === 'active').length;
    for (let turn = 0; turn < playing && match.turn; turn += 1) assert.deepEqual(pick(match, key), { ok: true, changed: true });
  }
  assert.equal(match.status, 'finished');
  return match;
}

/** Decides who won, because every player here drafts the same character. */
function withWinners(match: Match, ...winnerIds: string[]): Match {
  assert.ok(match.results);
  match.results = { ...match.results, winnerIds };
  return match;
}

test('a vote follows a match played to the end by two or more, but not a walkover', () => {
  assert.equal(shouldHoldVote(playToTheEnd(makeMatch(2))), true);
  assert.equal(shouldHoldVote(playToTheEnd(makeMatch(4))), true);
  assert.equal(shouldHoldVote(makeMatch(2)), false, 'not while the match is played');

  const walkover = makeMatch(2);
  leaveMatch(walkover, 'b', startTime, first);
  assert.equal(walkover.results?.endReason, 'walkover');
  assert.equal(shouldHoldVote(walkover), false);

  // One of three forfeits, and the other two finish: they still vote.
  const forfeit = makeMatch(3);
  leaveMatch(forfeit, 'c', startTime, first);
  assert.equal(shouldHoldVote(playToTheEnd(forfeit)), true);
  assert.equal(isInVote(forfeit, 'a'), true);
  assert.equal(isInVote(forfeit, 'c'), false, 'a forfeited player neither votes nor gets votes');
});

test('one vote each, which can change, and voting for yourself is allowed', () => {
  const vote = startVote(startTime, voteMs);
  assert.deepEqual(vote, { endsAt: startTime + voteMs, ballots: [], endedAt: null });
  assert.equal(castBallot(vote, 'a', 'a'), true);
  assert.equal(castBallot(vote, 'b', 'a'), true);
  assert.equal(castBallot(vote, 'a', 'a'), false, 'the same vote again changes nothing');
  assert.equal(castBallot(vote, 'a', 'b'), true);
  assert.deepEqual(vote.ballots, [
    { voterId: 'a', choiceId: 'b' },
    { voterId: 'b', choiceId: 'a' },
  ]);
});

test('it ends when every player who has not left has voted, or when the time is up', () => {
  const match = playToTheEnd(makeMatch(3));
  const vote = startVote(startTime, voteMs);
  assert.equal(isVoteOver(vote, match, startTime), false);
  castBallot(vote, 'a', 'b');
  castBallot(vote, 'b', 'b');
  assert.equal(isVoteOver(vote, match, startTime + 1_000), false, 'c is here and has not voted');
  assert.equal(isVoteOver(vote, match, startTime + voteMs - 1), false);
  assert.equal(isVoteOver(vote, match, startTime + voteMs), true);

  // c's connection drops. They may come back, so the vote waits for them.
  disconnectPlayer(match, 'c', startTime + 2_000);
  assert.equal(match.players[2]?.connection, 'reconnecting');
  assert.equal(isVoteOver(vote, match, startTime + 2_000), false, 'c dropped, but has not left');

  // c presses Leave, so only a and b are still in it, and both have voted.
  leaveMatch(match, 'c', startTime + 3_000, first);
  assert.equal(match.players[2]?.connection, 'offline');
  assert.equal(isVoteOver(vote, match, startTime + 3_000), true);
});

test('after a server restart, it waits for everyone until the time is up', () => {
  const match = playToTheEnd(makeMatch(2));
  const vote = startVote(startTime, voteMs);
  castBallot(vote, 'a', 'a');
  holdResultsAfterRestart(match, startTime + 1_000);
  assert.deepEqual(match.players.map(({ connection }) => connection), ['reconnecting', 'reconnecting']);
  assert.equal(isVoteOver(vote, match, startTime + 1_000), false, 'b may still come back and vote');
  castBallot(vote, 'b', 'a');
  assert.equal(isVoteOver(vote, match, startTime + 1_000), true, 'everyone who has not left has voted');
});

test('with nobody connected, only the time ends it', () => {
  const match = playToTheEnd(makeMatch(2));
  for (const playerId of ['a', 'b']) disconnectPlayer(match, playerId, startTime);
  const vote = startVote(startTime, voteMs);
  assert.equal(isVoteOver(vote, match, startTime + 1_000), false);
  assert.equal(isVoteOver(vote, match, startTime + voteMs), true);
});

test('the votes for each player, in seat order, and whether the team with the most votes won', () => {
  const match = withWinners(playToTheEnd(makeMatch(4)), 'b');
  const verdictOf = (...ballots: [string, string][]) => {
    const vote = startVote(startTime, voteMs);
    for (const [voterId, choiceId] of ballots) castBallot(vote, voterId, choiceId);
    return countVotes(vote, match);
  };

  assert.deepEqual(verdictOf(['a', 'b'], ['b', 'b'], ['c', 'a']), {
    counts: [
      { playerId: 'a', votes: 1 },
      { playerId: 'b', votes: 2 },
      { playerId: 'c', votes: 0 },
      { playerId: 'd', votes: 0 },
    ],
    verdict: 'right',
  });
  assert.equal(verdictOf(['a', 'a'], ['b', 'a'], ['c', 'b']).verdict, 'wrong', 'a has the most votes, and b won');
  assert.equal(verdictOf(['a', 'a'], ['b', 'b']).verdict, 'split', 'the winner shares the most votes');
  assert.equal(verdictOf(['a', 'a'], ['b', 'c'], ['c', 'b']).verdict, 'split', 'three with one vote each, the winner among them');
  assert.equal(verdictOf(['a', 'a'], ['b', 'c'], ['c', 'a'], ['d', 'c']).verdict, 'wrong', 'two non-winners share the most');
  assert.equal(verdictOf(['a', 'b'], ['b', 'c'], ['c', 'b'], ['d', 'b']).verdict, 'right', 'not every vote has to be right');
  assert.deepEqual(verdictOf().verdict, 'none');
});

test('in a draw, every winner counts as having won', () => {
  const match = withWinners(playToTheEnd(makeMatch(3)), 'a', 'c');
  const verdictOf = (...ballots: [string, string][]) => {
    const vote = startVote(startTime, voteMs);
    for (const [voterId, choiceId] of ballots) castBallot(vote, voterId, choiceId);
    return countVotes(vote, match).verdict;
  };
  assert.equal(verdictOf(['a', 'c'], ['b', 'a']), 'right', 'two winners share the most votes');
  assert.equal(verdictOf(['a', 'c'], ['b', 'c'], ['c', 'b']), 'right');
  assert.equal(verdictOf(['a', 'a'], ['b', 'b']), 'split', 'a winner shares the most with b, who lost');
  assert.equal(verdictOf(['a', 'b'], ['b', 'b']), 'wrong');
});

test('the score alone decides the winner: second place with the most votes is "wrong"', () => {
  // The picture results-long-name: the player with the long name won, and second place has 2 votes.
  const counts = [
    { playerId: 'me', votes: 2 },
    { playerId: 'kabir', votes: 1 },
    { playerId: 'long', votes: 1 },
    { playerId: 'mei', votes: 0 },
  ];
  assert.equal(findVerdict(counts, ['long']), 'wrong');
  assert.equal(findVerdict(counts, ['me']), 'right');
  assert.equal(findVerdict(counts, ['me', 'long']), 'right');
  assert.equal(findVerdict(counts.map((count) => ({ ...count, votes: 0 })), ['me']), 'none');
});

test('a forfeited player gets no line in the count', () => {
  const match = makeMatch(3);
  leaveMatch(match, 'b', startTime, first);
  playToTheEnd(match);
  const { counts } = countVotes(startVote(startTime, voteMs), match);
  assert.deepEqual(counts.map(({ playerId }) => playerId), ['a', 'c']);
});
