// Giving out XP when things go wrong: matches that come twice or at the same moment, a
// database that is away, slow or fails halfway, accounts that are deleted, and a server that
// stops. Whatever happens, one match counts once for an account.

import type { TitleKey } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { setImmediate as nextTick } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import type { SavedAccount } from '../../src/persistence/accountStore.ts';
import type { XpStore } from '../../src/persistence/xpStore.ts';
import type { Badge } from '../../src/rooms/room.ts';
import type { XpNews } from '../../src/xp/news.ts';
import { createXpService } from '../../src/xp/xpService.ts';
import { makeMemoryAccounts } from '../restart/fileAccounts.ts';
import { makeFakeClock } from '../rooms/fakeClock.ts';
import { makeFinished, playerIdOf } from './finishedMatch.ts';

const accountOf = (name: string): SavedAccount => ({
  ...{ _id: name, username: name, usernameKey: name, password: null, recoveryHash: null, pictureId: null, createdAt: new Date(0) },
});

/** Named like the class that every MongoDB error is based on, and its text must never be logged. */
class MongoError extends Error {}

async function open(t: TestContext, names = ['rin', 'kai', 'mei']) {
  const logs: string[] = [];
  t.mock.method(console, 'error', (text: string) => void logs.push(text));
  const clock = makeFakeClock();
  clock.now = Date.parse('2027-01-05T12:00:05Z');
  const { store: accounts, xp, read, settled } = makeMemoryAccounts();
  for (const name of names) assert.equal(await accounts.create(accountOf(name)), 'created');

  const state = { isConnected: true, isStuck: false, deleted: new Set<string>() };
  /** For these accounts, this many requests fail: before anything is saved, or after it. */
  const failures = new Map<string, { times: number; isSaved: boolean }>();
  const store: XpStore = {
    ...xp,
    async give(key, decide) {
      if (state.isStuck) return new Promise(() => {});
      const failure = failures.get(key.accountId);
      if (!failure || failure.times === 0) return xp.give(key, decide);
      failure.times -= 1;
      if (failure.isSaved) await xp.give(key, decide);
      throw Object.assign(new MongoError('private text'), { name: 'MongoNetworkError' });
    },
  };

  const told: { gameId: string; name: string; news: XpNews }[] = [];
  const badges: [string, Badge][] = [];
  const done: string[] = [];
  const startService = () =>
    createXpService({
      ...{ store, now: () => clock.now, schedule: clock.schedule },
      isDatabaseConnected: () => state.isConnected,
      isDeleted: (id) => state.deleted.has(id),
      rooms: {
        tellXp: (gameId, playerId, news) => void told.push({ gameId, name: names.find((name) => playerIdOf(name) === playerId) ?? playerId, news }),
        updateBadge: (accountId, badge) => void badges.push([accountId, badge]),
        settleXp: (gameId) => void done.push(gameId),
      },
    });
  /** Lets everything run that doesn't wait for the clock. */
  const settle = async () => {
    for (let round = 0; round < 30; round += 1) await nextTick();
  };
  /** In small steps, so that the database can answer in between, as it does in real time. */
  const wait = async (milliseconds: number) => {
    for (let left = milliseconds; left > 0; left -= 500) {
      clock.advance(Math.min(left, 500));
      await settle();
    }
  };
  const xpOf = (name: string) => read().accounts.find(({ _id }) => _id === name)?.xp ?? 0;
  const newsFor = (name: string) => told.filter((item) => item.name === name).map(({ news }) => news);
  return { ...{ service: startService(), startService, clock, state, failures, told, badges, done, settled, logs, accounts, read, settle, wait, xpOf, newsFor } };
}

const rin = { name: 'rin', score: 70 };
const kai = { name: 'kai', score: 60 };
const mei = { name: 'mei', score: 50 };

test('everyone gets their XP, their news and their badge, and the match is settled', async (t) => {
  const world = await open(t);
  world.service.start(makeFinished([rin, kai], { winners: ['rin'] }));
  await world.settle();
  assert.deepEqual([world.xpOf('rin'), world.xpOf('kai')], [50, 20]);
  assert.deepEqual(world.newsFor('rin'), [{ status: 'added', gained: 50, reason: null, level: { level: 2, rank: 'rookie', xp: 50, from: 50, to: 150 }, newTitles: [] }]);
  assert.deepEqual(world.newsFor('kai').map(({ gained, level }) => [gained, level?.xp]), [[20, 20]]);
  assert.deepEqual(world.badges, [['rin', { rank: 'rookie', title: null }], ['kai', { rank: 'rookie', title: null }]]);
  assert.deepEqual([world.done, world.settled], [['g_1'], ['g_1']]);
  const [event] = world.read().xpEvents;
  assert.deepEqual(event, { _id: 'g_1:rin', accountId: 'rin', day: '2027-01-05', opponentIds: ['kai'], xp: 50, reason: null, newTitles: [], expiresAt: new Date('2027-02-04T12:00:05Z') });
  assert.equal(world.service.countWaiting(), 0);
  assert.deepEqual(world.clock.pending(), [], 'no timer is left');
});

test('the same match many times at once counts once', async (t) => {
  const world = await open(t);
  const match = makeFinished([rin, kai], { winners: ['rin'] });
  for (let times = 0; times < 20; times += 1) world.service.start(match);
  await world.settle();
  assert.deepEqual([world.xpOf('rin'), world.xpOf('kai'), world.read().xpEvents.length], [50, 20, 2]);
  assert.deepEqual(world.read().accounts[0]?.record, { normal: { matches: 1, wins: 1 } });
});

test('of several matches at once, only as many count as the day has left', async (t) => {
  const world = await open(t);
  for (let number = 1; number <= 14; number += 1) world.service.start(makeFinished([rin, kai], { id: `g_${number}`, winners: ['rin'] }));
  await world.settle();
  assert.deepEqual([world.xpOf('rin'), world.xpOf('kai')], [500, 200]);
  assert.deepEqual(world.newsFor('kai').slice(-4).map(({ gained, reason }) => [gained, reason]), Array.from({ length: 4 }, () => [0, 'too-many']));
  assert.deepEqual(world.read().accounts[0]?.record, { normal: { matches: 14, wins: 14 } });
  // Someone else is another opponent, and tomorrow starts at 0 again.
  world.service.start(makeFinished([rin, mei], { id: 'g_15', winners: ['rin'] }));
  world.service.start(makeFinished([rin, kai], { id: 'g_16', winners: ['rin'], endedAt: '2027-01-05T18:30:00Z' }));
  await world.settle();
  assert.equal(world.xpOf('rin'), 600);
});

test('while the database is away, players hear that it comes later, and it does', async (t) => {
  const world = await open(t);
  world.state.isConnected = false;
  world.service.start(makeFinished([rin, { ...kai, isGuest: true }, mei], { winners: ['rin'] }));
  await world.settle();
  const later = { status: 'later', gained: 0, reason: null, level: null, newTitles: [] };
  assert.deepEqual(world.told.map(({ name, news }) => [name, news]), [['rin', later], ['mei', later]]);
  await world.wait(60_000);
  assert.equal(world.told.length, 2, 'they hear it once');
  assert.equal(world.logs.length, 1, 'and so does the log');
  assert.equal(world.service.countWaiting(), 1);

  world.state.isConnected = true;
  await world.wait(30_000);
  assert.deepEqual([world.xpOf('rin'), world.xpOf('mei'), world.settled], [50, 20, ['g_1']]);
  assert.deepEqual(world.newsFor('rin').at(-1)?.gained, 50);
});

test('the reason is known at once, also when saving has to wait', async (t) => {
  const world = await open(t);
  world.state.isConnected = false;
  world.service.start(makeFinished([rin, { ...kai, isGuest: true }], { winners: ['rin'] }));
  await world.settle();
  assert.deepEqual(world.newsFor('rin'), [{ status: 'later', gained: 0, reason: 'no-opponent', level: null, newTitles: [] }]);
});

test('it tries again after 1, 2, 4, 8, 16 and then every 30 seconds', async (t) => {
  const world = await open(t);
  world.state.isConnected = false;
  world.service.start(makeFinished([rin, kai], { winners: ['rin'] }));
  await world.settle();
  const waits: number[] = [];
  for (let tries = 0; tries < 8; tries += 1) {
    const [next = 0] = world.clock.pending();
    waits.push(next);
    await world.wait(next);
  }
  assert.deepEqual(waits, [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
});

test('a failure halfway gives nobody twice, and nobody nothing', async (t) => {
  for (const isSaved of [false, true]) {
    for (const name of ['rin', 'kai', 'mei']) {
      const world = await open(t);
      world.failures.set(name, { times: 2, isSaved });
      world.service.start(makeFinished([rin, kai, mei], { winners: ['rin'] }));
      await world.settle();
      assert.deepEqual(world.settled, [], 'not settled while someone waits');
      await world.wait(1_000);
      await world.wait(2_000);
      assert.deepEqual([world.xpOf('rin'), world.xpOf('kai'), world.xpOf('mei')], [50, 20, 20], `${name} failed ${isSaved ? 'after' : 'before'} saving`);
      assert.deepEqual([world.read().xpEvents.length, world.settled], [3, ['g_1']]);
      // Those who had theirs before the failure don't hear that it comes later.
      const order = ['rin', 'kai', 'mei'];
      for (const other of order) assert.equal(world.newsFor(other).filter(({ status }) => status === 'later').length, order.indexOf(other) < order.indexOf(name) ? 0 : 1);
      for (const line of world.logs) assert.ok(!line.includes('private text'), 'the log quotes the database');
    }
  }
});

test('a request that never ends counts as failed, and holds up no other match for long', async (t) => {
  const world = await open(t);
  world.state.isStuck = true;
  world.service.start(makeFinished([rin, kai], { winners: ['rin'] }));
  world.service.start(makeFinished([rin, mei], { id: 'g_2', winners: ['mei'] }));
  await world.settle();
  world.state.isStuck = false;
  await world.wait(5_000);
  assert.deepEqual(world.settled, ['g_2'], 'the next match went on');
  await world.wait(1_000);
  assert.deepEqual([world.xpOf('rin'), world.xpOf('kai'), world.xpOf('mei')], [70, 20, 50]);
});

test('a deleted account gets nothing, and its ID isn’t saved with anyone else’s XP', async (t) => {
  const world = await open(t);
  world.state.deleted.add('kai');
  await world.accounts.remove('kai');
  world.service.start(makeFinished([rin, kai, mei], { winners: ['rin'] }));
  await world.settle();
  assert.deepEqual([world.xpOf('rin'), world.xpOf('mei')], [50, 20], 'the others had an opponent, and keep their XP');
  assert.deepEqual(world.read().xpEvents.map(({ accountId, opponentIds }) => [accountId, opponentIds]), [['rin', ['mei']], ['mei', ['rin']]]);
  assert.ok(!JSON.stringify(world.read()).includes('kai'));
  assert.deepEqual(world.newsFor('kai'), []);
  assert.deepEqual(world.settled, ['g_1']);
});

test('someone who left hears nothing, but the match is in their list', async (t) => {
  const world = await open(t);
  world.service.start(makeFinished([{ name: 'rin', picks: 6 }, { name: 'kai', picks: 5, hasLeft: true }], { endReason: 'walkover', winners: ['rin'] }));
  await world.settle();
  assert.deepEqual(world.told.map(({ name }) => name), ['rin']);
  assert.deepEqual(world.read().accounts[1]?.record, { normal: { matches: 1, wins: 0 } });
});

test('a title is news once, and shows by the name only after the player chose it', async (t) => {
  const world = await open(t);
  const close = [{ ...rin, score: 60.5 }, kai];
  world.service.start(makeFinished(close, { winners: ['rin'] }));
  world.service.start(makeFinished(close, { id: 'g_2', winners: ['rin'] }));
  await world.settle();
  assert.deepEqual(world.newsFor('rin').map(({ newTitles }) => newTitles), [['by-a-hair'], []]);
  assert.deepEqual(world.badges.filter(([name]) => name === 'rin').map(([, badge]) => badge.title), [null, null]);
  assert.equal(await world.accounts.setTitle('rin', 'no-mercy'), false, 'not earned');
  assert.equal(await world.accounts.setTitle('rin', 'by-a-hair'), true);
  world.service.start(makeFinished([rin, kai], { id: 'g_3', winners: ['rin'] }));
  await world.settle();
  assert.deepEqual(world.badges.filter(([name]) => name === 'rin').at(-1), ['rin', { rank: 'rookie', title: 'by-a-hair' }]);
});

test('a title from a newer version of the game is never sent', async (t) => {
  const world = await open(t);
  const [account] = world.read().accounts;
  assert.ok(account);
  const unknown = 'time-traveller' as TitleKey;
  Object.assign(account, { titles: [unknown], title: unknown });
  world.service.start(makeFinished([rin, kai], { winners: ['rin'] }));
  await world.settle();
  assert.deepEqual(world.badges[0], ['rin', { rank: 'rookie', title: null }]);
  assert.deepEqual(world.read().accounts[0]?.titles, [unknown], 'but it stays saved');
});

test('a server that stops leaves the rest due, and starts nothing new', async (t) => {
  const world = await open(t);
  const matches = ['g_1', 'g_2', 'g_3'].map((id) => makeFinished([rin, kai], { id, winners: ['rin'] }));
  const [first, second, third] = matches;
  assert.ok(first && second && third);
  world.state.isConnected = false;
  world.service.start(first);
  await world.settle();
  world.state.isConnected = true;
  world.service.start(second); // its first request is on its way when the server stops
  await world.service.stop();
  world.service.start(third);
  await world.wait(120_000);
  assert.deepEqual([world.settled, world.badges], [[], []], 'and no room changes while the server saves them');
  assert.deepEqual(world.clock.pending(), [], 'no timer is left');
  assert.equal(world.xpOf('rin'), 50, 'the second match had begun');

  // The next server finds all three, and that one still counts once.
  world.service = world.startService();
  for (const match of matches) world.service.start(match);
  await world.settle();
  assert.deepEqual([world.xpOf('rin'), world.xpOf('kai'), world.settled], [150, 60, ['g_1', 'g_2', 'g_3']]);
});
