// Counts events, and says when there were too many.

import type { Limit } from '../config/game.ts';

/**
 * Allows a number of events, then none until the time is up. The time starts with
 * the first event. Asking again while blocked doesn't make the wait longer.
 */
export function createCounter({ max, perMs }: Limit, now: () => number) {
  let count = 0;
  let endsAt = 0;
  const hasEnded = () => now() >= endsAt;

  function allow(): boolean {
    if (hasEnded()) {
      count = 0;
      endsAt = now() + perMs;
    }
    if (count >= max) return false;
    count += 1;
    return true;
  }

  /** Takes back one that turned out not to count. */
  function undo(): void {
    if (!hasEnded()) count = Math.max(0, count - 1);
  }

  /** Whether the next one would be too many. Asking doesn't count. */
  const isFull = () => !hasEnded() && count >= max;

  return { allow, undo, hasEnded, isFull };
}

export type AddressLimiter = ReturnType<typeof createAddressLimiter>;

/** One counter for each address, or for any other text, such as an account's name. Addresses stay in memory only and are never logged. */
export function createAddressLimiter(limit: Limit, now: () => number) {
  const counters = new Map<string, ReturnType<typeof createCounter>>();

  function allow(address: string): boolean {
    const counter = counters.get(address) ?? createCounter(limit, now);
    counters.set(address, counter);
    return counter.allow();
  }

  /** An ended counter would start again from zero anyway. Without this, the list would grow forever. */
  function removeEnded(): void {
    for (const [address, counter] of counters) {
      if (counter.hasEnded()) counters.delete(address);
    }
  }

  return {
    allow,
    undo: (address: string): void => counters.get(address)?.undo(),
    isFull: (address: string): boolean => counters.get(address)?.isFull() ?? false,
    removeEnded,
    size: () => counters.size,
  };
}
