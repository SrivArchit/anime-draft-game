// Stand-ins for the database, so no test needs a real one.

import type { Flag, FlagKey, FlagStore } from '../../src/persistence/flagStore.ts';
import type { GamesCollection } from '../../src/persistence/matchStore.ts';
import type { SavedMatch } from '../../src/persistence/savedMatch.ts';
import type { MatchSaver, MatchStore } from '../../src/rooms/matchSaver.ts';

/** For tests that are not about saving. */
export const noSaver: MatchSaver = {
  save: () => {},
  finish: () => {},
  forget: () => {},
  abandon: () => {},
  saveAll: async () => {},
  takeReport: () => ({ last: null, failed: 0 }),
};

/** Named like the class that every MongoDB error is based on, so the log treats it as one. */
class MongoError extends Error {}

/** Keeps flags in a list, one per player per pick, as MongoDB's unique index does. */
export function makeFakeFlagStore() {
  const flags: Flag[] = [];
  let failures = 0;
  const isSamePick = (flag: Flag, { gameId, turnId, seat }: FlagKey) => flag.gameId === gameId && flag.turnId === turnId && flag.seat === seat;
  const fail = () => {
    if (failures === 0) return;
    failures -= 1;
    throw Object.assign(new MongoError('the database is down on purpose'), { name: 'MongoNetworkError' });
  };
  const store: FlagStore = {
    async save(flag) {
      fail();
      const index = flags.findIndex((other) => isSamePick(other, flag));
      if (index === -1) flags.push(structuredClone(flag));
      else flags[index] = structuredClone(flag);
    },
    async remove(key) {
      fail();
      const index = flags.findIndex((other) => isSamePick(other, key));
      if (index !== -1) flags.splice(index, 1);
    },
  };
  return { store, flags, failNext: (times = 1) => void (failures = times) };
}

/** One request to the database. The test decides when and how it ends. */
export type Request<T> = { details: T; finish: () => void; fail: (error: Error) => void };

/** A store whose requests wait until the test finishes them. */
export function makeManualStore() {
  const saves: Request<SavedMatch>[] = [];
  const abandoned: Request<Parameters<MatchStore['markAbandoned']>[0]>[] = [];
  const addTo = <T>(requests: Request<T>[]) => (details: T) =>
    new Promise<void>((finish, fail) => void requests.push({ details, finish, fail }));
  return { store: { load: async () => [], save: addTo(saves), markAbandoned: addTo(abandoned) } satisfies MatchStore, saves, abandoned };
}

type Filter = Record<string, unknown>;

/**
 * Does what MongoDB does with the requests that the store sends. Each write is
 * applied only when `land` is called, so a test can make a slow one arrive late.
 */
export function makeFakeCollection({ landAtOnce = true } = {}) {
  const documents = new Map<string, Record<string, unknown>>();
  const waiting: (() => void)[] = [];

  const matches = (document: Record<string, unknown>, filter: Filter): boolean =>
    Object.entries(filter).every(([field, wanted]) => {
      if (field === '$or') return (wanted as Filter[]).some((option) => matches(document, option));
      // "rematch.activeAt" means the activeAt field inside rematch, as in MongoDB.
      const value = field.split('.').reduce<unknown>((part, key) => (part as Record<string, unknown> | null)?.[key], document) as number;
      const { $lt, $gte } = wanted as { $lt?: number; $gte?: number };
      if ($lt !== undefined) return value < $lt;
      if ($gte !== undefined) return value >= $gte;
      return value === wanted;
    });
  const findOne = (filter: Filter) => [...documents.values()].find((document) => matches(document, filter));

  const later = (run: () => void) =>
    new Promise<void>((resolve, reject) => {
      const land = () => {
        try {
          resolve(run());
        } catch (error) {
          reject(error as Error);
        }
      };
      if (landAtOnce) land();
      else waiting.push(land);
    });

  const collection = {
    find: (filter: Filter) => ({
      toArray: async () => structuredClone([...documents.values()].filter((document) => matches(document, filter))),
    }),
    replaceOne: (filter: Filter, document: SavedMatch, { upsert = false } = {}) =>
      later(() => {
        if (!findOne(filter) && !upsert) return;
        if (!findOne(filter) && documents.has(document._id)) throw duplicateKey({ _id: 1 });
        const sameCode = { roomCode: document.roomCode, status: 'in_progress' };
        const other = [...documents.values()].find((saved) => saved._id !== document._id && matches(saved, sameCode));
        if (other && document.status === 'in_progress') throw duplicateKey({ roomCode: 1 });
        documents.set(document._id, structuredClone(document));
      }),
    updateOne: (filter: Filter, { $set }: { $set: object }) =>
      later(() => void Object.assign(findOne(filter) ?? {}, structuredClone($set))),
  } as unknown as GamesCollection;

  return { collection, find: (id: string) => documents.get(id) as SavedMatch | undefined, documents, waiting };
}

const duplicateKey = (keyPattern: object) =>
  Object.assign(new Error('E11000 duplicate key'), { name: 'MongoServerError', code: 11000, keyPattern });
