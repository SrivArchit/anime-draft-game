// Turns saved matches back into rooms when the server starts.

import { roomTimes } from '../config/game.ts';
import type { CharacterCatalogue } from '../persistence/characterCatalogue.ts';
import {
  describeError,
  restoreRoom,
  savedMatchSchema,
  SavedMatchError,
  type SavedMatch,
} from '../persistence/savedMatch.ts';
import type { MatchStore, StoredDocument } from './matchSaver.ts';
import type { Room } from './room.ts';

type Options = { store: MatchStore; catalogue: CharacterCatalogue; now: number };

/**
 * Throws if the database can't be read. The caller must then try again, and
 * never treat it as "there are no matches": players would lose their sessions.
 */
export async function loadRooms({ store, catalogue, now }: Options): Promise<Room[]> {
  const oldest = new Date(now - roomTimes.keepSavedMs);
  // A room that played a rematch has a document for each match. Only its newest comes back.
  const newest = new Map<string, SavedMatch>();

  for (const document of await store.load(oldest)) {
    try {
      const record = readRecord(document);
      const other = newest.get(record.roomCode);
      if (!other || isNewer(record, other)) newest.set(record.roomCode, record);
    } catch (error) {
      await giveUp(document, error);
    }
  }

  const rooms: Room[] = [];
  for (const record of newest.values()) {
    try {
      if (record.status === 'in_progress' && record.updatedAt < oldest) {
        throw new SavedMatchError('It was saved too long ago.');
      }
      rooms.push(restoreRoom(record, catalogue));
    } catch (error) {
      await giveUp(record, error);
    }
  }
  return rooms;

  /** One bad match must not stop the others from loading. */
  async function giveUp({ _id: gameId, version }: StoredDocument, error: unknown): Promise<void> {
    console.warn(`The saved match ${gameId} was not loaded: ${describeError(error)}`);
    const nextVersion = Number.isInteger(version) ? Number(version) + 1 : 1;
    await store.markAbandoned({ gameId, version: nextVersion, time: now });
  }
}

/** The later start wins. Within one room, a rematch can start in the same millisecond, but has a higher number. */
const isNewer = (record: SavedMatch, other: SavedMatch): boolean =>
  record.startedAt.getTime() === other.startedAt.getTime()
    ? record.matchNumber > other.matchNumber
    : record.startedAt > other.startedAt;

export function readRecord(document: unknown): SavedMatch {
  const record = savedMatchSchema.safeParse(document);
  if (!record.success) throw SavedMatchError.from(record.error);
  return record.data;
}
