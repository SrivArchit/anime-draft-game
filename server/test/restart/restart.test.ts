import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startServer } from '../../src/startServer.ts';
import { makeFileDatabase, readMatches } from './fileDatabase.ts';
import type { Page } from './restartTest.ts';
import { everyoneLeft, everyoneReturned, firstOf, hasSession, kill, pick, setUp, timeLimit, voteAll, waitFor } from './restartTest.ts';

/** Who has voted, while the vote is open. */
function votedIds(page: Page): string[] | null {
  const { vote } = page.state();
  return vote?.isOpen ? vote.votedIds : null;
}

test('a restart during the vote keeps the votes, and the results come after it', timeLimit, async (t) => {
  const { start, makeMatch, untilSaved } = await setUp(t);
  const first = await start();
  const players = await makeMatch(first.port, 'Archit', 'Rin');
  const [archit, rin] = players as [Page, Page];
  while (archit.state().status === 'in_progress') await pick(players);
  assert.equal(archit.state().status, 'voting');
  assert.equal(archit.state().results, null);

  // Archit votes for Rin, then the server dies.
  const architId = archit.session().playerId;
  const rinId = rin.session().playerId;
  assert.deepEqual(await archit.ask('cast_vote', { choiceId: rinId }), { ok: true, data: {} });
  await waitFor('both to see that Archit voted', () => players.every((page) => votedIds(page)?.length === 1));
  const before = archit.state();
  await untilSaved(players);
  await kill(first.child);
  await everyoneLeft(players);

  await start(first.port);
  await waitFor('both players to return', () =>
    players.every((page) => hasSession(page) && page.socket.connected && page.state().version > before.version),
  );
  // After a restart the vote waits for everyone, whoever is back first. Rin hasn't voted yet.
  for (const page of players) {
    assert.equal(page.state().status, 'voting');
    assert.equal(page.state().results, null);
    assert.deepEqual(votedIds(page), [architId], 'the vote from before the restart is still there');
  }
  await voteAll([rin]);
  await waitFor('the results', () => players.every((page) => page.state().status === 'finished'));
  for (const page of players) {
    const { vote, results, selections } = page.state();
    assert.equal(results?.endReason, 'completed');
    assert.deepEqual(selections, before.selections);
    assert.ok(vote && !vote.isOpen);
    const votesFor = (playerId: string) => vote.counts.find((count) => count.playerId === playerId)?.votes;
    assert.equal(votesFor(rinId), 2, 'Archit’s vote from before the restart counts');
    assert.equal(votesFor(architId), 0);
  }
});

test('a restart right after the vote keeps the results', timeLimit, async (t) => {
  const { start, makeMatch, untilSaved } = await setUp(t);
  const first = await start();
  const players = await makeMatch(first.port, 'Archit', 'Rin');
  while (firstOf(players).state().status === 'in_progress') await pick(players);
  await voteAll(players);
  const before = firstOf(players).state();
  assert.equal(before.results?.endReason, 'completed');
  await untilSaved(players);
  await kill(first.child);
  await everyoneLeft(players);

  await start(first.port);
  await waitFor('both players to return', () => players.every((page) => hasSession(page) && page.state().version > before.version));
  for (const page of players) {
    assert.deepEqual(page.state().results, before.results);
    assert.deepEqual(page.state().vote, before.vote);
    assert.deepEqual(page.state().selections, before.selections);
    assert.deepEqual(page.endings, []);
  }
});

// --- A clean shutdown ---------------------------------------------------------

// Windows ends a process at once on SIGTERM, so this calls the function that the
// signal would call.
test('a clean shutdown saves the newest state and starts no countdown', timeLimit, async (t) => {
  const { folder, makeMatch } = await setUp(t);
  const database = makeFileDatabase(folder, { saveDelayMs: 200 });
  const first = await startServer({ host: '127.0.0.1', port: 0, database, trustedProxies: null });
  const players = await makeMatch(first.port, 'Archit', 'Rin');
  await pick(players);
  await pick(players);
  const before = firstOf(players).state();
  assert.ok((readMatches(folder)[0]?.version ?? 0) < before.version, 'expected the last save to be unfinished');

  await first.shutDown();
  const [saved] = readMatches(folder);
  assert.equal(saved?.version, before.version, 'the stored match must be the last one that players saw');
  assert.equal(saved?.selections.length, 2);
  await assert.rejects(fetch(`http://127.0.0.1:${first.port}/api/health`), 'the port must be closed');

  const second = await startServer({ host: '127.0.0.1', port: first.port, database, trustedProxies: null });
  t.after(second.shutDown);
  assert.equal(second.matchCount, 1);
  await waitFor('both players to return', () => players.every((page) => hasSession(page) && page.state().version > before.version));
  await everyoneReturned(players);
  for (const page of players) {
    assert.deepEqual(page.endings, []);
    assert.deepEqual(page.state().selections, before.selections);
    assert.deepEqual(page.state().turn?.character, before.turn?.character);
  }
});
