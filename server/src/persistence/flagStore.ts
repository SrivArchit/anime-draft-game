// Reads and writes the flags collection: "this feels wrong" about one pick.
//
// A flag holds no name and no rating. It never changes a rating by itself:
// `npm run flags` lists them, and a person decides.

import type { ClashLabelKey } from '@anime-draft/shared';
import mongoose from 'mongoose';

export type FlagDirection = 'better' | 'worse';

export type Flag = {
  /** The character's Id, as in the sheet. */
  characterId: string;
  attributeKey: string;
  direction: FlagDirection;
  /** The match. */
  gameId: string;
  /** The pick within the match. One character can be dealt twice in a long match. */
  turnId: number;
  /** The seat of the player who flagged it, which says who without a name. */
  seat: number;
  /**
   * After a Clash: the characters this pick was up against in its round, and how close it
   * was. Null in every other way to win, and missing from flags saved before there was one.
   */
  clash: { againstIds: string[]; label: ClashLabelKey } | null;
  flaggedAt: Date;
};

/** One flag per player per pick. */
export type FlagKey = Pick<Flag, 'gameId' | 'turnId' | 'seat'>;

export type FlagStore = {
  /** Saves the flag, or replaces this player's earlier flag on the same pick. */
  save: (flag: Flag) => Promise<void>;
  /** Takes this player's flag on the pick back. Does nothing if there is none. */
  remove: (key: FlagKey) => Promise<void>;
};

const findFlags = () => mongoose.connection.collection<Flag>('flags');

/** The parts of the collection that the store uses. Tests pass a stand-in. */
export type FlagsCollection = Pick<ReturnType<typeof findFlags>, 'updateOne' | 'deleteOne'>;

export async function createFlagIndexes(): Promise<void> {
  await findFlags().createIndexes([{ key: { gameId: 1, turnId: 1, seat: 1 }, unique: true }]);
}

export function createMongoFlagStore(flags: FlagsCollection = findFlags()): FlagStore {
  const filterOf = ({ gameId, turnId, seat }: FlagKey) => ({ gameId, turnId, seat });
  return {
    async save(flag) {
      const { characterId, attributeKey, direction, flaggedAt, clash } = flag;
      const copiedClash = clash && { againstIds: [...clash.againstIds], label: clash.label };
      // upsert adds the flag if this player has none on the pick yet.
      await flags.updateOne(
        filterOf(flag),
        { $set: { ...filterOf(flag), characterId, attributeKey, direction, flaggedAt, clash: copiedClash } },
        { upsert: true },
      );
    },
    async remove(key) {
      await flags.deleteOne(filterOf(key));
    },
  };
}
