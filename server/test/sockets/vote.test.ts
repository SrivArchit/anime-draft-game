// The friends' vote with real connections. The harness checks every message for ratings,
// weights, token hashes, the deck, who voted for whom, and results while the vote is open.

import assert from 'node:assert/strict';
import { timing } from '../../src/config/game.ts';
import {
  codeOf,
  comeBack,
  done,
  drop,
  finishMatch,
  lastState,
  makeRoom,
  playAllPicks,
  sync,
  voteToTheEnd,
  type Player,
} from './players.ts';
import { socketTest, type World } from './socketTest.ts';

/** Starts a match with these players and makes every pick. The vote is then open. */
async function playToTheVote(world: World, ...names: [string, ...string[]]) {
  const table = await makeRoom(world, ...names);
  assert.deepEqual(await table.host.client.ask('start_game'), done);
  await playAllPicks(world, table.players);
  for (const player of table.players) assert.equal(lastState(player).status, 'voting');
  return table;
}

const voteFor = ({ client }: Player, { session }: Player) => client.ask('cast_vote', { choiceId: session.playerId });

async function flushAll(players: Player[]): Promise<void> {
  for (const { client } of players) if (client.isConnected()) await client.flush();
}

function openVote(player: Player) {
  const { vote } = lastState(player);
  assert.ok(vote?.isOpen, 'expected the vote to be open');
  return vote;
}

function closedVote(player: Player) {
  const { vote } = lastState(player);
  assert.ok(vote && !vote.isOpen, 'expected the vote to be over');
  return vote;
}

const idsOf = (...players: Player[]) => players.map(({ session }) => session.playerId);

socketTest('the vote holds the scores back, shows who voted but never for whom, and ends once everyone voted', async (world) => {
  const { players } = await playToTheVote(world, 'Archit', 'Rin', 'Sora');
  const [archit, rin, sora] = players as [Player, Player, Player];
  for (const player of players) {
    const { results, rematch } = lastState(player);
    assert.deepEqual([results, rematch], [null, null]);
    assert.deepEqual(openVote(player), { isOpen: true, remainingMs: timing.voteMs, votedIds: [] });
  }

  // Archit votes for Rin, and Rin for herself.
  assert.deepEqual(await voteFor(archit, rin), done);
  assert.deepEqual(await voteFor(rin, rin), done);
  await flushAll(players);
  for (const player of players) assert.deepEqual(openVote(player).votedIds, idsOf(archit, rin));

  // Archit changes his vote. The others still only see that he voted.
  assert.deepEqual(await voteFor(archit, sora), done);
  await flushAll(players);
  for (const player of players) assert.deepEqual(openVote(player).votedIds, idsOf(archit, rin));
  // The results page's requests wait for the vote.
  assert.equal(codeOf(await rin.client.ask('set_rematch_ready', { ready: true })), 'GAME_NOT_ACTIVE');
  assert.equal(codeOf(await rin.client.ask('flag_pick', { turnId: 1, direction: 'worse' })), 'NOT_ON_RESULTS');

  // Sora is the last one here to vote, which ends it at once.
  assert.deepEqual(await voteFor(sora, sora), done);
  await flushAll(players);
  const { results } = lastState(archit);
  assert.ok(results);
  const ballots = idsOf(sora, rin, sora); // Archit's, Rin's and Sora's
  const right = ballots.filter((id) => results.winnerIds.includes(id)).length;
  const verdict = right > ballots.length - right ? 'right' : right < ballots.length - right ? 'wrong' : 'split';
  for (const player of players) {
    const state = lastState(player);
    assert.equal(state.status, 'finished');
    assert.deepEqual(state.results, results, 'everyone gets the same results');
    assert.ok(state.rematch);
    assert.deepEqual(closedVote(player), {
      isOpen: false,
      counts: idsOf(archit, rin, sora).map((playerId, seat) => ({ playerId, votes: [0, 1, 2][seat] })),
      verdict,
    });
  }
  assert.equal(codeOf(await voteFor(rin, archit)), 'VOTE_CLOSED');
});

socketTest('the vote ends after 30 seconds, and nobody has to vote', async (world) => {
  const { players } = await playToTheVote(world, 'Archit', 'Rin');
  const [archit, rin] = players as [Player, Player];
  assert.deepEqual(await voteFor(archit, archit), done);
  world.clock.advance(timing.voteMs - 1);
  const waiting = await sync(rin);
  assert.deepEqual(waiting.vote, { isOpen: true, remainingMs: 1, votedIds: idsOf(archit) });

  world.clock.advance(1);
  await flushAll(players);
  assert.equal(lastState(rin).status, 'finished');
  assert.deepEqual(closedVote(rin).counts.map(({ votes }) => votes), [1, 0]);
  assert.equal(codeOf(await voteFor(rin, rin)), 'VOTE_CLOSED');
});

socketTest('nobody can forfeit in the vote: who leaves or drops keeps their result, and only who dropped is waited for', async (world) => {
  const { players } = await playToTheVote(world, 'Archit', 'Rin', 'Sora', 'Kai');
  const [archit, rin, sora, kai] = players as [Player, Player, Player, Player];
  assert.deepEqual(await sora.client.ask('leave_room'), done);
  await drop(world, kai);
  await flushAll([archit, rin]);
  const during = lastState(archit);
  assert.equal(during.status, 'voting');
  assert.deepEqual(
    during.players.map(({ status, connection, graceRemainingMs }) => [status, connection, graceRemainingMs]),
    [
      ['active', 'connected', null],
      ['active', 'connected', null],
      ['active', 'offline', null],
      ['active', 'reconnecting', timing.resultsSeatMs], // the 2 minutes of the results page start here
    ],
  );
  const notices = archit.client.notices().map(({ type, playerId }) => [type, playerId]);
  assert.deepEqual(notices.slice(-2), [
    ['player_left', sora.session.playerId],
    ['player_reconnecting', kai.session.playerId],
  ]);

  // The two who are here vote, even for those who are gone. Sora left and holds nothing up,
  // but Kai may still come back, so the vote stays open until its time is up.
  assert.deepEqual(await voteFor(archit, kai), done);
  assert.deepEqual(await voteFor(rin, sora), done);
  await flushAll([archit, rin]);
  assert.equal(lastState(archit).status, 'voting');
  assert.equal(lastState(archit).results, null);
  world.clock.advance(timing.voteMs);
  await flushAll([archit, rin]);
  const after = lastState(archit);
  assert.equal(after.status, 'finished');
  assert.equal(after.results?.ranking.filter(({ rank, score }) => rank !== null && score !== null).length, 4);

  // Kai comes back to the results just before the 2 minutes are up.
  world.clock.advance(timing.resultsSeatMs - timing.voteMs - 1);
  const back = await comeBack(world, kai.session);
  assert.equal(back.state.status, 'finished');
  assert.deepEqual(back.state.results, after.results);
  assert.deepEqual(back.state.vote, after.vote);
});

socketTest('a reload in the vote opens it again, with the time left and who voted', async (world) => {
  const { players } = await playToTheVote(world, 'Archit', 'Rin');
  const [archit, rin] = players as [Player, Player];
  assert.deepEqual(await voteFor(archit, rin), done);
  world.clock.advance(5_000);
  await drop(world, archit);
  const back = await comeBack(world, archit.session);
  assert.deepEqual([back.state.status, back.state.results], ['voting', null]);
  assert.deepEqual(back.state.vote, { isOpen: true, remainingMs: timing.voteMs - 5_000, votedIds: idsOf(archit) });

  // Archit changes his vote after the reload, then Rin votes.
  assert.deepEqual(await voteFor(back, back), done);
  assert.deepEqual(await voteFor(rin, back), done);
  await flushAll([back, rin]);
  assert.deepEqual(closedVote(back).counts.map(({ votes }) => votes), [2, 0]);
});

socketTest('only those still in the match vote, only for each other, and only in the vote', async (world) => {
  const { host, players } = await makeRoom(world, 'Archit', 'Rin', 'Kai');
  const [archit, rin, kai] = players as [Player, Player, Player];
  assert.deepEqual(await archit.client.ask('start_game'), done);
  assert.equal(codeOf(await voteFor(archit, rin)), 'VOTE_CLOSED', 'not during the match');
  assert.deepEqual(await kai.client.ask('leave_room'), done); // Kai forfeits
  await playAllPicks(world, [archit, rin]);
  assert.equal(lastState(host).status, 'voting');

  assert.equal(codeOf(await voteFor(archit, kai)), 'UNKNOWN_PLAYER', 'Kai forfeited');
  assert.equal(codeOf(await archit.client.ask('cast_vote', { choiceId: 'p_nobody0000' })), 'UNKNOWN_PLAYER');
  assert.equal(codeOf(await archit.client.ask('cast_vote', { choiceId: 'Rin' })), 'INVALID_PAYLOAD');
  assert.equal(codeOf(await archit.client.ask('cast_vote', { choiceId: rin.session.playerId, rating: 1 })), 'INVALID_PAYLOAD');
  assert.equal(codeOf(await archit.client.ask('cast_vote', {})), 'INVALID_PAYLOAD');
  assert.equal(codeOf(await kai.client.ask('cast_vote', { choiceId: archit.session.playerId })), 'NOT_IN_ROOM');
  assert.deepEqual(openVote(archit).votedIds, []);
});

socketTest('there is no vote after a walkover', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin');
  assert.deepEqual(await host.client.ask('start_game'), done);
  assert.deepEqual(await guests[0]?.client.ask('leave_room'), done);
  await host.client.flush();
  const state = lastState(host);
  assert.deepEqual([state.status, state.results?.endReason, state.vote], ['finished', 'walkover', null]);
  assert.ok(state.rematch);
  assert.equal(codeOf(await voteFor(host, host)), 'VOTE_CLOSED');
});

socketTest('every rematch has its own vote', async (world) => {
  const { host, players } = await finishMatch(world, 'Archit', 'Rin');
  for (const { client } of players) assert.deepEqual(await client.ask('set_rematch_ready', { ready: true }), done);
  assert.deepEqual(await host.client.ask('start_rematch'), done);
  await playAllPicks(world, players);
  for (const player of players) {
    const state = lastState(player);
    assert.deepEqual([state.status, state.matchNumber, state.results], ['voting', 2, null]);
    assert.deepEqual(openVote(player).votedIds, [], 'the first vote is over');
  }
  await voteToTheEnd(world, players);
  assert.deepEqual([lastState(host).status, closedVote(host).counts.map(({ votes }) => votes)], ['finished', [1, 1]]);
});
