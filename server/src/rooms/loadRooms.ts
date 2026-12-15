// Turns saved matches back into rooms when the server starts.

import { roomTimes } from '../config/game.ts';
import type { CharacterCatalogue } from '../persistence/characterCatalogue.ts';
import { describeError, restoreRoom, savedMatchSchema, SavedMatchError } from '../persistence/savedMatch.ts';
import type { MatchStore } from './matchSaver.ts';
import type { Room } from './room.ts';

type Options = { store: MatchStore; catalogue: CharacterCatalogue; now: number };

/**
 * Throws if the database can't be read. The caller must then try again, and
 * never treat it as "there are no matches": players would lose their sessions.
 */
export async function loadRooms({ store, catalogue, now }: Options): Promise<Room[]> {
  const oldest = new Date(now - roomTimes.keepSavedMs);
  const rooms: Room[] = [];

  for (const document of await store.load(oldest)) {
    try {
      rooms.push(readRoom(document, catalogue, oldest));
    } catch (error) {
      // One bad match must not stop the others from loading.
      const { _id: gameId, version } = document;
      console.warn(`The saved match ${gameId} was not loaded: ${describeError(error)}`);
      const nextVersion = Number.isInteger(version) ? Number(version) + 1 : 1;
      await store.markAbandoned({ gameId, version: nextVersion, time: now });
    }
  }
  return rooms;
}

function readRoom(document: unknown, catalogue: CharacterCatalogue, oldest: Date): Room {
  const record = savedMatchSchema.safeParse(document);
  if (!record.success) throw SavedMatchError.from(record.error);
  if (record.data.status === 'in_progress' && record.data.updatedAt < oldest) {
    throw new SavedMatchError('It was saved too long ago.');
  }
  return restoreRoom(record.data, catalogue);
}
