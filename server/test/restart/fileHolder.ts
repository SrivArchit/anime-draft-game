// The document that says which server holds the rooms, in a file. Two server processes use
// it at once, so each step first takes a lock: a folder can be made only once. A process that is
// killed in the middle of a step leaves its lock behind, so an old one is taken over.

import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { handover } from '../../src/config/game.ts';
import type { HolderStore } from '../../src/persistence/holderStore.ts';

type Holder = { holder: string | null; seenAt: number; isOpen: boolean; askedAt: number };
const nobody: Holder = { holder: null, seenAt: 0, isOpen: false, askedAt: 0 };

/** A step takes a few milliseconds. */
const oldLockMs = 1_000;

/** Removes the lock if nobody can be using it any more. It may also be gone by now, or go this moment. */
function removeOldLock(lock: string): void {
  try {
    if (Date.now() - statSync(lock).mtimeMs > oldLockMs) rmdirSync(lock);
  } catch {
    // Another process was faster.
  }
}

export function makeFileHolder(folder: string, { staleMs, askedMs } = handover): HolderStore {
  const file = join(folder, 'holder.json');

  async function change<Result>(run: (holder: Holder) => Result): Promise<Result> {
    mkdirSync(folder, { recursive: true });
    for (;;) {
      try {
        mkdirSync(`${file}.lock`);
        break;
      } catch {
        removeOldLock(`${file}.lock`);
        await wait(2);
      }
    }
    try {
      const holder: Holder = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { ...nobody };
      const result = run(holder);
      writeFileSync(`${file}.part`, JSON.stringify(holder));
      renameSync(`${file}.part`, file);
      return result;
    } finally {
      rmdirSync(`${file}.lock`);
    }
  }

  return {
    claim: (id) =>
      change((holder) => {
        const isFree = holder.holder === null || holder.holder === id || holder.seenAt < Date.now() - staleMs;
        Object.assign(holder, isFree ? { holder: id, seenAt: Date.now(), isOpen: false, askedAt: 0 } : { askedAt: Date.now() });
        return isFree;
      }),
    renew: (id, isOpen) =>
      change((holder) => {
        if (holder.holder !== id) return 'lost';
        Object.assign(holder, { seenAt: Date.now(), isOpen });
        return holder.seenAt - holder.askedAt < askedMs ? 'asked' : 'held';
      }),
    release: (id) => change((holder) => void (holder.holder === id && Object.assign(holder, { holder: null, isOpen: false }))),
    hasOpenHolder: () => change(({ holder, isOpen, seenAt }) => holder !== null && isOpen && seenAt >= Date.now() - staleMs),
  };
}
