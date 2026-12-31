// The daily questions on the page, with a stand-in for the server.

import type { ClosedQuestion, Daily, DailyErrorCode } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createDailyStore } from '../src/daily/dailyStore.ts';
import { describeResult, describeWait, xpOfNewest } from '../src/daily/words.ts';

const character = (id: string) => ({ characterId: id, name: `Character ${id}`, anime: 'Test', imageUrl: 'https://example.com/a.png' });
const question = (number: number) => ({ number, attributeKey: 'speed', text: 'Who has more Speed?', characters: [character(`a${number}`), character(`b${number}`)] as [ReturnType<typeof character>, ReturnType<typeof character>] });
const closed = (number: number, isRight = true): ClosedQuestion => ({ ...question(number), chosenId: `a${number}`, isRight, feelsWrong: false });
const makeDaily = (changes: Partial<Daily> = {}): Daily => ({
  ...{ date: '2027-01-05', endsInMs: 3_600_000, count: 5, closed: [], open: null, xp: 0, newTitles: [] },
  level: { level: 1, rank: 'rookie', xp: 0, from: 0, to: 50 },
  ...changes,
});
const open = (number: number, remainingMs = 15_000) => ({ ...question(number), remainingMs });

const nextMoment = () => new Promise<void>((resolve) => setImmediate(resolve));
const answerWith = (daily: Daily) => ({ ok: true, data: { daily } });
const refuseWith = (code: DailyErrorCode) => ({ ok: false, error: { code, message: `The server says ${code}.` } });

/** The test plays the server: it answers each request when it wants to. */
function setUp(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sent: { path: string; body: unknown; answer: (reply: unknown) => Promise<void>; fail: () => Promise<void> }[] = [];
  const told: string[] = [];
  const store = createDailyStore({
    fetch: (async (address: string, options: RequestInit = {}) =>
      new Promise((resolve, reject) => {
        sent.push({
          path: address,
          body: options.body === undefined ? null : JSON.parse(String(options.body)),
          answer: (reply) => (resolve({ json: async () => reply } as Response), nextMoment()),
          fail: () => (reject(new TypeError('Failed to fetch')), nextMoment()),
        });
      })) as typeof fetch,
    now: () => 1_000,
    onXp: () => void told.push('xp'),
    onSignedOut: () => void told.push('signed out'),
  });
  return { store, sent, told, tick: (milliseconds: number) => (t.mock.timers.tick(milliseconds), nextMoment()) };
}

test('opening the page only looks, and each step names its day and its question', async (t) => {
  const { store, sent, told } = setUp(t);
  store.open();
  assert.deepEqual(sent.map(({ path, body }) => [path, body]), [['/api/daily', null]]);
  await sent[0]!.answer(answerWith(makeDaily()));
  assert.deepEqual([store.read().daily?.closed, store.read().receivedAt], [[], 1_000]);

  void store.actions.next();
  assert.deepEqual([sent[1]?.path, sent[1]?.body], ['/api/daily/next', { date: '2027-01-05', number: 1 }]);
  await sent[1]!.answer(answerWith(makeDaily({ open: open(1) })));
  const answered = store.actions.answer(1, 'a1');
  assert.deepEqual([sent[2]?.path, sent[2]?.body], ['/api/daily/answer', { date: '2027-01-05', number: 1, characterId: 'a1' }]);
  assert.deepEqual(told, []);
  await sent[2]!.answer(answerWith(makeDaily({ closed: [closed(1)], xp: 10 })));
  assert.deepEqual([await answered, told], [{ ok: true }, ['xp']], 'the profile asks for the new XP');
  void store.actions.flag(1, true);
  assert.deepEqual([sent[3]?.path, sent[3]?.body], ['/api/daily/feels-wrong', { date: '2027-01-05', number: 1, feelsWrong: true }]);
  void store.actions.next();
  assert.deepEqual(sent[4]?.body, { date: '2027-01-05', number: 2 });
});

test('a slow, older answer never brings an old question back', async (t) => {
  const { store, sent } = setUp(t);
  store.open();
  await sent[0]!.answer(answerWith(makeDaily({ open: open(1) })));
  void store.actions.answer(1, 'a1');
  store.wakeUp();
  await sent[1]!.answer(answerWith(makeDaily({ closed: [closed(1)] })));
  await sent[2]!.answer(answerWith(makeDaily({ open: open(1, 9_000) }))); // asked later, but worked out before
  assert.equal(store.read().daily?.closed.length, 1);
});

test('when the time is up, the page asks the server, which decides', async (t) => {
  const { store, sent, tick } = setUp(t);
  store.open();
  await sent[0]!.answer(answerWith(makeDaily({ open: open(1, 4_000) })));
  await tick(5_600);
  assert.equal(sent.length, 1, 'the server waits a moment longer than the page shows');
  await tick(200);
  assert.equal(sent.length, 2);
  await sent[1]!.fail();
  await tick(3_000);
  assert.equal(sent.length, 3, 'and it tries again');
  await sent[2]!.answer(answerWith(makeDaily({ closed: [{ ...closed(1, false), chosenId: null }] })));
  assert.equal(store.read().daily?.open, null);
  await tick(3_601_000);
  assert.equal(sent.length, 4, 'a new day has started');
});

test('midnight in the middle of a question brings the new day', async (t) => {
  const { store, sent } = setUp(t);
  store.open();
  await sent[0]!.answer(answerWith(makeDaily({ open: open(3), closed: [closed(1), closed(2)] })));
  const result = store.actions.answer(3, 'a3');
  await sent[1]!.answer(refuseWith('DAY_OVER'));
  assert.equal(sent[2]?.path, '/api/daily');
  await sent[2]!.answer(answerWith(makeDaily({ date: '2027-01-06' })));
  assert.deepEqual([(await result).ok, store.read().daily?.date, store.read().daily?.closed], [false, '2027-01-06', []]);
});

test('problems: no answer, a full limit, and a player who is signed out', async (t) => {
  const { store, sent, told } = setUp(t);
  store.open();
  await sent[0]!.answer(refuseWith('TRY_AGAIN'));
  assert.equal(store.read().problem, 'The server says TRY_AGAIN.');
  const again = store.actions.reload();
  assert.equal(store.read().problem, null);
  await sent[1]!.answer({ nonsense: true });
  await again;
  assert.equal(store.read().problem, 'The server didn’t answer. Try again.');
  void store.actions.reload();
  await sent[2]!.answer(answerWith(makeDaily({ open: open(1) })));
  const result = store.actions.answer(1, 'a1');
  await sent[3]!.fail();
  assert.deepEqual(await result, { ok: false, code: null, message: 'The server didn’t answer. Try again.' });
  assert.equal(store.read().daily?.open?.number, 1, 'the question stays, so the player can tap again');
  void store.actions.answer(1, 'a1');
  await sent[4]!.answer(refuseWith('NOT_SIGNED_IN'));
  assert.deepEqual(told, ['signed out']);
});

test('a closed page forgets everything and asks nothing more, also in a late answer', async (t) => {
  const { store, sent, tick } = setUp(t);
  store.open();
  await sent[0]!.answer(answerWith(makeDaily({ open: open(1) })));
  void store.actions.answer(1, 'a1');
  store.close();
  assert.equal(store.read().daily, null);
  store.open(); // maybe another player
  await sent[1]!.answer(answerWith(makeDaily({ closed: [closed(1)], xp: 10 })));
  assert.equal(store.read().daily, null, 'that answer was for the visit before');
  store.close();
  store.wakeUp();
  await tick(60_000);
  assert.equal(sent.length, 3);
});

test('the words', () => {
  const rules = { questions: 5, seconds: 15, xpPerRight: 10, xpForAll: 20 };
  const all = [1, 2, 3, 4, 5].map((number) => closed(number));
  assert.equal(xpOfNewest({ closed: all.slice(0, 2), count: 5 }, rules), 10);
  assert.equal(xpOfNewest({ closed: all, count: 5 }, rules), 30);
  assert.equal(xpOfNewest({ closed: [closed(1, false), ...all.slice(1)], count: 5 }, rules), 10);
  assert.equal(xpOfNewest({ closed: [closed(1, false)], count: 5 }, rules), 0);
  assert.equal(describeResult(closed(1), 30), 'Right. +30 XP');
  assert.equal(describeResult(closed(1), 0), 'Right.');
  assert.equal(describeResult(closed(1, false), 0), 'Wrong. No XP for this one.');
  assert.equal(describeResult({ ...closed(1, false), chosenId: null }, 0), 'Time’s up. That counts as wrong.');
  const waits = [1, 60_000, 61_000, 59 * 60_000, 60 * 60_000, 5.4 * 60 * 60_000, 24 * 60 * 60_000].map(describeWait);
  assert.deepEqual(waits, ['1 minute', '1 minute', '2 minutes', '59 minutes', '1 hour', '5 hours', '24 hours']);
});
