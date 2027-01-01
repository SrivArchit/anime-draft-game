// The climb in the Tower, and every request about it. Nothing here depends on React.
//
// The server decides everything, and a whole fight at once. This file sends requests to
// /api/tower and keeps the newest answer. Every move names its climb and its step, so a
// request can be sent again without doing anything twice.

import { towerReplySchema, towerTokenHeader, type Tower, type TowerErrorCode, type TowerReply, type TowerRun } from '@anime-draft/shared';
import { countForGuest, loadGuest, loadSeen, saveSeen, type TowerGuest } from './guest.ts';

export type TowerView = {
  /** Null until the server has answered. */
  tower: Tower | null;
  /** Floors cleared in the best climb, and how many climbs there were. A guest's are only in this browser. */
  record: { bestFloor: number; runs: number };
  /** Why there is nothing to show. */
  problem: string | null;
  /** There is no answer yet, and the page keeps asking by itself. */
  isWaking: boolean;
  /** This page just sent a fight, and shows it round by round. Never after a reload. */
  isFighting: boolean;
  /** That fight ended a moment ago, so its prize may still fly into the build. */
  justFought: boolean;
  /** The player has seen how the last fight ended, and went on to the next floor. */
  hasMovedOn: boolean;
};

/** The code is null when the server sent no answer. */
export type TowerResult = { ok: true } | { ok: false; code: TowerErrorCode | null; message: string };

export type TowerStoreOptions = {
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  fetch: typeof fetch;
  now: () => number;
  /** The account has more XP now. */
  onXp: () => void;
  /** The server no longer knows who this is. */
  onSignedOut: () => void;
};

/** A free host sleeps when nobody plays, and needs about a minute to wake up. */
export const keepAskingMs = 90_000;
const replyLimitMs = 20_000;
export const askAgainMs = 2_000;
/** A sleeping host can also just take long to answer, so the page says so after this. */
export const sayWakingAfterMs = 4_000;
const noReply = 'The server didn’t answer. Try again.';
const nothing: TowerView = { tower: null, record: { bestFloor: 0, runs: 0 }, problem: null, isWaking: false, isFighting: false, justFought: false, hasMovedOn: true };

/** The newest fight of a climb. Each climb fights each floor once. */
const fightId = ({ runId, lastFight }: TowerRun): string => `${runId} ${lastFight?.floor ?? 0}`;

export function createTowerStore({ storage, fetch, now, onXp, onSignedOut }: TowerStoreOptions) {
  let view = nothing;
  const listeners = new Set<() => void>();
  /** Null while the page is closed. `name` is the account's, or null for a guest. */
  let climber: { name: string | null; guest: TowerGuest | null } | null = null;
  /** One request at a time, in the order of the clicks. */
  let line: Promise<unknown> = Promise.resolve();

  function change(changes: Partial<TowerView>): void {
    view = { ...view, ...changes };
    for (const listener of listeners) listener();
  }

  /** Null without an answer that makes sense, such as the host's own page while it wakes the server. */
  async function askOnce(path: string, body: object | undefined, guest: TowerGuest | null, limitMs: number): Promise<TowerReply | null> {
    const headers: Record<string, string> = { ...(body && { 'Content-Type': 'application/json' }), ...(guest && { [towerTokenHeader]: guest.token }) };
    try {
      const response = await fetch(`/api/tower${path}`, { ...(body && { method: 'POST', body: JSON.stringify(body) }), headers, signal: AbortSignal.timeout(limitMs) });
      return towerReplySchema.parse(await response.json());
    } catch {
      return null;
    }
  }

  /** Asks until the server answers, for up to 90 seconds. */
  async function ask(path: string, body: object | undefined, asking: NonNullable<typeof climber>): Promise<TowerReply | null> {
    const endsAt = now() + keepAskingMs;
    const isHere = () => climber === asking;
    const sayWaking = setTimeout(() => isHere() && change({ isWaking: true }), sayWakingAfterMs);
    try {
      for (;;) {
        const reply = await askOnce(path, body, asking.guest, Math.min(replyLimitMs, endsAt - now()));
        if (reply || !isHere() || now() + askAgainMs >= endsAt) return reply;
        change({ isWaking: true });
        await new Promise((resolve) => setTimeout(resolve, askAgainMs));
        if (!isHere()) return null;
      }
    } finally {
      clearTimeout(sayWaking);
      if (isHere() && view.isWaking) change({ isWaking: false });
    }
  }

  function show(tower: Tower, isFight: boolean): void {
    if (!climber) return;
    const before = view.tower?.run ?? null;
    const { run, account } = tower;
    if (climber.guest) climber.guest = countForGuest(storage, climber.guest, run);
    const isSame = run !== null && before?.runId === run.runId;
    const isNewFight = isFight && run?.lastFight != null && (!isSame || run.step > before!.step);
    change({
      tower,
      problem: null,
      record: account ?? climber.guest ?? nothing.record,
      isFighting: isNewFight || (view.isFighting && isSame && run.step === before!.step),
      hasMovedOn: run === null || run.lastFight === null || loadSeen(storage) === fightId(run),
    });
    if (account && isSame && run.xp > before!.xp) onXp();
  }

  function send(path: string, body?: object): Promise<TowerResult> {
    const asking = climber;
    const work = async (): Promise<TowerResult> => {
      if (!asking || climber !== asking) return { ok: true };
      const reply = await ask(path, body, asking);
      if (climber !== asking) return { ok: true };
      if (!reply) return { ok: false, code: null, message: noReply };
      if (!reply.ok) {
        if (reply.error.code === 'NOT_SIGNED_IN') onSignedOut();
        return { ok: false, ...reply.error };
      }
      show(reply.data.tower, path === '/fight');
      return { ok: true };
    };
    const result = line.then(work);
    line = result;
    return result;
  }

  async function load(): Promise<void> {
    const result = await send('');
    if (!result.ok && !view.tower) change({ problem: result.message });
  }

  /** A move in the climb that the page shows. */
  async function move(path: string, body: object): Promise<TowerResult> {
    const run = view.tower?.run;
    if (!run) return { ok: false, code: null, message: noReply };
    const result = await send(path, { runId: run.runId, step: run.step, ...body });
    // Only a page that shows something old can send a move that the rules don't allow.
    if (!result.ok && result.code === 'INVALID_REQUEST') await load();
    return result;
  }

  const actions = {
    /** Asks again, after a problem. */
    async reload(): Promise<void> {
      change({ problem: null });
      await load();
    },
    /** A new climb. It takes the place of the one on the page, which must be over. */
    start: () => send('/start', { replaces: view.tower?.run?.runId ?? null }),
    place: (attributeKey: string) => move('/place', { attributeKey }),
    /** `opponent` counts from 0. The top floor has no prize. */
    fight: (opponent: number, prizeKey: string | null) => move('/fight', { opponent, prizeKey }),
    giveUp: () => move('/give-up', {}),
    /** The last round is over, or the player skipped the rest. */
    endFight: () => change({ isFighting: false, justFought: true }),
    /** From a cleared floor to the next. */
    goOn(): void {
      if (view.tower?.run) saveSeen(storage, fightId(view.tower.run));
      change({ hasMovedOn: true, justFought: false });
    },
  };

  return {
    actions,
    /** The page opens, for this account or for a guest. */
    open(name: string | null): void {
      const guest = name === null ? loadGuest(storage) : null;
      climber = { name, guest };
      change({ ...nothing, record: guest ?? nothing.record });
      void load();
    },
    /** The page closes, and forgets everything: the next one to open it may be another player. */
    close(): void {
      climber = null;
      line = Promise.resolve();
      change(nothing);
    },
    /** The player looks at the page again after a while, and may have played on another device. */
    wakeUp: (): void => void (climber && view.tower && load()),
    read: (): TowerView => view,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
