// Times how quickly the server answers, so the page can say when the connection is slow and
// the player knows it isn't the game. Every 5 seconds while connected it sends check_connection,
// which changes nothing on the server, and it tells the server how long its last one took.

import type { ClientToServerEvents, ServerToClientEvents } from '@anime-draft/shared';
import type { Socket } from 'socket.io-client';

export const checkEveryMs = 5_000;
/** A check that takes this long, or is still waiting after it, makes the connection slow. */
export const slowMs = 1_000;
/** A check with no answer by then counts as a slow one. The connection's own timeout ends it soon after. */
const giveUpMs = 10_000;

type Options = {
  socket: Socket<ServerToClientEvents, ClientToServerEvents>;
  now: () => number;
};

export function createConnectionCheck({ socket, now }: Options) {
  let isSlow = false;
  /** The last two checks, in milliseconds. One slow check keeps the hint for about 10 seconds. */
  let recent: number[] = [];
  let lastMs: number | null = null;
  /** When the check that is waiting for its answer was sent. */
  let sentAt: number | null = null;
  const listeners = new Set<() => void>();

  function show(slow: boolean): void {
    if (slow === isSlow) return;
    isSlow = slow;
    for (const listener of listeners) listener();
  }

  function check(): void {
    if (!socket.connected || sentAt !== null) return;
    const started = now();
    sentAt = started;
    socket.timeout(giveUpMs).emit('check_connection', { lastMs }, (problem: Error | null) => {
      if (sentAt !== started) return; // the connection closed and opened again since
      sentAt = null;
      const took = problem ? giveUpMs : Math.round(now() - started);
      lastMs = Math.min(took, giveUpMs);
      recent = [...recent, took].slice(-2);
      show(recent.some((ms) => ms >= slowMs));
    });
    // A check still waiting after a second already says enough.
    setTimeout(() => void (sentAt === started && show(true)), slowMs);
  }

  // A new connection starts afresh. The page says "Reconnecting" while there is none.
  socket.on('connect', () => {
    sentAt = null;
    recent = [];
    show(false);
    check();
  });
  socket.on('disconnect', () => {
    sentAt = null;
    recent = [];
    show(false);
  });
  setInterval(check, checkEveryMs);

  return {
    isSlow: () => isSlow,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
