// One small document that says which server holds the rooms. Only a server with HANDOVER=on
// uses it. handover.ts has the rules.
//
// Every time in it comes from MongoDB's own clock ($$NOW), because two servers on two
// computers may not agree on the time.

import mongoose from 'mongoose';
import { handover } from '../config/game.ts';

export type HolderStore = {
  /** True: this server holds the rooms now. False: another one does, and has been asked for them. */
  claim: (id: string) => Promise<boolean>;
  /** The holder says that it is still here. "asked": another server wants the rooms. "lost": another one has them. */
  renew: (id: string, isOpen: boolean) => Promise<'held' | 'asked' | 'lost'>;
  /** Leaves the rooms to whoever asks next. Does nothing if this server doesn't hold them. */
  release: (id: string) => Promise<void>;
  /** Whether a server holds the rooms, has opened its port and is still running. */
  hasOpenHolder: () => Promise<boolean>;
};

type SavedHolder = { _id: 'rooms'; holder: string | null; seenAt: Date; isOpen: boolean; askedAt: Date | null };

const findHolders = () => mongoose.connection.collection<SavedHolder>('roomHolder');
const _id = 'rooms';

/** Only a test passes other times. */
export function createMongoHolderStore({ staleMs, askedMs }: Pick<typeof handover, 'staleMs' | 'askedMs'> = handover): HolderStore {
  const staleSince = { $subtract: ['$$NOW', staleMs] };
  return {
    // MongoDB reads and writes the document in one step, so two servers can't both get the rooms.
    async claim(id) {
      const own = { $literal: id };
      const isFree = { $or: [{ $eq: [{ $ifNull: ['$holder', null] }, null] }, { $eq: ['$holder', own] }, { $lt: ['$seenAt', staleSince] }] };
      const changes = {
        holder: { $cond: [isFree, own, '$holder'] },
        seenAt: { $cond: [isFree, '$$NOW', '$seenAt'] },
        isOpen: { $cond: [isFree, false, '$isOpen'] },
        askedAt: { $cond: [isFree, null, '$$NOW'] },
      };
      try {
        const saved = await findHolders().findOneAndUpdate({ _id }, [{ $set: changes }], { upsert: true, returnDocument: 'after' });
        return saved?.holder === id;
      } catch (error) {
        // Two servers made the very first document at the same moment. The other one was faster.
        if ((error as { code?: unknown }).code === 11000) return false;
        throw error;
      }
    },

    async renew(id, isOpen) {
      const saved = await findHolders().findOneAndUpdate({ _id, holder: id }, [{ $set: { seenAt: '$$NOW', isOpen } }], { returnDocument: 'after' });
      if (!saved) return 'lost';
      // A server that asked and then crashed doesn't ask any more.
      return saved.askedAt && saved.seenAt.getTime() - saved.askedAt.getTime() < askedMs ? 'asked' : 'held';
    },

    async release(id) {
      await findHolders().updateOne({ _id, holder: id }, { $set: { holder: null, isOpen: false } });
    },

    hasOpenHolder: async () => (await findHolders().findOne({ _id, holder: { $ne: null }, isOpen: true, $expr: { $gte: ['$seenAt', staleSince] } })) !== null,
  };
}
