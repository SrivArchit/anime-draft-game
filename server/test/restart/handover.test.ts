// An update at the host: the new server starts while the old one still runs. Both are real
// processes here, and share the files that stand in for the database.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { attributes, handover } from '../../src/config/game.ts';
import { hashToken, makeToken } from '../../src/rooms/identity.ts';
import { writeAccounts, readAccounts } from './fileAccounts.ts';
import { readMatches, type Faults } from './fileDatabase.ts';
import { makeFileHolder } from './fileHolder.ts';
import { everyoneLeft, everyoneReturned, firstOf, hasSession, kill, pick, setUp, timeLimit, voteAll, waitFor, type Page } from './restartTest.ts';

/** The same rules as in config/game.ts, but quicker. */
const quick = { beatMs: 100, staleMs: 1_500, askMs: 50, askedMs: 500, safeMs: 500, lookMs: 100, endAfterMs: 1_500 };
const on: Faults = { handover: quick };

const isServed = async (port: number) => (await fetch(`http://127.0.0.1:${port}/api/health`)).status === 200;

/** Everyone is still in the match, with the picks from before. */
function assertGoesOn(players: Page[], before: ReturnType<Page['state']>): void {
  for (const page of players) {
    const { players: seats, selections, turn, status } = page.state();
    assert.equal(status, 'in_progress');
    assert.deepEqual(selections, before.selections, 'every pick is still there, and none was made for anyone');
    assert.equal(turn?.playerId, before.turn?.playerId);
    for (const seat of seats) assert.equal(seat.status, 'active', `${seat.username} did not forfeit`);
  }
}

test('the real times: a crashed server is replaced within 10 seconds, and no save can outlive its claim', () => {
  assert.ok(handover.staleMs + handover.askMs < 10_000);
  assert.ok(handover.beatMs < handover.safeMs, 'in quiet times no save has to ask first');
  assert.ok(handover.askMs < handover.askedMs && handover.beatMs < handover.askedMs, 'no question is missed');
  assert.equal(handover.endAfterMs, 180_000);
});

test('an update: the match goes on where it was, and the old server stays up until the host stops it', timeLimit, async (t) => {
  const { start, openRouter, makeMatch } = await setUp(t);
  const old = await start(0, on);
  const router = await openRouter(old.port);
  const players = await makeMatch(router.port, 'Archit', 'Rin', 'Sora');
  for (let picks = 0; picks < 4; picks += 1) await pick(players);
  const before = firstOf(players).state();

  const next = await start(0, on); // returns once its port is open
  await everyoneLeft(players);
  const tries = players.map((page) => page.failedTries());
  // The host hasn't moved the traffic yet. The old server answers pages, but takes no player.
  await waitFor('everyone to be refused', () => players.every((page, index) => page.failedTries() > (tries[index] ?? 0) + 1));
  for (const page of players) assert.ok(hasSession(page));
  assert.ok(await isServed(old.port));

  router.moveTo(next.port);
  await everyoneReturned(players);
  assertGoesOn(players, before);

  // The old one must not end by itself: a new server is open. Then the host stops it.
  await wait(quick.endAfterMs + 500);
  assert.equal(old.child.exitCode, null);
  assert.ok(await isServed(old.port));
  old.child.send('stop');
  await waitFor('the old server to stop', () => old.child.exitCode !== null);
  assert.equal(old.child.exitCode, 0);

  // And the match can be finished, with exactly the picks that a match has.
  while (firstOf(players).state().status === 'in_progress') await pick(players);
  await voteAll(players);
  const { selections, players: seats } = firstOf(players).state();
  assert.equal(selections.length, seats.length * attributes.length);
  assert.equal(next.output().includes('could not'), false, next.output());
});

test('after a clean stop the next server starts at once', timeLimit, async (t) => {
  const { start } = await setUp(t);
  const slow = { handover: { ...quick, staleMs: 60_000 } };
  const old = await start(0, slow);
  old.child.send('stop');
  await waitFor('the old server to stop', () => old.child.exitCode !== null);
  const next = await start(0, slow); // would wait a minute if the old one counted as running
  assert.doesNotMatch(next.output(), /still holds the rooms/);
});

test('the old server crashes while it saves: the new one waits until it counts as crashed, and the match goes on', timeLimit, async (t) => {
  const { folder, launch, start, openRouter, makeMatch } = await setUp(t);
  // Each save takes a second and a half, so there is time to end the server in the middle of one.
  const old = await start(0, { ...on, saveDelayMs: 1_500 });
  const router = await openRouter(old.port);
  const players = await makeMatch(router.port, 'Archit', 'Rin');
  await waitFor('the first save', () => readMatches(folder).length === 1);
  await pick(players);
  const next = launch(0, on);
  await waitFor('the old server to be asked', () => old.output().includes('asks for the rooms'));
  await kill(old.child);
  assert.doesNotMatch(next.output(), /ready/);

  await waitFor('the new server to open', next.isOpen);
  const [saved] = readMatches(folder);
  router.moveTo(next.openPort());
  await everyoneReturned(players);
  // Like after any crash, only what was not saved yet is lost.
  assert.equal(firstOf(players).state().selections.length, saved?.selections.length);
  for (const { status } of firstOf(players).state().players) assert.equal(status, 'active');
  await pick(players);
});

test('the new server crashes after it got the rooms: the old one ends, and whoever starts next goes on', timeLimit, async (t) => {
  const { launch, start, openRouter, makeMatch } = await setUp(t);
  const old = await start(0, on);
  const router = await openRouter(old.port);
  const players = await makeMatch(router.port, 'Archit', 'Rin');
  for (let picks = 0; picks < 3; picks += 1) await pick(players);
  const before = firstOf(players).state();

  const broken = launch(0, { ...on, loadDelayMs: 60_000 });
  await waitFor('the old server to give the rooms up', () => old.output().includes('has no rooms any more'));
  await wait(200); // the new one is loading them now
  await kill(broken.child);
  assert.ok(await isServed(old.port), 'the old server still answers');

  // Nobody has the rooms now. The old server ends itself, so that the host starts it again.
  await waitFor('the old server to end', () => old.child.exitCode !== null);
  assert.equal(old.child.exitCode, 1);
  const next = await start(0, on);
  router.moveTo(next.port);
  await everyoneReturned(players);
  assertGoesOn(players, before);
});

test('a new server that crashes before it asks changes nothing', timeLimit, async (t) => {
  const { launch, start, openRouter, makeMatch } = await setUp(t);
  const old = await start(0, on);
  const router = await openRouter(old.port);
  const players = await makeMatch(router.port, 'Archit', 'Rin');
  const broken = launch(0, { ...on, failConnects: 1_000 });
  await waitFor('the new server to try', () => broken.output().includes('Loading failed'));
  await kill(broken.child);
  await wait(quick.askedMs);
  await pick(players);
  for (const page of players) assert.ok(page.socket.connected);
  assert.doesNotMatch(old.output(), /asks for the rooms/);
});

test('a server that was silent for too long loses the rooms, and writes nothing over the new one', timeLimit, async (t) => {
  const { folder, start, openRouter, makeMatch, untilSaved } = await setUp(t);
  const old = await start(0, on);
  const router = await openRouter(old.port);
  const players = await makeMatch(router.port, 'Archit', 'Rin');
  await pick(players);
  await untilSaved(players);
  // As if it had been frozen: another server has taken the rooms without asking.
  await makeFileHolder(folder, { ...quick, staleMs: -1_000 }).claim('another server');
  const [saved] = readMatches(folder);
  await everyoneLeft(players);
  await waitFor('the old server to notice', () => old.output().includes('has no rooms any more'));
  assert.deepEqual(readMatches(folder)[0], saved);
  for (const page of players) assert.ok(hasSession(page));
});

test('two new servers at once: only one gets the rooms at a time', timeLimit, async (t) => {
  const { folder } = await setUp(t);
  const stores = Array.from({ length: 5 }, () => makeFileHolder(folder, quick));
  const answers = await Promise.all(stores.map((store, index) => store.claim(`server ${index}`)));
  assert.equal(answers.filter(Boolean).length, 1);
});

test('nobody gets XP twice when an update comes just after the results', timeLimit, async (t) => {
  const { folder, start, openRouter, open, enterMatch } = await setUp(t);
  const names = ['Archit', 'Rin'];
  const tokens = names.map(() => makeToken());
  const time = new Date();
  writeAccounts(folder, {
    accounts: names.map((username) => ({ _id: `id-${username}`, username, usernameKey: username.toLowerCase(), password: null, recoveryHash: null, pictureId: null, createdAt: time })),
    signIns: names.map((username, index) => ({ _id: hashToken(tokens[index] ?? ''), accountId: `id-${username}`, startedAt: time, endsAt: new Date(time.getTime() + 60 * 60_000) })),
    ...{ xpEvents: [], dailies: [], questionStats: [], towerRuns: [] },
  });
  // The old server gives the XP, but the match still says that it is due when the new one loads it.
  const old = await start(0, { ...on, hasAccounts: true, settleDelayMs: 60_000 });
  const router = await openRouter(old.port);
  const players = await enterMatch(names.map((username, index) => ({ username, page: open(router.port, undefined, `anime-draft-local=${tokens[index]}`) })));
  while (firstOf(players).state().status === 'in_progress') await pick(players);
  await voteAll(players);
  await waitFor('the XP', () => readAccounts(folder).xpEvents.length === 2);
  const before = readAccounts(folder);
  assert.ok(before.accounts.every(({ xp = 0 }) => xp >= 20));
  assert.equal(readMatches(folder)[0]?.xpDue, true);

  const next = await start(0, { ...on, hasAccounts: true });
  router.moveTo(next.port);
  await waitFor('everyone to return', () => players.every((page) => hasSession(page) && page.socket.connected));
  await waitFor('the new server to go through it', () => readMatches(folder)[0]?.xpDue === false);
  const after = readAccounts(folder);
  assert.deepEqual(after.accounts, before.accounts);
  assert.deepEqual(after.xpEvents, before.xpEvents);
});
