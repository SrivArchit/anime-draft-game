// Reads and writes the games collection in MongoDB.

import mongoose from 'mongoose';
import type { MatchStore } from '../rooms/matchSaver.ts';
import { findExpiry, type SavedMatch } from './savedMatch.ts';

const findGames = () => mongoose.connection.collection<SavedMatch>('games');

/** The parts of the collection that the store uses. Tests pass a stand-in. */
export type GamesCollection = Pick<ReturnType<typeof findGames>, 'find' | 'replaceOne' | 'updateOne'>;

export async function createGameIndexes(): Promise<void> {
  await findGames().createIndexes([
    // Two live matches can't share a code. Old matches may keep the same one.
    { key: { roomCode: 1 }, unique: true, partialFilterExpression: { status: 'in_progress' } },
    // MongoDB deletes each match when its expiresAt time comes.
    { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  ]);
}

export function createMongoMatchStore(games: GamesCollection = findGames()): MatchStore {
  return {
    // A finished match whose players are getting ready for a rematch counts from their last change.
    load: (finishedAfter) =>
      games
        .find({
          $or: [
            { status: 'in_progress' },
            { status: 'finished', completedAt: { $gte: finishedAfter } },
            { status: 'finished', 'rematch.activeAt': { $gte: finishedAfter } },
          ],
        })
        .toArray(),

    /**
     * $lt means "less than". The stored match is replaced only if it is older, and
     * MongoDB checks and writes in one step. A slow old save can't undo a newer one.
     * In a Bid war, what a side sets in secret changes the match but not its version, which
     * the other side could count. Such a save has the same version and a later time.
     */
    async save(record) {
      try {
        await games.replaceOne({ _id: record._id, $or: [{ version: { $lt: record.version } }, { version: record.version, updatedAt: { $lt: record.updatedAt } }] }, record, { upsert: true });
      } catch (error) {
        // upsert adds the match if the search found nothing. If MongoDB then says
        // the ID is taken, the stored match is this version or a newer one.
        if (!isDuplicateId(error)) throw error;
      }
    },

    async markAbandoned({ gameId, version, time }) {
      const changes = {
        status: 'abandoned',
        endReason: 'abandoned',
        version,
        turn: null,
        round: null,
        updatedAt: new Date(time),
        completedAt: new Date(time),
        expiresAt: findExpiry(time),
      } as const;
      // A match that already ended keeps its results.
      await games.updateOne({ _id: gameId, status: 'in_progress' }, { $set: changes });
    },
  };
}

/** 11000 is MongoDB's code for a value that must be unique. A taken room code has it too, and that is a real problem. */
function isDuplicateId(error: unknown): boolean {
  const { code, keyPattern } = (error ?? {}) as { code?: unknown; keyPattern?: Record<string, unknown> };
  return code === 11000 && keyPattern?._id !== undefined;
}
