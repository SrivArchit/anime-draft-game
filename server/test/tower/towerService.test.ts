// The Tower's requests with a clock that the test moves: repeated, old and simultaneous ones,
// two tabs, midnight, a database that fails, and whose run is whose.

import { towerSchema, type Tower, type TowerRun } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { attributes, towerSettings } from '../../src/config/game.ts';
import type { SavedAccount } from '../../src/persistence/accountStore.ts';
import type { TowerStore } from '../../src/persistence/towerStore.ts';
import { makeToken } from '../../src/rooms/identity.ts';
import type { Badge } from '../../src/rooms/room.ts';
import { accountKey, type SavedRun } from '../../src/tower/tower.ts';
import { createTowerService, type Climber, type TowerResult } from '../../src/tower/towerService.ts';
import { makeMemoryAccounts } from '../restart/fileAccounts.ts';
import { makeFakeClock } from '../rooms/fakeClock.ts';
import { bossCast, cast, rate } from './towerTest.ts';

const address = '198.51.100.7';
const noon = Date.parse('2027-01-05T06:30:00Z'); // 12:00 in India
const hour = 60 * 60_000;
const firstKey = attributes[0]!.key;
/** Named like the class that every MongoDB error is based on, and its text must never be logged. */
class MongoError extends Error {}

async function open(t: TestContext, { characters = cast, hasAccounts = true, runs = 200 } = {}) {
  const logs: string[] = [];
  for (const level of ['error', 'warn'] as const) t.mock.method(console, level, (...parts: unknown[]) => void logs.push(parts.map(String).join(' ')));
  const clock = makeFakeClock();
  clock.now = noon;
  const memory = makeMemoryAccounts();
  for (const name of ['rin', 'kai']) {
    const account: SavedAccount = { _id: `id-of-${name}`, username: name, usernameKey: name, password: null, recoveryHash: null, pictureId: null, createdAt: new Date(0) };
    assert.equal(await memory.store.create(account), 'created');
  }
  const state = { isConnected: true, deleted: new Set<string>() };
  const store: TowerStore = { ...memory.tower };
  const badges: [string, Badge][] = [];
  const service = createTowerService({
    ...{ store, catalogue: { characters, categories: [] }, attributes, now: () => clock.now, schedule: clock.schedule },
    accounts: hasAccounts ? { findSignedIn: async (token) => memory.store.find(`id-of-${token}`), isDeleted: (id) => state.deleted.has(id) } : null,
    isDatabaseConnected: () => state.isConnected,
    updateBadge: (id, badge) => void badges.push([id, badge]),
    limits: { requestsPerAddress: { max: 10_000, perMs: 60_000 }, runsPerAddress: { max: runs, perMs: hour } },
  });

  /** Every reply passes the schema that the page uses too. */
  const see = (result: TowerResult): Tower => {
    assert.ok(result.ok, `refused with ${result.ok ? '' : result.code}`);
    return towerSchema.parse(result.tower);
  };
  const keyOf = (run: TowerRun) => ({ runId: run.runId, step: run.step });
  function player(climber: Climber) {
    const self = {
      climber,
      read: async () => see(await service.read(climber)),
      run: async (): Promise<TowerRun> => (await self.read()).run!,
      start: async (replaces: string | null = null) => see(await service.start(climber, { replaces })).run!,
      place: async (attributeKey: string) => see(await service.place(climber, { ...keyOf(await self.run()), attributeKey })).run!,
      async draft(replaces: string | null = null): Promise<TowerRun> {
        await self.start(replaces);
        for (const { key } of attributes) await self.place(key);
        return self.run();
      },
      fight: async (opponent = 0) => {
        const run = await self.run();
        return see(await service.fight(climber, { ...keyOf(run), opponent, prizeKey: run.hasPrize ? firstKey : null }));
      },
      giveUp: async () => see(await service.giveUp(climber, keyOf(await self.run()))).run!,
      /** So that the player wins or loses every fight from here on. */
      make: (result: 'strong' | 'weak') => changeRun((run) => ({ ...run, drawn: rate(run.drawn, result === 'strong' ? 90 : 10, 50) })),
      climb: async (floors: number) => {
        self.make('strong');
        let tower = await self.read();
        for (let floor = 0; floor < floors; floor += 1) tower = await self.fight();
        return tower;
      },
    };
    return self;
  }
  const changeRun = (change: (run: SavedRun) => SavedRun) => {
    const { towerRuns } = memory.read();
    towerRuns.splice(0, towerRuns.length, ...towerRuns.map(change));
  };
  const member = (name: string) => player({ address, signInToken: name });
  const account = (name = 'rin') => memory.read().accounts.find(({ username }) => username === name)!;
  return { ...{ service, clock, state, store, memory, badges, logs, player, member, account, keyOf } };
}

test('a whole climb of a signed-in player: 70 XP, the record and Final Boss', async (t) => {
  const { member, account, badges, memory } = await open(t);
  const rin = member('rin');
  const before = await rin.read();
  assert.deepEqual([before.run, before.account?.bestFloor, before.account?.runs, before.floors.length], [null, 0, 0, 10]);
  assert.equal(memory.read().towerRuns.length, 0, 'looking saves nothing');

  const drafted = await rin.draft();
  assert.deepEqual([drafted.phase, drafted.floor, drafted.opponents.length, drafted.nextBoss?.floor, account().tower?.runs], ['choose', 1, 3, 4, 1]);
  const { run, account: shown } = await rin.climb(10);
  assert.deepEqual([run?.end, run?.xp, run?.newTitles, run?.floorsCleared], ['beaten', 70, ['final-boss'], 10]);
  assert.deepEqual([shown?.bestFloor, shown?.runs, shown?.level.xp, account().xp, account().titles], [10, 1, 70, 70, ['final-boss']]);
  assert.deepEqual(account().record, {}, 'the Tower is no match');
  assert.deepEqual(badges.at(-1), ['id-of-rin', { rank: 'rookie', title: null }]);
  assert.equal(badges.length, 10);
});

test('a guest climbs too, with accounts on or off, and gets no XP', async (t) => {
  for (const hasAccounts of [true, false]) {
    const { player, memory, member, service } = await open(t, { hasAccounts });
    const token = makeToken();
    const guest = player({ address, guestToken: token });
    await guest.draft();
    const { run, account } = await guest.climb(10);
    assert.deepEqual([run?.end, run?.xp, run?.newTitles, account], ['beaten', 0, [], null]);
    assert.ok(!JSON.stringify(memory.read().towerRuns).includes(token), 'only the hash is saved');
    assert.ok(memory.read().accounts.every(({ tower, xp = 0 }) => !tower && xp === 0));
    // Signing in takes nothing along, and someone else's token opens only their own run.
    if (hasAccounts) assert.equal((await member('rin').read()).run, null);
    else assert.deepEqual(await service.read(member('rin').climber), { ok: false, code: 'NOT_SIGNED_IN' });
    assert.equal((await player({ address, guestToken: makeToken() }).read()).run, null);
  }
});

test('with bosses in the sheet, floor 10 gives its XP and Final Boss as before, and then floor 11 follows', async (t) => {
  const { member, account, clock } = await open(t, { characters: bossCast });
  const rin = member('rin');
  await rin.draft();
  const tenth = (await rin.climb(10)).run!;
  assert.deepEqual([tenth.phase, tenth.end, tenth.floor, tenth.floorsCleared, tenth.xp, tenth.newTitles], ['choose', null, 11, 10, 70, ['final-boss']]);
  assert.deepEqual([tenth.lastFight?.prizeKey, tenth.lastFight?.prize, tenth.hasPrize, tenth.nextBoss], [firstKey, 'own-was-better', true, null]);
  assert.deepEqual(tenth.opponents.map((boss) => boss.map(({ characterId }) => characterId)), [['c-120']]);

  const eleventh = (await rin.fight()).run!;
  assert.deepEqual([eleventh.floor, eleventh.xp, eleventh.newTitles, eleventh.opponents.length, eleventh.hasPrize], [12, 70, [], 1, true], 'the title was news only once');
  assert.deepEqual([account().xp, account().tower?.bestFloor, account().tower?.paidFloor], [70, 11, 10]);
  assert.equal((await rin.giveUp()).hasPrize, false);

  // Another climb on that day gives nothing more, and one on the next day 70 again.
  for (const [day, xp] of [[0, 0], [1, 70]] as const) {
    clock.now = noon + day * 24 * hour;
    await rin.draft((await rin.run()).runId);
    assert.equal((await rin.climb(12)).run?.xp, xp);
    await rin.giveUp();
  }
  assert.deepEqual([account().xp, account().tower?.bestFloor, account().titles], [140, 12, ['final-boss']]);
});

test('a climb that started before there were bosses ends on floor 10, and one that has them keeps them', async (t) => {
  const before = await open(t);
  await before.member('rin').draft();
  const saved = before.memory.read().towerRuns[0]!;
  assert.equal(saved.drawn.floors.length, 10);

  // The same saved climb, on a server that has bosses.
  const after = await open(t, { characters: bossCast });
  after.memory.read().towerRuns.push(structuredClone(saved));
  const rin = after.member('rin');
  const ninth = (await rin.climb(9)).run!;
  assert.deepEqual([ninth.floor, ninth.hasPrize, ninth.nextBoss?.floor], [10, false, 10]);
  const { run } = await rin.fight();
  assert.deepEqual([run?.end, run?.floorsCleared, run?.xp, run?.newTitles], ['beaten', 10, 70, ['final-boss']]);

  // And the other way round: an import without bosses takes none from a climb.
  await after.member('kai').draft();
  const withBosses = structuredClone(after.memory.read().towerRuns.find(({ _id }) => _id === accountKey('id-of-kai'))!);
  assert.equal(withBosses.drawn.floors.length, 13);
  before.memory.read().towerRuns.push(withBosses);
  const kai = (await before.member('kai').climb(10)).run!;
  assert.deepEqual([kai.end, kai.floor], [null, 11]);
});

test('if one of the bosses is missing when the server starts, the Tower ends on floor 10, and the log says so without a name', async (t) => {
  for (const slug of ['c-120', 'c-180', 'c-250']) {
    const { member, memory, logs } = await open(t, { characters: bossCast.filter((character) => character.slug !== slug) });
    await member('rin').draft();
    assert.equal(memory.read().towerRuns[0]!.drawn.floors.length, 10);
    assert.equal(logs.length, 1);
    assert.match(logs[0]!, /^The Tower ends on floor 10: /);
    assert.doesNotMatch(logs[0]!, /c-\d|Character|1[1-9]/);
  }
  assert.deepEqual((await open(t)).logs, [], 'without any boss in the sheet, nothing is wrong');
});

test('a request that comes twice, an old step or another run changes nothing', async (t) => {
  const { member, service, memory, account, keyOf } = await open(t);
  const rin = member('rin');
  const started = await rin.start();
  const place = { ...keyOf(started), attributeKey: firstKey };
  const placed = await service.place(rin.climber, place);
  assert.deepEqual(await service.place(rin.climber, place), placed, 'the same answer again');
  assert.deepEqual(await service.place(rin.climber, { ...place, attributeKey: attributes[1]!.key }), placed, 'the first one counts');
  assert.deepEqual(await service.place(rin.climber, { ...place, runId: 'A'.repeat(16), step: 1 }), placed);
  const invalid = { ok: false, code: 'INVALID_REQUEST' };
  assert.deepEqual(await service.place(rin.climber, { ...place, step: 2, attributeKey: attributes[1]!.key }), invalid, 'a step to come');
  assert.deepEqual(await service.place(rin.climber, { ...place, step: 1 }), invalid, 'taken');
  assert.deepEqual(await service.fight(rin.climber, { ...keyOf(started), step: 1, opponent: 0, prizeKey: firstKey }), invalid, 'no fight in the draft');
  for (const { key } of attributes.slice(1)) await rin.place(key);

  rin.make('strong');
  const fight = { ...keyOf(await rin.run()), opponent: 1, prizeKey: firstKey };
  const won = await service.fight(rin.climber, fight);
  assert.deepEqual(await service.fight(rin.climber, fight), won);
  assert.deepEqual(await service.fight(rin.climber, { ...fight, opponent: 2 }), won);
  assert.deepEqual([account().xp, account().tower?.bestFloor], [5, 1]);
  assert.deepEqual(await service.giveUp(rin.climber, { runId: fight.runId, step: fight.step }), won, 'giving up needs the newest step too');
  assert.equal(memory.read().towerRuns.length, 1);
});

test('two tabs at the same moment: one run starts, one card is placed and one fight is paid', async (t) => {
  const { member, service, account, keyOf } = await open(t);
  const rin = member('rin');
  const [one, two] = await Promise.all([rin.start(), rin.start()]);
  assert.deepEqual([one, account().tower?.runs], [two, 1]);
  const placed = await Promise.all(attributes.slice(0, 3).map(({ key }) => service.place(rin.climber, { ...keyOf(one), attributeKey: key })));
  for (const reply of placed) assert.deepEqual(reply, placed[0]);
  for (const { key } of attributes.slice(1)) await rin.place(key);
  rin.make('strong');
  const run = await rin.run();
  const fights = await Promise.all([0, 1, 2].map((opponent) => service.fight(rin.climber, { ...keyOf(run), opponent, prizeKey: firstKey })));
  for (const reply of fights) assert.deepEqual(reply, fights[0]);
  assert.deepEqual([account().xp, (await rin.run()).floorsCleared], [5, 1]);
});

test('a start never touches an open run, and replaces only the run it names', async (t) => {
  const { member, account } = await open(t);
  const rin = member('rin');
  const first = await rin.start();
  assert.deepEqual(await rin.start(first.runId), first, 'it is still open');
  assert.deepEqual(await rin.start(null), first);
  assert.equal((await rin.giveUp()).end, 'given-up');
  assert.equal((await rin.start(null)).runId, first.runId, 'a tab that knows of no run');
  const second = await rin.start(first.runId);
  assert.notEqual(second.runId, first.runId);
  assert.deepEqual(await rin.start(first.runId), second, 'the answer got lost, so the page asks again');
  assert.equal(account().tower?.runs, 2);
});

test('a reload never brings other opponents, and every run has its own', async (t) => {
  const { member, clock } = await open(t);
  const rin = member('rin');
  const run = await rin.draft();
  for (let time = 0; time < 5; time += 1) {
    clock.now += hour;
    assert.deepEqual(await rin.run(), run);
  }
  const other = await member('kai').draft();
  assert.notDeepEqual(other.opponents, run.opponents);
});

test('only the best run of a day gives XP, and a run over midnight belongs to the day it started', async (t) => {
  const { member, account, clock } = await open(t);
  const rin = member('rin');
  await rin.draft();
  await rin.climb(3);
  const last = async () => (await rin.run()).runId;
  await rin.giveUp();
  assert.equal(account().xp, 15);
  await rin.draft(await last());
  assert.equal((await rin.climb(2)).run?.xp, 0);
  clock.now = noon + 13 * hour; // one o'clock at night
  assert.equal((await rin.climb(3)).run?.xp, 10, 'floors 4 and 5, still for yesterday');
  await rin.giveUp();
  await rin.draft(await last());
  assert.equal((await rin.climb(10)).run?.xp, 70, 'a new day');
  assert.deepEqual([account().xp, account().tower], [95, { bestFloor: 10, runs: 3, paidDay: '2027-01-06', paidFloor: 10 }]);
});

test('a guest’s run is kept for a day after the last move, and an account’s for 7', async (t) => {
  const { member, player, clock, memory } = await open(t);
  for (const [climber, days] of [[member('rin'), 7], [player({ address, guestToken: makeToken() }), 1]] as const) {
    clock.now = noon;
    await climber.start();
    clock.now += days * 24 * hour - 1;
    assert.ok(await climber.run());
    await climber.place(firstKey);
    clock.now += days * 24 * hour - 1;
    const run = await climber.run();
    assert.equal(run.step, 1, 'each move starts the time again');
    clock.now += 1;
    assert.equal((await climber.read()).run, null, 'also before MongoDB has deleted it');
    const next = await climber.start(run.runId);
    assert.notEqual(next.runId, run.runId);
  }
  assert.equal(memory.read().towerRuns.length, 2);
});

test('an import of new ratings changes nothing in a run', async (t) => {
  const characters = structuredClone(cast);
  const { member, memory } = await open(t, { characters });
  const rin = member('rin');
  await rin.draft();
  const before = structuredClone(memory.read().towerRuns[0]!.drawn);
  for (const character of characters) for (const key of Object.keys(character.ratings)) character.ratings[key] = 0;
  await rin.fight();
  assert.deepEqual(memory.read().towerRuns[0]!.drawn, before);
});

test('too few characters, too many runs from one address, and a deleted account', async (t) => {
  const few = await open(t, { characters: cast.slice(0, 54) });
  assert.deepEqual(await few.service.start({ address, signInToken: 'rin' }, { replaces: null }), { ok: false, code: 'TOO_FEW_CHARACTERS' });
  assert.equal(few.account().tower, undefined, 'it counts no run');

  const { service, member, player, state, clock, account } = await open(t, { runs: 2 });
  const rin = member('rin');
  const first = await rin.start();
  for (let time = 0; time < 5; time += 1) await rin.start(); // nothing new starts, so nothing counts
  await rin.giveUp();
  await rin.start(first.runId);
  const guest: Climber = { address, guestToken: makeToken() };
  assert.deepEqual(await service.start(guest, { replaces: null }), { ok: false, code: 'TOO_MANY_RUNS' });
  assert.ok((await service.start({ ...guest, address: '198.51.100.8' }, { replaces: null })).ok);
  await rin.place(firstKey); // moves go on
  clock.now += hour;
  await player({ address, guestToken: makeToken() }).start();

  assert.deepEqual(await service.read({ address, signInToken: null }), { ok: false, code: 'NOT_SIGNED_IN' });
  assert.deepEqual(await service.read({ address, signInToken: 'nobody' }), { ok: false, code: 'NOT_SIGNED_IN' });
  state.deleted.add(account()._id);
  assert.deepEqual(await service.read(rin.climber), { ok: false, code: 'NOT_SIGNED_IN' });
});

test('a database that fails in the middle: no fight without its XP, and none paid twice', async (t) => {
  const { member, service, store, account, state, clock, logs, keyOf } = await open(t);
  const rin = member('rin');
  await rin.draft();
  rin.make('strong');
  const fight = { ...keyOf(await rin.run()), opponent: 0, prizeKey: firstKey };
  const again = { ok: false, code: 'TRY_AGAIN' };
  const { change } = store;
  store.change = async () => Promise.reject(new MongoError('secret text'));
  assert.deepEqual(await service.fight(rin.climber, fight), again);
  assert.equal(account().xp ?? 0, 0);
  // Saved, but the answer got lost on the way back.
  store.change = async (...all) => (await change(...all), Promise.reject(new MongoError('secret text')));
  assert.deepEqual(await service.fight(rin.climber, fight), again);
  // A database that never answers.
  store.change = () => new Promise(() => {});
  const waiting = service.fight(rin.climber, fight);
  await new Promise((resolve) => setImmediate(resolve));
  clock.advance(8_000);
  assert.deepEqual(await waiting, again);
  store.change = change;
  const reply = await service.fight(rin.climber, fight);
  assert.ok(reply.ok);
  assert.deepEqual([reply.tower.run?.floorsCleared, reply.tower.run?.xp, account().xp], [1, 5, 5]);
  state.isConnected = false;
  assert.deepEqual(await service.read(rin.climber), again);
  assert.ok(logs.length > 0 && logs.every((line) => !/secret text|rin|c-\d/.test(line)));
});

test('the limits are those that were asked for', () => {
  assert.deepEqual([towerSettings.keepGuestMs, towerSettings.keepAccountMs, towerSettings.lookMs, towerSettings.resultMs], [24 * hour, 7 * 24 * hour, 800, 800]);
  assert.equal(accountKey('a') === accountKey('b'), false);
});
