// Reads and writes the dailies and questionStats collections in MongoDB.
//
// Both are private. A daily holds the right answers, also of questions that are still to come.
// Never send a document: daily/daily.ts copies the few fields that the player may see.

import mongoose from 'mongoose';
import type { SavedDaily } from '../daily/daily.ts';
import type { QuestionStats, StatChange } from '../daily/stats.ts';
import { progressOf, type Progress } from '../xp/awards.ts';
import type { SavedAccount } from './accountStore.ts';

/** `_id` is the character and the attribute, so there is one for each. */
export type SavedStats = Partial<QuestionStats> & { _id: string; characterId: string; attributeKey: string };

/** The rules. They get what is saved, and answer with what comes in its place, or null for no change. */
export type ChangeDaily = (daily: SavedDaily, progress: Progress) => { daily: SavedDaily; progress: Progress | null } | null;

export type DailyStore = {
  find: (dailyId: string) => Promise<SavedDaily | null>;
  /** Saves it, unless there is one for this account and day by now. Returns the one that is saved. */
  create: (daily: SavedDaily) => Promise<SavedDaily>;
  /**
   * Changes a daily and its account in one step, so there is never an answer without its XP,
   * and never the XP twice. `decide` may run more than once. Null if one of them is gone.
   */
  change: (dailyId: string, accountId: string, decide: ChangeDaily) => Promise<{ daily: SavedDaily; account: SavedAccount } | null>;
  addStats: (changes: StatChange[]) => Promise<void>;
};

const findDailies = () => mongoose.connection.collection<SavedDaily>('dailies');
const findStats = () => mongoose.connection.collection<SavedStats>('questionStats');
const findAccounts = () => mongoose.connection.collection<SavedAccount>('accounts');

export const statsIdOf = ({ characterId, attributeKey }: Pick<StatChange, 'characterId' | 'attributeKey'>): string => `${characterId}:${attributeKey}`;

/** Called only when accounts are on. It also makes the collection, which a transaction needs. */
export async function createDailyIndexes(): Promise<void> {
  await findDailies().createIndexes([
    { key: { accountId: 1 } },
    // MongoDB deletes each day's questions when their expiresAt time comes.
    { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  ]);
}

export function createMongoDailyStore(): DailyStore {
  return {
    find: (dailyId) => findDailies().findOne({ _id: dailyId }),
    async create(daily) {
      // $setOnInsert writes only if there is none, so two tabs that start at once get the same questions.
      const { _id, ...rest } = daily;
      const saved = await findDailies().findOneAndUpdate({ _id }, { $setOnInsert: rest }, { upsert: true, returnDocument: 'after' });
      return saved ?? daily;
    },
    /** A transaction, as in xpStore.ts: all of it happens, or none of it. It must never catch an error. */
    async change(dailyId, accountId, decide) {
      const session = await mongoose.connection.startSession();
      try {
        return await session.withTransaction(
          async () => {
            const account = await findAccounts().findOne({ _id: accountId }, { session });
            const daily = await findDailies().findOne({ _id: dailyId, accountId }, { session });
            if (!account || !daily) return null;
            const next = decide(daily, progressOf(account));
            if (!next) return { daily, account };
            await findDailies().replaceOne({ _id: dailyId }, next.daily, { session });
            if (next.progress) await findAccounts().updateOne({ _id: accountId }, { $set: next.progress }, { session });
            return { daily: next.daily, account: { ...account, ...next.progress } };
          },
          { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
        );
      } finally {
        await session.endSession();
      }
    },
    async addStats(changes) {
      if (changes.length === 0) return;
      await findStats().bulkWrite(
        changes.map(({ characterId, attributeKey, add }) => ({
          updateOne: { filter: { _id: statsIdOf({ characterId, attributeKey }) }, update: { $inc: add, $setOnInsert: { characterId, attributeKey } }, upsert: true },
        })),
        { ordered: false },
      );
    },
  };
}

/** For deleting an account. The counts in questionStats never say who answered, so they stay. */
export async function removeDailies(accountId: string): Promise<void> {
  await findDailies().deleteMany({ accountId });
}
