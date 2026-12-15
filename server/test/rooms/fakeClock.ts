import assert from 'node:assert/strict';
import type { Schedule } from '../../src/rooms/roomService.ts';

/** A clock that only moves when a test moves it, so no test waits for real seconds. */
export type FakeClock = {
  /** The current time. Setting it moves the time without running any timer. */
  now: number;
  schedule: Schedule;
  /** How many milliseconds are left on each timer that is set. */
  pending: () => number[];
  /** How many timers have run so far. */
  runs: () => number;
  /** Moves the time forward and runs every timer that comes due on the way. */
  advance: (milliseconds: number) => void;
  /** Runs the next timer too soon, as a real timer sometimes does. */
  fireEarly: (milliseconds: number) => void;
};

type Timer = { at: number; run: () => void };

export function makeFakeClock(): FakeClock {
  const timers = new Set<Timer>();
  let runs = 0;

  const findNext = (): Timer | undefined => [...timers].sort((a, b) => a.at - b.at)[0];

  function runTimer(timer: Timer): void {
    timers.delete(timer);
    runs += 1;
    timer.run();
  }

  const clock: FakeClock = {
    now: 1_000_000,
    schedule(run, delayMs) {
      const timer = { at: clock.now + delayMs, run };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
    pending: () => [...timers].map(({ at }) => at - clock.now),
    runs: () => runs,
    advance(milliseconds) {
      const end = clock.now + milliseconds;
      const runsBefore = runs;
      for (let next = findNext(); next && next.at <= end; next = findNext()) {
        assert.ok(runs - runsBefore < 1_000, 'a timer keeps setting itself again');
        clock.now = Math.max(clock.now, next.at);
        runTimer(next);
      }
      clock.now = end;
    },
    fireEarly(milliseconds) {
      const next = findNext();
      assert.ok(next, 'expected a timer');
      clock.now = next.at - milliseconds;
      runTimer(next);
    },
  };
  return clock;
}
