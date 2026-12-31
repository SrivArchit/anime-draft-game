// The words about the daily questions.

import type { ClosedQuestion, Daily, PublicConfig } from '@anime-draft/shared';

const inWords = (count: number, what: string) => `${count} ${what}${count === 1 ? '' : 's'}`;

/** "5 hours", "1 hour" or "20 minutes". Never 0, because the day isn't over yet. */
export function describeWait(milliseconds: number): string {
  const minutes = Math.max(1, Math.ceil(milliseconds / 60_000));
  return minutes < 60 ? inWords(minutes, 'minute') : inWords(Math.round(minutes / 60), 'hour');
}

type Rules = NonNullable<PublicConfig['accounts']>['daily'];

/** What the newest question gave. The last one also brings the XP for having all of them right. */
export function xpOfNewest({ closed, count }: Pick<Daily, 'closed' | 'count'>, { xpPerRight, xpForAll }: Rules): number {
  if (!closed.at(-1)?.isRight) return 0;
  return xpPerRight + (closed.length === count && closed.every(({ isRight }) => isRight) ? xpForAll : 0);
}

/** What the page says after a question. `xp` is what it gave, or 0 while the page doesn't know that yet. */
export function describeResult({ isRight, chosenId }: ClosedQuestion, xp: number): string {
  if (isRight) return xp > 0 ? `Right. +${xp} XP` : 'Right.';
  return chosenId === null ? 'Time’s up. That counts as wrong.' : 'Wrong. No XP for this one.';
}
