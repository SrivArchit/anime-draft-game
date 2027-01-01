// The Tower against real MongoDB on Atlas: requests at the same moment count once, and no won
// fight is saved without its XP. It works in the database of this PC's .env and never in the
// site's. Everything it writes has a name of its own, and exactly that is deleted afterwards.
//
//   npm run test:atlas -w server

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import mongoose from 'mongoose';
import { liveDatabase, readDatabaseName } from '../src/config/databaseName.ts';
import { readMongoUri } from '../src/config/env.ts';
import { attributes } from '../src/config/game.ts';
import { createMongoAccountStore, type SavedAccount } from '../src/persistence/accountStore.ts';
import { createMongoTowerStore, createTowerIndexes } from '../src/persistence/towerStore.ts';
import { makeToken } from '../src/rooms/identity.ts';
import { accountKey, type SavedRun } from '../src/tower/tower.ts';
import { createTowerService, type Climber, type TowerResult } from '../src/tower/towerService.ts';
import { cast, rate } from '../test/tower/towerTest.ts';

const mark = `tower-test-${randomBytes(6).toString('hex')}`;
const firstKey = attributes[0]!.key;
const accounts = createMongoAccountStore();
const keys: string[] = [];

/** Every write goes through this, so nothing can touch the site's database. */
function assertHome(): void {
  assert.equal(mongoose.connection.name, readDatabaseName(readMongoUri()));
  assert.notEqual(mongoose.connection.name, liveDatabase);
}
const findRuns = () => (assertHome(), mongoose.connection.collection<SavedRun>('towerRuns'));
const findAccounts = () => (assertHome(), mongoose.connection.collection<SavedAccount>('accounts'));

const store = createMongoTowerStore();
const service = createTowerService({
  ...{ catalogue: { characters: cast, categories: [] }, attributes, isDatabaseConnected: () => true, updateBadge: () => {} },
  store: {
    find: store.find,
    change: (owner, decide) => {
      assertHome();
      keys.push(owner.key);
      return store.change(owner, decide);
    },
  },
  accounts: { findSignedIn: async (token) => accounts.find(token), isDeleted: () => false },
  schedule: (run, ms) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
  limits: { requestsPerAddress: { max: 10_000, perMs: 60_000 }, runsPerAddress: { max: 100, perMs: 60_000 } },
});

const see = (result: TowerResult) => {
  assert.ok(result.ok, result.ok ? '' : result.code);
  return result.tower;
};
const signedIn = (id: string): Climber => ({ address: 'test', signInToken: id });

async function makeAccount(name: string): Promise<string> {
  const id = `${mark}-${name}`;
  await findAccounts().insertOne({ _id: id, username: id, usernameKey: id, password: null, recoveryHash: null, pictureId: null, createdAt: new Date() });
  return id;
}

/** Places every card, and makes sure that every fight is won. Returns the run's key for the next move. */
async function draft(climber: Climber, key: () => string) {
  let { run } = see(await service.start(climber, { replaces: null }));
  for (const { key: attributeKey } of attributes) run = see(await service.place(climber, { runId: run!.runId, step: run!.step, attributeKey })).run;
  const saved = await findRuns().findOne({ _id: key() });
  await findRuns().updateOne({ _id: key() }, { $set: { drawn: rate(saved!.drawn, 90, 50) } });
  return { runId: run!.runId, step: run!.step };
}

before(async () => {
  const uri = readMongoUri();
  assert.notEqual(readDatabaseName(uri), liveDatabase);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15_000 });
  assertHome();
  await createTowerIndexes(); // the same as the game's own
});

after(async () => {
  try {
    if (mongoose.connection.readyState !== mongoose.ConnectionStates.connected) return;
    const own = { $in: [...new Set(keys)] };
    await findRuns().deleteMany({ _id: own });
    await findAccounts().deleteMany({ _id: { $in: ['rin', 'kai', 'mei'].map((name) => `${mark}-${name}`) } });
    assert.equal(await findRuns().countDocuments({ _id: own }), 0);
    assert.equal(await findAccounts().countDocuments({ usernameKey: { $regex: `^${mark}` } }), 0);
    console.log('Deleted the test’s accounts and runs.');
  } finally {
    await mongoose.disconnect();
  }
});

test('starts at the same moment make one run, for an account and for a guest', async () => {
  const id = await makeAccount('rin');
  for (const climber of [signedIn(id), { address: 'test', guestToken: makeToken() }]) {
    const starts = await Promise.all([1, 2, 3, 4].map(() => service.start(climber, { replaces: null })));
    assert.equal(new Set(starts.map((result) => see(result).run?.runId)).size, 1);
  }
  assert.equal((await accounts.find(id))?.tower?.runs, 1);
});

test('fights at the same moment count once, with one XP', async () => {
  const id = await makeAccount('kai');
  const climber = signedIn(id);
  const key = await draft(climber, () => accountKey(id));
  const fights = await Promise.all([0, 1, 2, 0].map((opponent) => service.fight(climber, { ...key, opponent, prizeKey: firstKey })));
  for (const result of fights) assert.deepEqual(see(result).run, see(fights[0]!).run);
  const account = await accounts.find(id);
  assert.deepEqual([account?.xp, account?.tower?.bestFloor, account?.tower?.paidFloor], [5, 1, 1]);
  assert.equal((await findRuns().findOne({ _id: accountKey(id) }))?.state.floorsCleared, 1);

  const guest: Climber = { address: 'test', guestToken: makeToken() };
  const guestRun = await draft(guest, () => keys.at(-1)!);
  const both = await Promise.all([0, 1].map((opponent) => service.fight(guest, { ...guestRun, opponent, prizeKey: firstKey })));
  assert.deepEqual(see(both[0]!).run, see(both[1]!).run);
  assert.equal(see(both[0]!).run?.floorsCleared, 1);
});

test('a failure in the middle saves neither the fight nor its XP', async () => {
  const id = await makeAccount('mei');
  const key = await draft(signedIn(id), () => accountKey(id));
  // The run is written first. Then MongoDB refuses a field name with a null byte.
  const broken = store.change({ key: accountKey(id), accountId: id }, (run, progress) => ({
    run: { ...run!, step: run!.step + 1 },
    progress: { ...progress!, xp: 1_000, 'a\0b': 1 } as never,
  }));
  await assert.rejects(broken);
  assert.equal((await findRuns().findOne({ _id: accountKey(id) }))?.step, key.step);
  assert.equal((await accounts.find(id))?.xp ?? 0, 0);

  // Deleting the account takes the run along.
  await accounts.remove(id);
  assert.equal(await findRuns().findOne({ _id: accountKey(id) }), null);
  assert.deepEqual(await service.read(signedIn(id)), { ok: false, code: 'NOT_SIGNED_IN' });
});

test('MongoDB deletes a run by itself when its time comes', async () => {
  const indexes = await findRuns().indexes();
  assert.equal(indexes.find(({ key }) => 'expiresAt' in key)?.expireAfterSeconds, 0);
});
