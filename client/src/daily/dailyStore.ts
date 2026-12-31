// The daily questions, and every request about them. Nothing here depends on React.
//
// The server decides everything: which question is open, how long, and whether an answer was
// right. This file sends requests to /api/daily and keeps the newest answer.

import { dailyReplySchema, type Daily, type DailyErrorCode, type DailyReply } from '@anime-draft/shared';

export type DailyView = {
  /** Null until the server has answered. */
  daily: Daily | null;
  /** When it came, for the countdown. */
  receivedAt: number;
  /** Why there is nothing to show. */
  problem: string | null;
};

/** The code is null when the server sent no answer. */
export type DailyResult = { ok: true } | { ok: false; code: DailyErrorCode | null; message: string };

export type DailyStoreOptions = {
  fetch: typeof fetch;
  now: () => number;
  /** The account has more XP now. */
  onXp: () => void;
  /** The server no longer knows who this is. */
  onSignedOut: () => void;
  /** Nobody uses this page right now, so it sends nothing. */
  isResting?: () => boolean;
};

const replyLimitMs = 20_000;
/** The server waits a moment longer than the page shows, because an answer takes time to arrive. */
const afterTimeMs = 1_700;
const retryMs = 3_000;
const noReply = 'The server didn’t answer. Try again.';
const nothing: DailyView = { daily: null, receivedAt: 0, problem: null };

/** Two requests at once can be answered in any order. Questions only ever open and close, so that tells which is newer. */
function isOlder(daily: Daily, than: Daily): boolean {
  const steps = ({ closed, open }: Daily) => closed.length * 2 + (open ? 1 : 0);
  return daily.date < than.date || (daily.date === than.date && steps(daily) < steps(than));
}

export function createDailyStore({ fetch, now, onXp, onSignedOut, isResting = () => false }: DailyStoreOptions) {
  let view = nothing;
  const listeners = new Set<() => void>();
  let isOpen = false;
  /** Goes up when the page closes. An answer to an earlier visit is then no longer for anyone. */
  let visit = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function change(next: DailyView): void {
    view = next;
    for (const listener of listeners) listener();
  }

  async function ask(path: string, body?: object): Promise<DailyReply | null> {
    const post = body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    try {
      const response = await fetch(`/api/daily${path}`, { ...post, signal: AbortSignal.timeout(replyLimitMs) });
      return dailyReplySchema.parse(await response.json());
    } catch {
      return null;
    }
  }

  function lookAgainIn(milliseconds: number): void {
    clearTimeout(timer);
    // A page that rests asks nothing. It loads again when someone comes back.
    if (isOpen) timer = setTimeout(() => void (isResting() || load()), milliseconds);
  }

  async function send(path: string, body?: object): Promise<DailyResult> {
    const asking = visit;
    const reply = await ask(path, body);
    if (!isOpen || asking !== visit) return { ok: true };
    if (!reply) return { ok: false, code: null, message: noReply };
    if (!reply.ok) {
      if (reply.error.code === 'NOT_SIGNED_IN') onSignedOut();
      return { ok: false, ...reply.error };
    }
    const { daily } = reply.data;
    if (view.daily && isOlder(daily, view.daily)) return { ok: true };
    const hasMoreXp = view.daily !== null && view.daily.date === daily.date && daily.xp > view.daily.xp;
    change({ daily, receivedAt: now(), problem: null });
    // The time of a question can run out, and so can the day.
    lookAgainIn(daily.open ? daily.open.remainingMs + afterTimeMs : daily.endsInMs + 1_000);
    if (hasMoreXp) onXp();
    return { ok: true };
  }

  async function load(): Promise<void> {
    const result = await send('');
    if (result.ok) return;
    if (!view.daily) change({ ...view, problem: result.message });
    else lookAgainIn(retryMs);
  }

  /** Sends something about a question of the day that the page shows. */
  async function act(path: string, body: object): Promise<DailyResult> {
    if (!view.daily) return { ok: false, code: null, message: noReply };
    const result = await send(path, { date: view.daily.date, ...body });
    if (!result.ok && result.code === 'DAY_OVER') await load();
    return result;
  }

  const actions = {
    /** Asks for everything again, such as after a problem. */
    async reload(): Promise<void> {
      change({ ...view, problem: null });
      await load();
    },
    /** Shows the next question, and its time starts. */
    next: () => act('/next', { number: (view.daily?.closed.length ?? 0) + 1 }),
    answer: (number: number, characterId: string) => act('/answer', { number, characterId }),
    /** "This feels wrong". False takes it back. */
    flag: (number: number, feelsWrong: boolean) => act('/feels-wrong', { number, feelsWrong }),
  };

  return {
    actions,
    /** The page opens. */
    open(): void {
      isOpen = true;
      void load();
    },
    /** The page closes, and forgets everything: the next one to open it may be another player. */
    close(): void {
      isOpen = false;
      clearTimeout(timer);
      visit += 1;
      change(nothing);
    },
    /** The player looks at the page again after a while. */
    wakeUp: (): void => void (isOpen && load()),
    read: (): DailyView => view,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
