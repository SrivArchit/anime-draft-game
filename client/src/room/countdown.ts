/**
 * The whole seconds to show. It works from the time that has passed, not from
 * counting ticks, because browsers slow down the timers of a tab in the background.
 */
export const secondsLeft = (remainingMs: number, receivedAt: number, now: number): number =>
  Math.ceil(Math.max(0, remainingMs - (now - receivedAt)) / 1_000);
