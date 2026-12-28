// Saves each match after every change, without making the game wait.
//
// Each room writes one save at a time, and always its newest state. Changes made
// during a save are covered by one more save after it.
//
// A rematch gives the room a new match. The finished one is written first, as it was
// when the rematch started. Until then its stored copy could still say in_progress,
// and two live matches can't share a room code.

import { saving } from '../config/game.ts';
import { buildSavedMatch, describeError, type SavedMatch } from '../persistence/savedMatch.ts';
import type { Room } from './room.ts';
import type { Schedule } from './roomService.ts';

/** A match as the database returned it, before any check. */
export type StoredDocument = { _id: string; version?: unknown };

export type MatchStore = {
  /** Every live match, and those that finished after the given time. Throws if the database can't be read. */
  load: (finishedAfter: Date) => Promise<StoredDocument[]>;
  /** Does nothing if the stored match has the same version or a newer one. */
  save: (record: SavedMatch) => Promise<void>;
  /** Ends a match that can't go on. Does nothing if it has already ended. */
  markAbandoned: (details: { gameId: string; version: number; time: number }) => Promise<void>;
};

export type MatchSaver = ReturnType<typeof createMatchSaver>;

type Queue = {
  /** The save that is running now. */
  current: Promise<void> | null;
  /** Finished matches of this room that must be written before its newest state. */
  finals: SavedMatch[];
  /** The room has changed since the last save began. */
  hasChanges: boolean;
  failures: number;
  cancelRetry: (() => void) | null;
  /** Tells a server that is shutting down that everything is saved. */
  onDone: () => void;
};

type Options = { store: MatchStore; now: () => number; schedule: Schedule };

/** The newest save that ended: how long it took, when it ended, and whether it worked. For the status line. */
export type SaveReport = { tookMs: number; endedAt: number; ok: boolean };

class SaveTimeoutError extends Error {
  override name = 'SaveTimeoutError';
}

export function createMatchSaver({ store, now, schedule }: Options) {
  const queues = new Map<Room, Queue>();
  let last: SaveReport | null = null;
  let failedSinceReport = 0;

  /** Call this after every change to a match. It never throws. */
  function save(room: Room): void {
    const queue = findQueue(room);
    queue.hasChanges = true;
    startNext(room, queue);
  }

  /** Call this just before a rematch replaces the room's match. It never throws. */
  function finish(room: Room): void {
    try {
      const queue = findQueue(room);
      queue.finals.push(buildSavedMatch(room, now()));
      startNext(room, queue);
    } catch (error) {
      logFailure(room, 'save the finished match', error);
    }
  }

  function findQueue(room: Room): Queue {
    const queue = queues.get(room) ?? {
      current: null,
      finals: [],
      hasChanges: false,
      failures: 0,
      cancelRetry: null,
      onDone: () => {},
    };
    queues.set(room, queue);
    return queue;
  }

  function startNext(room: Room, queue: Queue): void {
    // A room that was closed has no queue any more, so its saves stop here.
    if (queues.get(room) !== queue) return;
    if (queue.current || queue.cancelRetry) return;
    const [final] = queue.finals;
    if (!final && !queue.hasChanges) return queue.onDone();
    if (!final) queue.hasChanges = false;
    queue.current = write(room, queue, final).then(() => {
      queue.current = null;
      startNext(room, queue);
    });
  }

  async function write(room: Room, queue: Queue, final: SavedMatch | undefined): Promise<void> {
    try {
      // Built before the first await, so no change can land halfway through it.
      const record = final ?? buildSavedMatch(room, now());
      const startedAt = now();
      let ok = false;
      try {
        await withTimeLimit(store.save(record), saving.timeLimitMs);
        ok = true;
      } finally {
        last = { tookMs: now() - startedAt, endedAt: now(), ok };
      }
      if (final) queue.finals.shift();
      queue.failures = 0;
    } catch (error) {
      failedSinceReport += 1;
      logFailure(room, 'save the match', error);
      if (queues.get(room) !== queue) return;
      queue.failures += 1;
      if (!final) queue.hasChanges = true;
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
    const finals = queues.get(room)?.finals ?? [];
    // One version higher than the room ever had, so a slow save can't undo this.
    const version = room.version + 1;
    forget(room);
    if (gameId === null) return;

    void (async () => {
      try {
        await current; // the match may not be stored yet
        // A finished match before this one still gets its results stored.
        for (const record of finals) await withTimeLimit(store.save(record), saving.timeLimitMs);
        await withTimeLimit(store.markAbandoned({ gameId, version, time: now() }), saving.timeLimitMs);
      } catch (error) {
        logFailure(room, 'mark the match abandoned', error);
      }
    })();
  }

  /**
   * For a server that is shutting down. Finishes every save, but gives up after 10
   * seconds. Nothing may change a match after this is called.
   */
  async function saveAll(): Promise<void> {
    const unsaved = new Set<Room>();
    const saves = [...queues].map(
      ([room, queue]) =>
        new Promise<void>((resolve) => {
          unsaved.add(room);
          queue.onDone = () => {
            unsaved.delete(room);
            resolve();
          };
          // Try now, instead of waiting for the next retry. If that fails, the next one comes
          // after a second again, not after the 30 seconds it may have grown to.
          queue.cancelRetry?.();
          queue.cancelRetry = null;
          queue.failures = 0;
          startNext(room, queue);
        }),
    );

    try {
      await withTimeLimit(Promise.all(saves), saving.shutdownLimitMs);
    } catch {
      const codes = [...unsaved].map(({ roomCode }) => roomCode);
      console.error(`Not every match was saved before the server stopped: ${codes.join(', ')}`);
    }
    for (const room of [...queues.keys()]) forget(room);
  }

  /** Stops waiting after a while. The work may still finish later, so the store checks versions. */
  function withTimeLimit(work: Promise<unknown>, limitMs: number): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const cancel = schedule(() => reject(new SaveTimeoutError()), limitMs);
      void work.then(resolve, reject).finally(cancel);
    });
  }

  /** The newest save, and how many failed since the last report. Only the status line asks. */
  function takeReport(): { last: SaveReport | null; failed: number } {
    const failed = failedSinceReport;
    failedSinceReport = 0;
    return { last, failed };
  }

  return { save, finish, forget, abandon, saveAll, takeReport };
}

function logFailure({ roomCode }: Room, action: string, error: unknown): void {
  console.error(`Room ${roomCode} could not ${action}: ${describeError(error)}`);
}
