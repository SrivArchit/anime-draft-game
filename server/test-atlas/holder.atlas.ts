// Which server holds the rooms is decided by MongoDB, in one step and by its own clock. The
// restart tests use files instead, so this checks the same rules against real MongoDB. Uses
// a new throwaway database on the same cluster, never the game's own, and deletes it
// afterwards. Not part of npm test, because it needs the network:
//
//   npm run test:atlas -w server

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import mongoose from 'mongoose';
import { readDatabaseName } from '../src/config/databaseName.ts';
import { readMongoUri } from '../src/config/env.ts';
import { createMongoHolderStore } from '../src/persistence/holderStore.ts';

const throwaway = `anime-draft-holder-${Date.now()}`;

/** Every write and the final delete go through this, so nothing can touch the game's database. */
function assertThrowaway(): void {
  assert.equal(mongoose.connection.name, throwaway);
  assert.notEqual(mongoose.connection.name, readDatabaseName(readMongoUri()));
}

before(async () => {
  await mongoose.connect(readMongoUri(), { dbName: throwaway, serverSelectionTimeoutMS: 15_000 });
  assertThrowaway();
});
after(async () => {
  try {
    if (mongoose.connection.readyState === mongoose.ConnectionStates.connected) {
      assertThrowaway();
      await mongoose.connection.dropDatabase();
      console.log(`Deleted the throwaway database ${throwaway}.`);
    }
  } finally {
    await mongoose.disconnect();
  }
});

test('one server holds the rooms, is asked for them, and lets go', async () => {
  assertThrowaway();
  const store = createMongoHolderStore();
  // Five servers start at the same moment, before there is any document.
  const ids = ['a', 'b', 'c', 'd', 'e'];
  const answers = await Promise.all(ids.map((id) => store.claim(id)));
  assert.equal(answers.filter(Boolean).length, 1);
  const holder = ids[answers.indexOf(true)] ?? '';
  const other = ids.find((id) => id !== holder) ?? '';
  assert.equal(await mongoose.connection.collection('roomHolder').countDocuments(), 1);

  assert.equal(await store.claim(holder), true, 'it may ask again, such as after a failed query');
  assert.equal(await store.renew(holder, false), 'held');
  assert.equal(await store.hasOpenHolder(), false, 'its port is not open yet');
  assert.equal(await store.renew(holder, true), 'held');
  assert.equal(await store.hasOpenHolder(), true);

  assert.equal(await store.claim(other), false);
  assert.equal(await store.renew(holder, true), 'asked');
  assert.equal(await store.renew(other, true), 'lost');
  await store.release(other); // not the holder, so this does nothing
  assert.equal(await store.hasOpenHolder(), true);

  await store.release(holder);
  assert.equal(await store.hasOpenHolder(), false);
  assert.equal(await store.renew(holder, true), 'lost');
  assert.equal(await store.claim(other), true);
  assert.equal(await store.renew(other, false), 'held', 'the question was meant for the one before');
  await store.release(other);
});

test('a holder that is silent for too long loses the rooms, and an old question is forgotten', async () => {
  assertThrowaway();
  const store = createMongoHolderStore({ staleMs: 2_000, askedMs: 1_000 });
  assert.equal(await store.claim('old'), true);
  assert.equal(await store.renew('old', true), 'held');
  assert.equal(await store.claim('new'), false);
  await wait(1_300);
  assert.equal(await store.renew('old', true), 'held', 'whoever asked has gone');
  await wait(2_300);
  assert.equal(await store.hasOpenHolder(), false);
  assert.equal(await store.claim('new'), true);
  assert.equal(await store.renew('old', true), 'lost');
});
