// Reads and writes the towerRuns collection in MongoDB: one climb for each player.
//
// It is private: a run has ratings, weights and everyone who waits on the later floors. Never
// send a document: tower/tower.ts copies the few fields that the player may see.

import mongoose, { type mongo } from 'mongoose';
import { accountKey, progressWithTower, type RunOwner, type SavedRun, type TowerProgress } from '../tower/tower.ts';
import type { SavedAccount } from './accountStore.ts';

/**
 * The rules. They get what is saved, and answer with what comes in its place, or null for no
 * change. A guest has no progress. May run more than once, so it must change nothing itself.
 */
export type ChangeRun = (run: SavedRun | null, progress: TowerProgress | null) => { run: SavedRun; progress: TowerProgress | null } | null;
export type ChangedRun = { run: SavedRun | null; account: SavedAccount | null };

export type TowerStore = {
  find: (ownerKey: string) => Promise<SavedRun | null>;
  /**
   * Changes a run in one step, and for a signed-in player the account with it. So no move
   * counts twice, and there is never a won fight without its XP. Null if the account is gone.
   */
  change: (owner: RunOwner, decide: ChangeRun) => Promise<ChangedRun | null>;
};

const findRuns = () => mongoose.connection.collection<SavedRun>('towerRuns');
const findAccounts = () => mongoose.connection.collection<SavedAccount>('accounts');

/** It also makes the collection, which a transaction needs. */
export async function createTowerIndexes(): Promise<void> {
  // MongoDB deletes each run when its expiresAt time comes.
  await findRuns().createIndexes([{ key: { expiresAt: 1 }, expireAfterSeconds: 0 }]);
}

/** How often a change starts again because another one was faster. */
const tries = 5;
const isDuplicate = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 11000;

export function createMongoTowerStore(): TowerStore {
  return {
    find: (ownerKey) => findRuns().findOne({ _id: ownerKey }),
    async change(owner, decide) {
      for (let round = 0; round < tries; round += 1) {
        try {
          const changed = owner.accountId === null ? await changeGuest(owner.key, decide) : await changeWithAccount(owner.key, owner.accountId, decide);
          if (changed !== 'again') return changed;
        } catch (error) {
          if (!isDuplicate(error)) throw error; // another request has just started the first run
        }
      }
      throw new Error('A run changed too often at the same moment.');
    },
  };
}

/** One document, so no transaction. The write counts only if the run is still the one that was read. */
async function changeGuest(key: string, decide: ChangeRun): Promise<ChangedRun | 'again'> {
  const run = await findRuns().findOne({ _id: key });
  const next = decide(run, null);
  if (!next) return { run, account: null };
  return (await write(run, next.run)) ? { run: next.run, account: null } : 'again';
}

/** As in dailyStore.ts: all of it happens, or none of it. It must never catch an error. */
async function changeWithAccount(key: string, accountId: string, decide: ChangeRun): Promise<ChangedRun | null | 'again'> {
  const session = await mongoose.connection.startSession();
  try {
    return await session.withTransaction(
      async () => {
        const account = await findAccounts().findOne({ _id: accountId }, { session });
        if (!account) return null;
        const run = await findRuns().findOne({ _id: key }, { session });
        const next = decide(run, progressWithTower(account));
        if (!next) return { run, account };
        if (!(await write(run, next.run, session))) return 'again' as const;
        if (next.progress) await findAccounts().updateOne({ _id: accountId }, { $set: next.progress }, { session });
        return { run: next.run, account: { ...account, ...next.progress } };
      },
      { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
    );
  } finally {
    await session.endSession();
  }
}

/** A move writes only the small part that changes. False if the saved run is another one by now. */
async function write(before: SavedRun | null, run: SavedRun, session?: mongo.ClientSession): Promise<boolean> {
  if (!before) {
    await findRuns().insertOne(run, { session });
    return true;
  }
  const { _id, runId, step } = before;
  const { matchedCount } =
    run.runId === runId
      ? await findRuns().updateOne({ _id, runId, step }, { $set: { step: run.step, state: run.state, expiresAt: run.expiresAt } }, { session })
      : await findRuns().replaceOne({ _id, runId, step }, run, { session });
  return matchedCount === 1;
}

/** For deleting an account. */
export async function removeRun(accountId: string): Promise<void> {
  await findRuns().deleteOne({ _id: accountKey(accountId) });
}
