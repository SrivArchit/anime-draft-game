import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMongoMatchStore } from '../src/persistence/matchStore.ts';
import { savedMatchSchema, type SavedMatch } from '../src/persistence/savedMatch.ts';
import { makeFakeCollection } from './rooms/fakeStores.ts';

const time = 1_000_000;
const character = { characterId: 'hero', name: 'Hero', title: '', anime: 'Test', imageUrl: 'https://example.com/a.png' };

const makeRecord = (version: number, changes: Partial<SavedMatch> = {}): SavedMatch =>
  savedMatchSchema.parse({
    _id: 'g_one',
    roomCode: 'K7MPQ2',
    status: 'in_progress',
    endReason: null,
    version,
    hostId: 'p_one',
    settings: { maxPlayers: 4, turnSeconds: 10, animeCategories: ['naruto'] },
    attributes: [{ key: 'speed', name: 'Speed', description: '', weight: 100 }],
    poolTotals: { speed: 500 },
    poolSize: 10,
    players: ['p_one', 'p_two'].map((playerId, seat) => ({
      playerId,
      username: playerId,
      seat,
      status: 'active',
      tokenHash: 'hash',
      forfeitedAt: null,
    })),
    turn: { turnId: 1, playerId: 'p_one', character: { ...character, ratings: { speed: 50 }, ratingVersion: 1 }, pauseUsed: false },
    selections: [],
    winnerIds: [],
    results: [],
    startedAt: new Date(time),
    updatedAt: new Date(time),
    completedAt: null,
    expiresAt: null,
    ...changes,
  });

const ended = { status: 'finished', endReason: 'walkover', turn: null } as const;
const endedAt = { completedAt: new Date(time), expiresAt: new Date(time) };

test('a save replaces the stored match only if its version is newer', async () => {
  const { collection, find } = makeFakeCollection();
  const store = createMongoMatchStore(collection);
  await store.save(makeRecord(5));
  await store.save(makeRecord(6, { poolSize: 11 }));
  assert.equal(find('g_one')?.poolSize, 11);

  await store.save(makeRecord(4, { poolSize: 99 })); // older
  await store.save(makeRecord(6, { poolSize: 99 })); // the same, such as a retry of a save that had worked
  assert.deepEqual([find('g_one')?.version, find('g_one')?.poolSize], [6, 11]);
});

test('a save with the same version replaces the stored match only if it was made later, as a secret bid is', async () => {
  const { collection, find } = makeFakeCollection();
  const store = createMongoMatchStore(collection);
  await store.save(makeRecord(5));
  await store.save(makeRecord(5, { poolSize: 11, updatedAt: new Date(time + 1) }));
  assert.equal(find('g_one')?.poolSize, 11);
  await store.save(makeRecord(5, { poolSize: 99 }));
  assert.equal(find('g_one')?.poolSize, 11, 'an older one that arrives late');
});

test('a room code that another live match has is a real error', async () => {
  const store = createMongoMatchStore(makeFakeCollection().collection);
  await store.save(makeRecord(1));
  await assert.rejects(store.save(makeRecord(1, { _id: 'g_two' })), { code: 11000 });

  // Once the first match has ended, the code is free again.
  await store.save(makeRecord(2, { ...ended, ...endedAt }));
  await store.save(makeRecord(1, { _id: 'g_two' }));
});

test('an abandoned match stays abandoned, even if a slow save arrives later', async () => {
  const { collection, find } = makeFakeCollection();
  const store = createMongoMatchStore(collection);
  await store.save(makeRecord(5));
  await store.markAbandoned({ gameId: 'g_one', version: 7, time });
  await store.save(makeRecord(6));

  const saved = find('g_one');
  assert.deepEqual([saved?.status, saved?.endReason, saved?.turn, saved?.version], ['abandoned', 'abandoned', null, 7]);
  assert.equal(savedMatchSchema.safeParse(saved).success, true);
});

test('marking a finished match as abandoned keeps its results', async () => {
  const { collection, find } = makeFakeCollection();
  const store = createMongoMatchStore(collection);
  await store.save(makeRecord(5, { ...ended, ...endedAt, winnerIds: ['p_one'] }));
  await store.markAbandoned({ gameId: 'g_one', version: 6, time });
  assert.deepEqual([find('g_one')?.status, find('g_one')?.winnerIds], ['finished', ['p_one']]);
});
