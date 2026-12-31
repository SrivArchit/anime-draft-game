// Only one server at a time may hold the rooms.
//
// On an update, the host starts the new server while the old one still runs. If both held
// the rooms, each would play its own copy of every match. So the new server asks for the
// rooms through the database. The old one stops its matches, saves them and lets go. Only
// then does the new one load them.
//
// The holder says every 2 seconds that it is still here. After a crash it goes quiet, and
// the next server takes the rooms without asking.

import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { handover, saving } from './config/game.ts';
import type { HolderStore } from './persistence/holderStore.ts';
import { describeError } from './persistence/savedMatch.ts';
import type { MatchStore } from './rooms/matchSaver.ts';
import type { Schedule } from './rooms/roomService.ts';
import { withTimeLimit } from './timeLimit.ts';

export type HandoverTimes = typeof handover;
export type Handover = ReturnType<typeof createHandover>;

type Options = { store: HolderStore; schedule: Schedule; times?: HandoverTimes };
type Listener = {
  /** Another server wants the rooms. Save everything, then call release. */
  asked: () => void;
  /** Another server already has them, because this one was silent for too long. */
  lost: () => void;
};

export function createHandover({ store, schedule, times = handover }: Options) {
  const id = randomUUID();
  let isHeld = false;
  let isOpen = false;
  let isBeating = false;
  let isAsked = false;
  /** Until then nobody can have taken the rooms. Counted by a clock that never jumps. */
  let safeUntil = 0;
  let listener: Listener | null = null;

  const limited = <Result>(work: Promise<Result>) => withTimeLimit(work, saving.timeLimitMs, schedule);

  /** Returns once this server holds the rooms. Throws if the database can't be reached. */
  async function take(): Promise<void> {
    let hasWaited = false;
    for (;;) {
      const askedAt = performance.now();
      if (await limited(store.claim(id))) {
        safeUntil = askedAt + times.safeMs;
        isHeld = true;
        if (!isBeating) void beat();
        return;
      }
      if (!hasWaited) console.log('Another server still holds the rooms. Asking it for them.');
      hasWaited = true;
      await wait(times.askMs);
    }
  }

  /** Never throws. */
  async function beat(): Promise<void> {
    isBeating = true;
    while (isHeld) {
      await wait(times.beatMs, undefined, { ref: false });
      // While the database is away, the matches go on. Nobody can take the rooms then either.
      if (isHeld) await renew().catch(() => {});
    }
    isBeating = false;
  }

  async function renew(): Promise<void> {
    const sentAt = performance.now();
    const answer = await limited(store.renew(id, isOpen));
    if (!isHeld) return; // let go in the meantime
    if (answer === 'lost') {
      isHeld = false;
      listener?.lost();
      return;
    }
    safeUntil = sentAt + times.safeMs;
    if (answer === 'asked' && listener && !isAsked) {
      isAsked = true;
      listener.asked();
    }
  }

  /** Asks the database only if this server has been silent for a while. Throws if it can't be reached. */
  async function isHolder(): Promise<boolean> {
    if (isHeld && performance.now() >= safeUntil) await renew();
    return isHeld;
  }

  /** The same store, but a server that has lost the rooms writes nothing any more. */
  function guard(matches: MatchStore): MatchStore {
    return {
      ...matches,
      save: async (record) => void ((await isHolder()) && (await matches.save(record))),
      markAbandoned: async (details) => void ((await isHolder()) && (await matches.markAbandoned(details))),
    };
  }

  /** Call this once the port is open. Until then this server gives nothing up, because it is still loading. */
  async function open(next: Listener): Promise<void> {
    listener = next;
    isOpen = true;
    if (!isHeld) return next.lost();
    await renew().catch(() => {}); // the next beat tries again
  }

  /** Never throws. If the database can't be reached, the next server has to wait until this one counts as crashed. */
  async function release(): Promise<void> {
    if (!isHeld) return;
    isHeld = false;
    try {
      await limited(store.release(id));
    } catch (error) {
      console.error(`The rooms could not be let go: ${describeError(error)}`);
    }
  }

  /** For a server without rooms. Returns only if no server has been open for 3 minutes. */
  async function waitUntilUnserved(): Promise<void> {
    let servedAt = performance.now();
    while (performance.now() - servedAt < times.endAfterMs) {
      await wait(times.lookMs, undefined, { ref: false });
      if (await limited(store.hasOpenHolder()).catch(() => false)) servedAt = performance.now();
    }
  }

  return { take, isHolder, guard, open, release, waitUntilUnserved };
}
