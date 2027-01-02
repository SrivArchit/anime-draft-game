// The Tower on the page, with a stand-in for the server and for the browser's storage.

import type { Tower, TowerErrorCode, TowerFight, TowerRun } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { towerGrowth } from '../src/scene/moon.ts';
import { askAgainMs, createTowerStore, keepAskingMs, sayWakingAfterMs } from '../src/tower/towerStore.ts';
import { describeCleared, describeFighters, describePrize, nameFighters } from '../src/tower/words.ts';

const character = (id: string, name = `Character ${id}`) => ({ characterId: id, name, title: '', anime: 'Test', imageUrl: 'https://example.com/a.png' });
const attributes = [{ key: 'speed', name: 'Speed', description: '' }, { key: 'brain', name: 'Brain', description: '' }];
const level = { level: 1, rank: 'rookie' as const, xp: 0, from: 0, to: 50 };
const firstRun = 'a'.repeat(16);

const fight = (floor: number, changes: Partial<TowerFight> = {}): TowerFight => ({
  ...{ floor, opponent: [character('o')], isWon: true, points: { you: 2, tower: 0 }, decidedBy: 'points', prizeKey: 'speed', prize: 'taken' },
  rounds: attributes.map(({ key }) => ({ attributeKey: key, own: character(`own-${key}`), other: character('o'), wonBy: 'you', label: 'high' })),
  ...changes,
});
/** A climb in front of a floor, after this many won fights. */
const climb = (floorsCleared: number, changes: Partial<TowerRun> = {}): TowerRun => ({
  ...{ runId: firstRun, step: 2 + floorsCleared, phase: 'choose', attributes, card: null, floor: floorsCleared + 1, floorsCleared },
  build: attributes.map(({ key }) => ({ attributeKey: key, character: character(`own-${key}`) })),
  ...{ opponents: [[character('x')]], nextBoss: { floor: 4, characters: [character('b')] }, hasPrize: true, end: null, xp: 0, newTitles: [] },
  lastFight: floorsCleared > 0 ? fight(floorsCleared) : null,
  ...changes,
});
const makeTower = (run: TowerRun | null, account: Tower['account'] = null): Tower => ({ run, floors: Array.from({ length: 10 }, (_, index) => ({ isBoss: [3, 6, 9].includes(index), fighters: 1 })), lookMs: 800, resultMs: 800, account });

const nextMoment = () => new Promise<void>((resolve) => setImmediate(resolve));
const answerWith = (run: TowerRun | null, account: Tower['account'] = null) => ({ ok: true, data: { tower: makeTower(run, account) } });
const refuseWith = (code: TowerErrorCode) => ({ ok: false, error: { code, message: `The server says ${code}.` } });

/** The test plays the server: it answers each request when it wants to. */
function setUp(t: TestContext, saved = new Map<string, string>()) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sent: { path: string; body: unknown; token: string | undefined; answer: (reply: unknown) => Promise<void>; fail: () => Promise<void> }[] = [];
  const told: string[] = [];
  const store = createTowerStore({
    storage: { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => void saved.set(key, value) },
    fetch: (async (path: string, options: RequestInit = {}) =>
      new Promise((resolve, reject) => {
        sent.push({
          path,
          body: options.body === undefined ? null : JSON.parse(String(options.body)),
          token: (options.headers as Record<string, string>)['x-tower-token'],
          answer: (reply) => (resolve({ json: async () => reply } as Response), nextMoment()),
          fail: () => (reject(new TypeError('Failed to fetch')), nextMoment()),
        });
      })) as typeof fetch,
    now: () => Date.now(),
    onXp: () => void told.push('xp'),
    onSignedOut: () => void told.push('signed out'),
  });
  return { store, sent, told, saved, tick: async (milliseconds: number) => (t.mock.timers.tick(milliseconds), nextMoment()) };
}
/** Opens the page with this climb. */
async function openWith(t: TestContext, run: TowerRun | null, name: string | null = null, account: Tower['account'] = null) {
  const all = setUp(t);
  all.store.open(name);
  await nextMoment();
  await all.sent[0]!.answer(answerWith(run, account));
  return all;
}

test('opening the page only looks, and every move names its climb and its step', async (t) => {
  const { store, sent } = await openWith(t, null);
  assert.deepEqual([sent[0]!.path, sent[0]!.body], ['/api/tower', null]);
  void store.actions.start();
  await nextMoment();
  assert.deepEqual([sent[1]!.path, sent[1]!.body], ['/api/tower/start', { replaces: null }]);
  await sent[1]!.answer(answerWith(climb(0, { step: 0, phase: 'draft', build: [], opponents: [], card: character('c') })));

  void store.actions.place('speed');
  await nextMoment();
  assert.deepEqual([sent[2]!.path, sent[2]!.body], ['/api/tower/place', { runId: firstRun, step: 0, attributeKey: 'speed' }]);
  await sent[2]!.answer(answerWith(climb(0)));
  void store.actions.fight(0, 'speed');
  await nextMoment();
  assert.deepEqual([sent[3]!.path, sent[3]!.body], ['/api/tower/fight', { runId: firstRun, step: 2, opponent: 0, prizeKey: 'speed' }]);
  await sent[3]!.answer(answerWith(climb(1)));
  void store.actions.giveUp();
  await nextMoment();
  assert.deepEqual([sent[4]!.path, sent[4]!.body], ['/api/tower/give-up', { runId: firstRun, step: 3 }]);
  await sent[4]!.answer(answerWith(climb(1, { step: 4, phase: 'over', end: 'given-up', opponents: [], nextBoss: null, hasPrize: false })));
  void store.actions.start();
  await nextMoment();
  assert.deepEqual(sent[5]!.body, { replaces: firstRun }, 'a new climb names the one it replaces');
});

test('a guest keeps one key and the record in the browser, and an account sends no key', async (t) => {
  const { store, sent, saved } = await openWith(t, climb(3));
  const token = sent[0]!.token!;
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(store.read().record.bestFloor, 3);
  assert.equal(store.read().record.runs, 1);
  store.close();
  store.open(null);
  await nextMoment();
  assert.equal(sent[1]!.token, token);
  await sent[1]!.answer(answerWith(climb(3)));
  assert.equal(store.read().record.runs, 1, 'a reload counts no climb twice');
  void store.actions.reload();
  await nextMoment();
  await sent[2]!.answer(answerWith(climb(1, { runId: 'b'.repeat(16) })));
  assert.deepEqual([store.read().record.bestFloor, store.read().record.runs], [3, 2]);
  assert.ok(![...sent].some(({ path, body }) => `${path}${JSON.stringify(body)}`.includes(token)), 'never in an address or a body');

  const before = new Map(saved);
  store.close();
  store.open('Archit');
  await nextMoment();
  assert.equal(sent[3]!.token, undefined);
  await sent[3]!.answer(answerWith(climb(7), { bestFloor: 9, runs: 12, level }));
  assert.deepEqual(store.read().record, { bestFloor: 9, runs: 12, level });
  assert.deepEqual(saved, before, 'the guest’s record stays as it was');
});

test('without storage a guest can still climb until the page closes', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tokens: (string | undefined)[] = [];
  const store = createTowerStore({
    storage: { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } },
    fetch: (async (_path: string, { headers }: RequestInit) => (tokens.push((headers as Record<string, string>)['x-tower-token']), { json: async () => answerWith(climb(2)) })) as unknown as typeof fetch,
    ...{ now: () => 0, onXp: () => {}, onSignedOut: () => {} },
  });
  store.open(null);
  await nextMoment();
  await store.actions.place('speed');
  assert.equal(store.read().record.bestFloor, 2);
  assert.equal(new Set(tokens).size, 1);
});

test('while the server sleeps, the page repeats the same move by itself and loses nothing', async (t) => {
  const { store, sent, tick } = await openWith(t, climb(0));
  const result = store.actions.fight(0, 'speed');
  await nextMoment();
  await tick(sayWakingAfterMs - 1);
  assert.equal(store.read().isWaking, false);
  await tick(1);
  assert.equal(store.read().isWaking, true, 'a slow answer is enough to say so');
  for (let index = 1; index <= 3; index += 1) {
    await (index === 2 ? sent[index]!.answer('<html>The host is waking up</html>') : sent[index]!.fail());
    await tick(askAgainMs);
    assert.deepEqual(sent[index + 1]!.body, sent[1]!.body);
  }
  await sent[4]!.answer(answerWith(climb(1)));
  assert.deepEqual(await result, { ok: true });
  assert.deepEqual([store.read().isWaking, store.read().isFighting], [false, true]);
});

test('after 90 seconds without an answer the page stops asking, and the player can try again', async (t) => {
  const { store, sent, tick } = setUp(t);
  store.open(null);
  await nextMoment();
  for (let passed = 0; passed < keepAskingMs; passed += askAgainMs) {
    await sent.at(-1)!.fail();
    await tick(askAgainMs);
  }
  const asked = sent.length;
  await tick(keepAskingMs);
  assert.equal(sent.length, asked);
  assert.ok(asked <= keepAskingMs / askAgainMs, `${asked} requests`);
  assert.equal(store.read().problem, 'The server didn’t answer. Try again.');
  assert.equal(store.read().isWaking, false);
  void store.actions.reload();
  await nextMoment();
  assert.equal(store.read().problem, null);
  await sent.at(-1)!.answer(answerWith(null));
  assert.ok(store.read().tower);
});

test('when our own server says that something is wrong, the page doesn’t repeat it', async (t) => {
  const { store, sent, told, tick } = await openWith(t, climb(0));
  const result = store.actions.fight(0, 'speed');
  await nextMoment();
  await sent[1]!.answer(refuseWith('TRY_AGAIN'));
  assert.deepEqual(await result, { ok: false, code: 'TRY_AGAIN', message: 'The server says TRY_AGAIN.' });
  await tick(keepAskingMs);
  assert.equal(sent.length, 2);
  assert.equal(store.read().tower?.run?.step, 2, 'the floor stays on the page');
  void store.actions.fight(0, 'speed');
  await nextMoment();
  await sent[2]!.answer(refuseWith('INVALID_REQUEST')); // the page was behind
  assert.equal(sent[3]!.path, '/api/tower');
  await sent[3]!.answer(answerWith(climb(1)));
  assert.equal(store.read().isFighting, false, 'a fight from another tab isn’t played here');
  void store.actions.giveUp();
  await nextMoment();
  await sent[4]!.answer(refuseWith('NOT_SIGNED_IN'));
  assert.deepEqual(told, ['signed out']);
});

test('only a fight that this page sent is played, and a cleared floor shows until the player goes on', async (t) => {
  const { store, sent, saved } = await openWith(t, climb(0));
  void store.actions.fight(0, 'speed');
  store.wakeUp(); // in the middle of it
  await nextMoment();
  await sent[1]!.answer(answerWith(climb(1)));
  assert.deepEqual([store.read().isFighting, store.read().hasMovedOn], [true, false]);
  await sent[2]!.answer(answerWith(climb(1)));
  assert.equal(store.read().isFighting, true, 'the same news doesn’t stop the fight');
  store.actions.endFight();
  assert.deepEqual([store.read().isFighting, store.read().justFought], [false, true]);

  // A reload before "To floor 2" shows the cleared floor again, and after it floor 2.
  for (const hasMovedOn of [false, true]) {
    store.close();
    store.open(null);
    await nextMoment();
    await sent.at(-1)!.answer(answerWith(climb(1)));
    assert.deepEqual([store.read().isFighting, store.read().justFought, store.read().hasMovedOn], [false, false, hasMovedOn]);
    store.actions.goOn();
  }
  assert.equal(saved.get('anime-draft-tower-seen'), `${firstRun} 1`);
});

test('the profile asks for new XP after a won floor, and not after a reload', async (t) => {
  const account = { bestFloor: 1, runs: 1, level };
  const { store, sent, told } = await openWith(t, climb(1, { xp: 5 }), 'Archit', account);
  assert.deepEqual(told, []);
  void store.actions.fight(0, 'speed');
  await nextMoment();
  await sent[1]!.answer(answerWith(climb(2, { xp: 10 }), { ...account, bestFloor: 2 }));
  assert.deepEqual(told, ['xp']);
});

test('a closed page forgets everything, also in a late answer', async (t) => {
  const { store, sent, tick } = await openWith(t, climb(0));
  void store.actions.fight(0, 'speed');
  await nextMoment();
  store.close();
  assert.equal(store.read().tower, null);
  store.open('Archit'); // another player
  await nextMoment();
  await sent[1]!.answer(answerWith(climb(1)));
  assert.equal(store.read().tower, null, 'that answer was for the visit before');
  store.close();
  store.wakeUp();
  await sent[2]!.fail();
  await tick(keepAskingMs);
  assert.equal(sent.length, 3);
});

test('the words', () => {
  assert.equal(describeFighters([character('a', 'Goku'), character('b', 'Light Yagami')]), 'Goku × Light Yagami');
  const many = ['Goku', 'Light Yagami', 'Rin', 'Kabir'].map((name) => character(name, name));
  assert.deepEqual([3, 4].map((count) => describeFighters(many.slice(0, count))), ['Goku × Light Yagami × Rin', 'Goku and 3 more']);
  assert.equal(nameFighters(many), 'Goku, Light Yagami, Rin, Kabir');
  assert.deepEqual([0, 1, 4].map(describeCleared), ['No floors cleared', '1 floor cleared', '4 floors cleared']);
  const own = fight(1, { prize: 'own-was-better' });
  assert.notEqual(describePrize(own, attributes), describePrize(fight(1, { prize: 'equal' }), attributes));
  assert.match(describePrize(fight(1, { prize: 'equal' }), attributes) ?? '', /equal/);
});

test('the moon grows with every floor, up to its full size at the top', () => {
  const sizes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((floor) => towerGrowth(floor, 10));
  assert.equal(sizes.at(-1), 1);
  for (const [index, size] of sizes.slice(1).entries()) assert.ok(size > sizes[index]!, `floor ${index + 2}`);
});
