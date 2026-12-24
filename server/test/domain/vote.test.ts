import assert from 'node:assert/strict';
import { test } from 'node:test';
import { disconnectPlayer, leaveMatch } from '../../src/domain/connection.ts';
import type { Match } from '../../src/domain/match.ts';
import { castBallot, countVotes, isInVote, isVoteOver, shouldHoldVote, startVote } from '../../src/domain/vote.ts';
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

test('it ends when everyone connected has voted, or when the time is up', () => {
  const match = playToTheEnd(makeMatch(3));
  const vote = startVote(startTime, voteMs);
  assert.equal(isVoteOver(vote, match, startTime), false);
  castBallot(vote, 'a', 'b');
  castBallot(vote, 'b', 'b');
  assert.equal(isVoteOver(vote, match, startTime + 1_000), false, 'c is here and has not voted');
  assert.equal(isVoteOver(vote, match, startTime + voteMs - 1), false);
  assert.equal(isVoteOver(vote, match, startTime + voteMs), true);

  // c's connection drops, so only a and b are here, and both have voted.
  disconnectPlayer(match, 'c', startTime + 2_000);
  assert.equal(isVoteOver(vote, match, startTime + 2_000), true);
});

test('with nobody connected, only the time ends it', () => {
  const match = playToTheEnd(makeMatch(2));
  for (const playerId of ['a', 'b']) disconnectPlayer(match, playerId, startTime);
  const vote = startVote(startTime, voteMs);
  assert.equal(isVoteOver(vote, match, startTime + 1_000), false);
  assert.equal(isVoteOver(vote, match, startTime + voteMs), true);
});

test('the votes for each player, in seat order, and whether most went to a winner', () => {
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
  assert.equal(verdictOf(['a', 'a'], ['b', 'c'], ['c', 'b']).verdict, 'wrong');
  assert.equal(verdictOf(['a', 'a'], ['b', 'b']).verdict, 'split');
  assert.equal(verdictOf(['a', 'a'], ['b', 'c'], ['c', 'd'], ['d', 'b']).verdict, 'wrong', 'three of four votes missed');
  assert.deepEqual(verdictOf().verdict, 'none');
});

test('in a draw, a vote for any of the winners is right', () => {
  const match = withWinners(playToTheEnd(makeMatch(3)), 'a', 'c');
  const vote = startVote(startTime, voteMs);
  castBallot(vote, 'a', 'c');
  castBallot(vote, 'b', 'a');
  castBallot(vote, 'c', 'b');
  assert.equal(countVotes(vote, match).verdict, 'right');
});

test('a forfeited player gets no line in the count', () => {
  const match = makeMatch(3);
  leaveMatch(match, 'b', startTime, first);
  playToTheEnd(match);
  const { counts } = countVotes(startVote(startTime, voteMs), match);
  assert.deepEqual(counts.map(({ playerId }) => playerId), ['a', 'c']);
});
