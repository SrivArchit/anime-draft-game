// The Id change, backups and restore against real MongoDB transactions on Atlas.
// Uses a new throwaway database on the same cluster, never the game's own, and
// deletes it afterwards. Not part of npm test, because it needs the network:
//
//   npm run test:atlas -w server

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import mongoose from 'mongoose';
import { readMongoUri } from '../src/config/env.ts';
import { CharacterModel } from '../src/persistence/characterModel.ts';
import { applyIdChange, planIdChange, type CharacterTable, type StoredDocument } from '../scripts/changeIds.ts';
import { mongoCharacterTable, readBackup, restoreBackup, writeBackup } from '../scripts/characterTable.ts';

const throwaway = `anime-draft-throwaway-${Date.now()}`;
const folder = mkdtempSync(join(tmpdir(), 'anime-draft-atlas-'));

/** The database the game uses: the name in MONGODB_URI, or MongoDB's default. */
const gameDatabase = () => new URL(readMongoUri().replace(/^mongodb(\+srv)?:/, 'http:')).pathname.slice(1) || 'test';

/** Every write and the final delete go through this, so nothing can touch the game's database. */
function assertThrowaway(): void {
  assert.equal(mongoose.connection.name, throwaway);
  assert.notEqual(mongoose.connection.name, gameDatabase());
}

const character = (slug: string, anime: string, name: string) => ({
  _id: new mongoose.Types.ObjectId(),
  slug,
  name,
  anime,
  title: '',
  image: { url: `https://example.com/${slug}.jpg`, publicId: `anime-draft/characters/${slug}`, sourceUrl: `${slug}.jpg#abc` },
  ratings: { speed: 10 + Number(slug), strength: 50 },
  ratingVersion: 1,
  isActive: true,
  isHidden: false,
  entryEffect: null,
  createdAt: new Date('2026-12-01T10:00:00Z'),
  updatedAt: new Date('2026-12-01T10:00:00Z'),
});
const original = [
  character('1', 'Dragon Ball', 'Frieza'),
  character('2', 'Dragon Ball', 'Goku'),
  character('3', 'Naruto', 'Naruto Uzumaki'),
  character('4', 'One Piece', 'Monkey D. Luffy'),
];
const sheet = [
  { slug: '1', anime: 'Akame ga Kill!', name: 'Akame' },
  { slug: '2', anime: 'Naruto', name: 'Naruto Uzumaki' },
  { slug: '3', anime: 'Dragon Ball', name: 'Goku' },
  { slug: '4', anime: 'One Piece', name: 'Monkey D. Luffy' },
  { slug: '91', anime: 'Dragon Ball', name: 'Frieza' },
];

const table = mongoCharacterTable();
const byId = (documents: StoredDocument[]) => [...documents].sort((a, b) => String(a._id).localeCompare(String(b._id)));
const ids = async () => (await table.readAll()).map(({ slug, name }) => `${slug} ${name}`).sort();
const originalIds = original.map(({ slug, name }) => `${slug} ${name}`).sort();

async function reset(): Promise<void> {
  assertThrowaway();
  await CharacterModel.collection.deleteMany({});
  await CharacterModel.collection.insertMany(original.map((document) => ({ ...document })));
}

before(async () => {
  await mongoose.connect(readMongoUri(), { dbName: throwaway, serverSelectionTimeoutMS: 15_000 });
  assertThrowaway();
  await CharacterModel.createIndexes(); // the unique Id, as in the game's database
});

after(async () => {
  try {
    if (mongoose.connection.readyState === mongoose.ConnectionStates.connected) {
      assertThrowaway();
      await mongoose.connection.dropDatabase();
      const { databases } = await mongoose.connection.db!.admin().listDatabases({ nameOnly: true });
      assert.ok(!databases.some(({ name }) => name === throwaway), 'the throwaway database is gone');
      console.log(`Deleted the throwaway database ${throwaway}.`);
    }
  } finally {
    await mongoose.disconnect();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('Atlas refuses two characters with one Id, which is why the change goes through temporary Ids', async () => {
  await reset();
  await assert.rejects(
    CharacterModel.collection.updateOne({ slug: '2' }, { $set: { slug: '3' } }),
    (error: Error & { code?: number }) => error.code === 11000,
  );
});

test('overlapping Ids change in one transaction, and nothing else changes', async () => {
  await reset();
  await applyIdChange(planIdChange(original, sheet).moves, table);
  assert.deepEqual(await ids(), ['3 Goku', '4 Monkey D. Luffy', '91 Frieza', '2 Naruto Uzumaki'].sort());
  const after = byId(await table.readAll());
  assert.deepEqual(after.map((document) => ({ ...document, slug: '' })), byId(original as StoredDocument[]).map((document) => ({ ...document, slug: '' })));

  const again = planIdChange(await table.readAll(), sheet);
  assert.deepEqual(again.moves, [], 'a second run sees the change was saved');
});

test('a failure halfway, after the temporary Ids were written, leaves every Id as it was', async () => {
  await reset();
  let rounds = 0;
  const failing: CharacterTable = {
    ...table,
    inTransaction: (work) =>
      table.inTransaction((writes) =>
        work({
          ...writes,
          changeIds: async (changes) => {
            await writes.changeIds(changes);
            rounds += 1;
            if (rounds === 1) throw new Error('planned failure');
          },
        }),
      ),
  };
  await assert.rejects(applyIdChange(planIdChange(original, sheet).moves, failing), /planned failure/);
  assert.deepEqual(await ids(), originalIds);
});

test('a failure from Atlas itself in the middle of the transaction leaves every Id as it was', async () => {
  await reset();
  await assert.rejects(
    table.inTransaction(({ changeIds }) => changeIds([{ from: '1', to: '91' }, { from: '2', to: '3' }])),
    (error: Error & { code?: number }) => error.code === 11000,
  );
  assert.deepEqual(await ids(), originalIds, 'Frieza did not keep 91');
});

test('a backup restores every character exactly, and a failed restore changes nothing', async () => {
  await reset();
  const saved = await table.readAll();
  const name = writeBackup(saved, new Date(), folder);
  await applyIdChange(planIdChange(saved, sheet).moves, table);

  await restoreBackup(readBackup(name, folder), table);
  assert.deepEqual(byId(await table.readAll()), byId(saved));

  // Two characters with one Id: Atlas refuses the second after deleting everything, so the transaction undoes it all.
  const changed = await table.readAll();
  const broken = [...readBackup(name, folder), { ...character('1', 'Test', 'Duplicate'), _id: new mongoose.Types.ObjectId() }];
  await assert.rejects(restoreBackup(broken, table), (error: Error & { code?: number }) => error.code === 11000);
  assert.deepEqual(byId(await table.readAll()), byId(changed));
});
