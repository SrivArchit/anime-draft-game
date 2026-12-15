// Saves each match after every change, without making the game wait.
//
// Each room writes one save at a time, and always its newest state. Changes made
// during a save are covered by one more save after it.

import { saving } from '../config/game.ts';
import { buildSavedMatch, SavedMatchError, type SavedMatch } from '../persistence/savedMatch.ts';
import type { Room } from './room.ts';
import type { Schedule } from './roomService.ts';

export type MatchStore = {
  /** Does nothing if the stored match has the same version or a newer one. */
  save: (record: SavedMatch) => Promise<void>;
  /** Ends a match that can't go on. Does nothing if it has already ended. */
  markAbandoned: (details: { gameId: string; version: number; time: number }) => Promise<void>;
};

export type MatchSaver = ReturnType<typeof createMatchSaver>;

type Queue = {
  /** The save that is running now. */
  current: Promise<void> | null;
  /** The room has changed since the last save began. */
  hasChanges: boolean;
  failures: number;
  cancelRetry: (() => void) | null;
};

type Options = { store: MatchStore; now: () => number; schedule: Schedule };

class SaveTimeoutError extends Error {
  override name = 'SaveTimeoutError';
}

export function createMatchSaver({ store, now, schedule }: Options) {
  const queues = new Map<Room, Queue>();

  /** Call this after every change to a match. It never throws. */
  function save(room: Room): void {
    const queue = queues.get(room) ?? { current: null, hasChanges: false, failures: 0, cancelRetry: null };
    queues.set(room, queue);
    queue.hasChanges = true;
    startNext(room, queue);
  }

  function startNext(room: Room, queue: Queue): void {
    // A room that was closed has no queue any more, so its saves stop here.
    if (queues.get(room) !== queue) return;
    if (queue.current || queue.cancelRetry || !queue.hasChanges) return;
    queue.hasChanges = false;
    queue.current = write(room, queue).then(() => {
      queue.current = null;
      startNext(room, queue);
    });
  }

  async function write(room: Room, queue: Queue): Promise<void> {
    try {
      // Built before the first await, so no change can land halfway through it.
      const record = buildSavedMatch(room, now());
      await withTimeLimit(store.save(record));
      queue.failures = 0;
    } catch (error) {
      logFailure(room, 'save the match', error);
      if (queues.get(room) !== queue) return;
      queue.failures += 1;
      queue.hasChanges = true;
      const delayMs = Math.min(saving.firstRetryMs * 2 ** (queue.failures - 1), saving.longestRetryMs);
      queue.cancelRetry = schedule(() => {
        queue.cancelRetry = null;
        startNext(room, queue);
      }, delayMs);
    }
  }

  /** The room is gone from memory, so nothing is saved or tried again for it. */
  function forget(room: Room): void {
    queues.get(room)?.cancelRetry?.();
    queues.delete(room);
  }

  /**
   * The match broke and its room is closing. The half-changed match isn't saved.
   * Its stored copy is marked abandoned, so a restart doesn't bring it back.
   */
  function abandon(room: Room): void {
    const { gameId } = room;
    const current = queues.get(room)?.current;
    // One version higher than the room ever had, so a slow save can't undo this.
    const version = room.version + 1;
    forget(room);
    if (gameId === null) return;

    void (async () => {
      try {
        await current; // the match may not be stored yet
        await withTimeLimit(store.markAbandoned({ gameId, version, time: now() }));
      } catch (error) {
        logFailure(room, 'mark the match abandoned', error);
      }
    })();
  }

  /** Cancels every retry, for when the server shuts down. */
  function stop(): void {
    for (const room of [...queues.keys()]) forget(room);
  }

  /** Stops waiting after a while. The work may still finish later, so the store checks versions. */
  function withTimeLimit(work: Promise<void>): Promise<void> {
    return new Promise((resolve, reject) => {
      const cancel = schedule(() => reject(new SaveTimeoutError()), saving.timeLimitMs);
      void work.then(resolve, reject).finally(cancel);
    });
  }

  return { save, forget, abandon, stop };
}

/** MongoDB's error messages can contain the whole match, so only the name and the code are logged. */
function logFailure({ roomCode }: Room, action: string, error: unknown): void {
  console.error(`Room ${roomCode} could not ${action}: ${describe(error)}`);
}

function describe(error: unknown): string {
  if (error instanceof SavedMatchError) return error.message;
  if (!(error instanceof Error)) return 'Something that is not an Error was thrown.';
  const { code } = error as { code?: unknown };
  return typeof code === 'number' ? `${error.name} (code ${code})` : error.name;
}
