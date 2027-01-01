// What this browser remembers of the Tower. A guest's key opens their climb on the server, so
// never show or log it. Their record is only here. The server has neither.

import { towerTokenSchema, type TowerRun } from '@anime-draft/shared';
import { z } from 'zod';

type Keep = Pick<Storage, 'getItem' | 'setItem'>;

const guestSchema = z.strictObject({
  token: towerTokenSchema,
  bestFloor: z.number().int().min(0),
  runs: z.number().int().min(0),
  /** The climb that was counted last, so that a reload doesn't count it again. */
  lastRunId: z.string().nullable(),
});
export type TowerGuest = z.infer<typeof guestSchema>;

const guestKey = 'anime-draft-tower';
/** The last fight that the player has seen to its end. Nothing secret, and the same for guests and accounts. */
const seenKey = 'anime-draft-tower-seen';

/** 32 random bytes as 43 characters. getRandomValues also works on a plain http address. */
function makeToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function save(storage: Keep, key: string, value: string): void {
  try {
    storage.setItem(key, value);
  } catch {
    // Full or blocked storage. The climb then works until the page closes.
  }
}

/** The guest of this browser, or a new one. */
export function loadGuest(storage: Keep): TowerGuest {
  try {
    return guestSchema.parse(JSON.parse(storage.getItem(guestKey) ?? ''));
  } catch {
    const guest: TowerGuest = { token: makeToken(), bestFloor: 0, runs: 0, lastRunId: null };
    save(storage, guestKey, JSON.stringify(guest));
    return guest;
  }
}

/** Brings the guest's record up to date with their climb. */
export function countForGuest(storage: Keep, guest: TowerGuest, run: TowerRun | null): TowerGuest {
  if (!run) return guest;
  const isNew = run.runId !== guest.lastRunId;
  if (!isNew && run.floorsCleared <= guest.bestFloor) return guest;
  const next = { ...guest, bestFloor: Math.max(guest.bestFloor, run.floorsCleared), runs: guest.runs + (isNew ? 1 : 0), lastRunId: run.runId };
  save(storage, guestKey, JSON.stringify(next));
  return next;
}

export function loadSeen(storage: Keep): string {
  try {
    return storage.getItem(seenKey) ?? '';
  } catch {
    return '';
  }
}

export const saveSeen = (storage: Keep, seen: string): void => save(storage, seenKey, seen);
