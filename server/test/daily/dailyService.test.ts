// The daily questions with a clock that the test moves: the 15 seconds, midnight, two tabs, a
// database that fails, and above all that nothing says the right answer before the player has.

import { dailySchema, type Daily } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { attributes, dailySettings } from '../../src/config/game.ts';
import { createDailyService, type DailyResult } from '../../src/daily/dailyService.ts';
import type { SavedAccount } from '../../src/persistence/accountStore.ts';
import type { DailyStore } from '../../src/persistence/dailyStore.ts';
import type { Badge } from '../../src/rooms/room.ts';
import { makeMemoryAccounts } from '../restart/fileAccounts.ts';
import { makeFakeClock } from '../rooms/fakeClock.ts';

const catalogue = {
  categories: [],
  characters: Array.from({ length: 60 }, (_, index) => ({
    ...{ slug: `c-${index}`, name: `Character ${index}`, title: 'The Tester', anime: 'Test', categoryKey: 'test', imageUrl: 'https://example.com/a.png', ratingVersion: 1 },
    ratings: Object.fromEntries(attributes.map(({ key }, column) => [key, (index * 17 + column * 29) % 101])),
  })),
};
const accountOf = (name: string, more: Partial<SavedAccount> = {}): SavedAccount => ({
  ...{ _id: `id-of-${name}`, username: name, usernameKey: name, password: null, recoveryHash: null, pictureId: null, createdAt: new Date(0) },
  ...more,
});
const from = '198.51.100.7';
const noon = Date.parse('2027-01-05T06:30:00Z'); // 12:00 in India
const date = '2027-01-05';
/** Named like the class that every MongoDB error is based on, and its text must never be logged. */
class MongoError extends Error {}

/** The whole time that a player has, with what the page never shows. */
const limitMs = dailySettings.seconds * 1_000 + dailySettings.bufferMs;

async function open(t: TestContext, accounts: SavedAccount[] = [accountOf('rin')]) {
  const logs: string[] = [];
  t.mock.method(console, 'error', (...parts: unknown[]) => void logs.push(parts.map(String).join(' ')));
  const clock = makeFakeClock();
  clock.now = noon;
  const memory = makeMemoryAccounts();
  for (const account of accounts) assert.equal(await memory.store.create(account), 'created');
  const state = { isConnected: true, isAllowed: true, deleted: new Set<string>() };
  const store: DailyStore = { ...memory.daily };
  const badges: [string, Badge][] = [];
  const service = createDailyService({
    ...{ store, catalogue, now: () => clock.now, schedule: clock.schedule, randomInt: (max) => randomInt(max) },
    accounts: { allowRequest: () => state.isAllowed, findSignedIn: async (token) => memory.store.find(`id-of-${token}`), isDeleted: (id) => state.deleted.has(id) },
    isDatabaseConnected: () => state.isConnected,
    updateBadge: (id, badge) => void badges.push([id, badge]),
  });

  /** Every reply passes the schema that the page uses too. */
  const see = (result: DailyResult): Daily => {
    assert.ok(result.ok, `refused with ${result.ok ? '' : result.code}`);
    return dailySchema.parse(result.daily);
  };
  const player = (name: string, day = date) => ({
    read: async () => see(await service.read(from, name)),
    next: async (number: number) => see(await service.next(from, name, { date: day, number })),
    answer: async (number: number, characterId: string) => see(await service.answer(from, name, { date: day, number, characterId })),
    flag: async (number: number, feelsWrong = true) => see(await service.feelsWrong(from, name, { date: day, number, feelsWrong })),
    saved: () => memory.read().dailies.find(({ _id }) => _id === `${day}:id-of-${name}`)!,
    /** The right one or the other one, from the database, as no player can. */
    pick(number: number, isRight: boolean): string {
      const { characters, answerId } = this.saved().questions[number - 1]!;
      return characters.map(({ characterId }) => characterId).find((id) => (id === answerId) === isRight)!;
    },
    async play(rights: boolean[]): Promise<Daily> {
      let daily = await this.read();
      for (const [index, isRight] of rights.entries()) {
        await this.next(index + 1);
        daily = await this.answer(index + 1, this.pick(index + 1, isRight));
      }
      return daily;
    },
  });
  const account = (name = 'rin') => memory.read().accounts.find(({ username }) => username === name)!;
  return { ...{ service, clock, state, store, memory, badges, logs, player, account } };
}

test('five questions, one at a time: 10 XP for each right answer and 20 more for all of them', async (t) => {
  const { player, account, badges, memory } = await open(t);
  const rin = player('rin');
  const before = await rin.read();
  assert.deepEqual([before.closed, before.open, before.xp, before.count, before.date], [[], null, 0, 5, date]);
  assert.equal(memory.read().dailies.length, 0, 'looking saves nothing');
  assert.equal(before.endsInMs, 12 * 60 * 60_000);

  const first = await rin.next(1);
  assert.deepEqual([first.open?.number, first.open?.remainingMs, first.closed.length], [1, 15_000, 0]);
  const done = await rin.play([true, true, true, true, true]);
  assert.deepEqual([done.xp, done.closed.map(({ isRight }) => isRight), done.open], [70, [true, true, true, true, true], null]);
  assert.deepEqual([account().xp, account().titleCounts], [70, { 'big-brain': 1 }]);
  assert.deepEqual([done.level.xp, done.level.level], [70, 2]);
  assert.deepEqual(badges.at(-1), ['id-of-rin', { rank: 'rookie', title: null }]);
  assert.deepEqual(await rin.next(6), await rin.read(), 'there is no sixth');
});

test('a wrong answer gives nothing, and then there is no bonus', async (t) => {
  const { player, account } = await open(t);
  const daily = await player('rin').play([true, false, true, true, true]);
  assert.deepEqual([daily.xp, account().xp, account().titleCounts], [40, 40, {}]);
  assert.equal(daily.closed[1]?.isRight, false);
});

test('every message before an answer is the same, whichever answer is right', async (t) => {
  const { player, memory, service } = await open(t);
  const rin = player('rin');
  await rin.next(1);
  const saved = memory.read().dailies[0]!;
  const original = structuredClone(saved);
  /** All that a player can get about question 1 to 5 before answering it, for these right answers. */
  async function seeEverything(isSwapped: boolean): Promise<string> {
    const seen: unknown[] = [];
    for (let number = 1; number <= 5; number += 1) {
      Object.assign(saved, structuredClone(original));
      saved.questions.forEach((question, index) => {
        // Those before it were answered the same way in both, so only the ones to come differ.
        if (index + 1 < number) Object.assign(question, { openedAt: new Date(noon), closedAt: new Date(noon), chosenId: question.answerId });
        else if (index + 1 > number) Object.assign(question, { openedAt: null });
        else Object.assign(question, { openedAt: new Date(noon) });
        if (isSwapped && index + 1 >= number) question.answerId = question.characters.find(({ characterId }) => characterId !== question.answerId)!.characterId;
      });
      memory.read().dailies[0] = saved;
      seen.push(await service.read(from, 'rin'), await service.next(from, 'rin', { date, number }));
      for (const later of [number, number + 1, 5]) {
        seen.push(await service.feelsWrong(from, 'rin', { date, number: later, feelsWrong: true }));
        if (later > number) for (const id of ['c-1', 'nobody', saved.questions[later - 1]?.answerId ?? '']) seen.push(await service.answer(from, 'rin', { date, number: later, characterId: id }));
      }
      seen.push(await service.answer(from, 'rin', { date, number, characterId: 'nobody' }));
    }
    return JSON.stringify(seen);
  }
  const text = await seeEverything(false);
  assert.equal(await seeEverything(true), text);
  for (const name of ['answerId', 'kind', 'easy', 'medium', 'hard', 'openedAt', 'accountId', 'id-of-rin', 'ratings', 'expiresAt']) assert.ok(!text.includes(name), `a message has "${name}"`);
});

test('nobody hears about the questions that are still to come', async (t) => {
  const { player, memory, service } = await open(t);
  const rin = player('rin');
  const { open: first } = await rin.next(1);
  const later = memory.read().dailies[0]!.questions.slice(1).flatMap(({ characters }) => characters.map(({ characterId }) => characterId));
  // Trying names must not tell who is in a later question: right and wrong guesses get the same reply.
  const guesses = [];
  for (const characterId of [...later, 'c-0', 'nobody']) guesses.push(JSON.stringify(await service.answer(from, 'rin', { date, number: 3, characterId })));
  assert.equal(new Set(guesses).size, 1);
  for (const id of later) assert.ok(!guesses[0]!.includes(`"${id}"`));
  assert.equal((await rin.read()).open?.number, first?.number);
  assert.deepEqual(await service.answer(from, 'rin', { date, number: 1, characterId: 'nobody' }), { ok: false, code: 'INVALID_REQUEST' });
});

test('a reload or a second tab never starts the 15 seconds again, and none is skipped', async (t) => {
  const { player, clock } = await open(t);
  const rin = player('rin');
  const { open: first } = await rin.next(1);
  clock.now += 6_000;
  assert.deepEqual((await rin.read()).open, { ...first, remainingMs: 9_000 });
  assert.deepEqual((await rin.next(1)).open, { ...first, remainingMs: 9_000 });
  assert.equal((await rin.next(2)).open?.number, 1, 'the second one waits for an answer to the first');
  clock.now = noon + limitMs;
  assert.equal((await rin.read()).open?.remainingMs, 0, 'a moment for the network');
  const inTime = await rin.answer(1, rin.pick(1, true));
  assert.deepEqual([inTime.closed[0]?.isRight, inTime.xp], [true, 10]);
});

test('no answer in time counts as wrong, for good, and doesn’t say who was right', async (t) => {
  const { player, clock, account, service, memory } = await open(t);
  const rin = player('rin');
  await rin.next(1);
  clock.now += limitMs + 1;
  const late = await rin.read();
  assert.deepEqual([late.open, late.closed[0]?.chosenId, late.closed[0]?.isRight], [null, null, false]);
  assert.deepEqual((await rin.answer(1, rin.pick(1, true))).closed, late.closed, 'too late');
  assert.equal(account().xp ?? 0, 0);
  assert.deepEqual(await service.feelsWrong(from, 'rin', { date, number: 1, feelsWrong: true }), { ok: false, code: 'NOT_ANSWERED' });
  assert.deepEqual((await rin.next(1)).closed, late.closed, 'it can’t be opened again');
  const second = await rin.next(2);
  assert.deepEqual([second.open?.number, second.open?.remainingMs], [2, 15_000]);
  assert.deepEqual(memory.read().questionStats, [], 'a question without an answer counts nowhere');
});

test('one question answered in two tabs at once: the first answer counts, and its XP once', async (t) => {
  const { player, account, memory } = await open(t);
  const rin = player('rin');
  // Two tabs that start the day together get the same questions.
  const [one, two] = await Promise.all([rin.next(1), rin.next(1)]);
  assert.deepEqual(one, two);
  const right = rin.pick(1, true);
  const answers = await Promise.all([rin.answer(1, right), rin.answer(1, rin.pick(1, false)), rin.answer(1, right)]);
  for (const { closed, xp } of answers) assert.deepEqual([closed[0]?.chosenId, xp], [right, 10]);
  assert.equal(account().xp, 10);
  assert.equal(memory.read().questionStats.reduce((sum, { answers: count = 0 }) => sum + count, 0), 2, 'one answer, two characters');
});

test('midnight in India: an unfinished daily ends, and a page from yesterday starts nothing', async (t) => {
  const { player, clock, account, service } = await open(t);
  const rin = player('rin');
  await rin.play([true, true]);
  await rin.next(3);
  clock.now = noon + 12 * 60 * 60_000 - 1;
  assert.deepEqual([(await rin.read()).date, (await rin.read()).endsInMs], [date, 1]);
  clock.now += 1;
  const over = { ok: false, code: 'DAY_OVER' };
  assert.deepEqual(await service.answer(from, 'rin', { date, number: 3, characterId: rin.pick(3, true) }), over);
  assert.deepEqual(await service.next(from, 'rin', { date, number: 4 }), over);
  assert.deepEqual(await service.feelsWrong(from, 'rin', { date, number: 1, feelsWrong: true }), over);
  assert.deepEqual(await service.next(from, 'rin', { date: '2027-01-07', number: 1 }), over, 'nor tomorrow’s');
  const today = await rin.read();
  assert.deepEqual([today.date, today.closed, today.xp, account().xp], ['2027-01-06', [], 0, 20], 'the XP stays');
  assert.equal((await player('rin', '2027-01-06').next(1)).open?.number, 1);
});

test('Big Brain comes on the fifth day with all five right, and the days needn’t be in a row', async (t) => {
  const { player, clock, account } = await open(t);
  const all = [true, true, true, true, true];
  const days: [string, boolean[]][] = [['05', all], ['06', all], ['07', [true, false, true, true, true]], ['09', all], ['10', all], ['12', all], ['13', all]];
  const titles: string[][] = [];
  for (const [day, rights] of days) {
    clock.now = Date.parse(`2027-01-${day}T06:30:00Z`);
    titles.push((await player('rin', `2027-01-${day}`).play(rights)).newTitles);
  }
  assert.deepEqual(titles, [[], [], [], [], [], ['big-brain'], []]);
  assert.deepEqual([account().titles, account().titleCounts, account().xp], [['big-brain'], { 'big-brain': 6 }, 6 * 70 + 40]);
});

test('"This feels wrong" can be taken back, and counts for both characters without a name', async (t) => {
  const { player, memory } = await open(t);
  const rin = player('rin');
  const { closed } = await rin.play([true, false]);
  assert.deepEqual(closed.map(({ feelsWrong }) => feelsWrong), [false, false]);
  const { attributeKey, answerId, characters } = rin.saved().questions[1]!;
  const lowId = characters.find(({ characterId }) => characterId !== answerId)!.characterId;
  const statsOf = (id: string) => memory.read().questionStats.find((one) => one.characterId === id && one.attributeKey === attributeKey);
  assert.deepEqual([statsOf(answerId)?.lower, statsOf(lowId)?.higher], [1, 1], 'the player ranked them the other way round');

  assert.equal((await rin.flag(2)).closed[1]?.feelsWrong, true);
  await rin.flag(2); // a message that comes twice
  assert.deepEqual([statsOf(answerId)?.shouldBeLower, statsOf(lowId)?.shouldBeHigher], [1, 1]);
  assert.equal((await rin.flag(2, false)).closed[1]?.feelsWrong, false);
  assert.deepEqual([statsOf(answerId)?.shouldBeLower, statsOf(lowId)?.shouldBeHigher], [0, 0]);
  assert.ok(!JSON.stringify(memory.read().questionStats).includes('rin'));
});

test('guests, a full limit, a deleted account and a database that is away', async (t) => {
  const { service, state, store, player, account, logs, clock, memory } = await open(t);
  const refused = (code: string) => ({ ok: false, code });
  assert.deepEqual(await service.read(from, null), refused('NOT_SIGNED_IN'));
  assert.deepEqual(await service.next(from, 'nobody', { date, number: 1 }), refused('NOT_SIGNED_IN'));
  assert.equal(memory.read().dailies.length, 0);

  const rin = player('rin');
  await rin.next(1);
  const right = rin.pick(1, true);
  const { change } = store;
  store.change = async () => Promise.reject(new MongoError('secret text'));
  assert.deepEqual(await service.answer(from, 'rin', { date, number: 1, characterId: right }), refused('TRY_AGAIN'));
  assert.equal(account().xp ?? 0, 0);
  // Saved, but the answer got lost on the way back. The next try finds it and adds nothing.
  store.change = async (...all) => (await change(...all), Promise.reject(new MongoError('secret text')));
  assert.deepEqual(await service.answer(from, 'rin', { date, number: 1, characterId: right }), refused('TRY_AGAIN'));
  store.change = change;
  assert.deepEqual([(await rin.answer(1, right)).xp, account().xp], [10, 10]);
  // A database that never answers.
  store.find = () => new Promise(() => {});
  const waiting = service.read(from, 'rin');
  await new Promise((resolve) => setImmediate(resolve));
  clock.advance(8_000);
  assert.deepEqual(await waiting, refused('TRY_AGAIN'));

  state.isConnected = false;
  assert.deepEqual(await service.read(from, 'rin'), refused('TRY_AGAIN'));
  state.isConnected = true;
  state.isAllowed = false;
  assert.deepEqual(await service.read(from, 'rin'), refused('TOO_MANY_TRIES'));
  state.isAllowed = true;
  state.deleted.add('id-of-rin');
  assert.deepEqual(await service.next(from, 'rin', { date, number: 2 }), refused('NOT_SIGNED_IN'));
  assert.ok(logs.length > 0 && logs.every((line) => !line.includes('secret text') && !line.includes(right) && !line.includes('id-of-rin')));
});

test('every player gets questions of their own', async (t) => {
  const { player } = await open(t, [accountOf('rin'), accountOf('kai')]);
  await player('rin').next(1);
  await player('kai').next(1);
  const idsOf = (name: string) => JSON.stringify(player(name).saved().questions.map(({ characters }) => characters.map(({ characterId }) => characterId)));
  assert.notEqual(idsOf('rin'), idsOf('kai'));
});
