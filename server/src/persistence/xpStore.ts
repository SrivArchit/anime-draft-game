// Adds XP to accounts in MongoDB, and remembers which match gave whom what.
//
// The xpEvents collection is private, as almost everything in accounts is. Never send a document.

import mongoose from 'mongoose';
import type { StoredDocument } from '../rooms/matchSaver.ts';
import { progressOf, type Progress, type XpEvent } from '../xp/awards.ts';
import type { SavedAccount } from './accountStore.ts';
import type { SavedMatch } from './savedMatch.ts';

export type XpKey = { eventId: string; accountId: string; day: string };

/** The rules. They get what the account has, and what that day already gave it. */
export type Decide = (progress: Progress, today: XpEvent[]) => { progress: Progress; event: XpEvent };

export type XpStore = {
  /**
   * Adds one match to one account. The event and the account change in one step, so there is
   * never one without the other. If the match has already counted, nothing changes, and the
   * answer is what it gave then. Null if the account is gone. `decide` may run more than once.
   */
  give: (key: XpKey, decide: Decide) => Promise<{ event: XpEvent; account: SavedAccount } | null>;
  /** Finished matches with players who may still wait for their XP. */
  findDue: () => Promise<StoredDocument[]>;
  /** Everyone in this match has their XP. */
  settle: (gameId: string) => Promise<void>;
  findAccounts: (accountIds: string[]) => Promise<SavedAccount[]>;
  findEvents: (eventIds: string[]) => Promise<XpEvent[]>;
};

const findAccounts = () => mongoose.connection.collection<SavedAccount>('accounts');
const findEvents = () => mongoose.connection.collection<XpEvent>('xpEvents');
const findGames = () => mongoose.connection.collection<SavedMatch>('games');

/** Called only when accounts are on. It also makes the collection, which a transaction needs. */
export async function createXpIndexes(): Promise<void> {
  await findEvents().createIndexes([
    { key: { accountId: 1, day: 1 } },
    // MongoDB deletes each event when its expiresAt time comes.
    { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  ]);
  // Holds only the few matches that still owe someone XP.
  await findGames().createIndexes([{ key: { xpDue: 1 }, partialFilterExpression: { xpDue: true } }]);
}

export function createMongoXpStore(): XpStore {
  return {
    /**
     * A transaction: all of it happens, or none of it. If something else changes the account at
     * the same moment, MongoDB stops one of the two, and the driver runs this function again
     * with the new values. So it must never catch an error, and every request needs the session.
     */
    async give({ eventId, accountId, day }, decide) {
      const session = await mongoose.connection.startSession();
      try {
        return await session.withTransaction(
          async () => {
            const account = await findAccounts().findOne({ _id: accountId }, { session });
            if (!account) return null;
            const known = await findEvents().findOne({ _id: eventId }, { session });
            if (known) return { event: known, account };
            const today = await findEvents().find({ accountId, day }, { session }).toArray();
            const { progress, event } = decide(progressOf(account), today);
            await findEvents().insertOne(event, { session });
            await findAccounts().updateOne({ _id: accountId }, { $set: progress }, { session });
            return { event, account: { ...account, ...progress } };
          },
          { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
        );
      } finally {
        await session.endSession();
      }
    },

    findDue: () => findGames().find({ xpDue: true }).toArray(),
    async settle(gameId) {
      await findGames().updateOne({ _id: gameId, xpDue: true }, { $set: { xpDue: false } });
    },
    findAccounts: (accountIds) => findAccounts().find({ _id: { $in: accountIds } }).toArray(),
    findEvents: (eventIds) => findEvents().find({ _id: { $in: eventIds } }).toArray(),
  };
}

/** For deleting an account: its events, and its ID in the events of others. */
export async function removeXpEvents(accountId: string): Promise<void> {
  await findEvents().deleteMany({ accountId });
  await findEvents().updateMany({ opponentIds: accountId }, { $pull: { opponentIds: accountId } });
}
