// Levels, ranks and days. XP never goes down, so neither does a level or a rank.

import type { Level, RankKey } from '@anime-draft/shared';
import { ranks, xpSettings } from '../config/game.ts';

/** The XP that a level starts at, in total: 0, 50, 150, 300, 500 and so on. */
export const startOfLevel = (level: number): number => xpSettings.perLevel * level * (level - 1);

/** There is no highest level. */
export function levelOf(xp: number): number {
  let level = 1;
  while (startOfLevel(level + 1) <= xp) level += 1;
  return level;
}

export function rankOf(xp: number): RankKey {
  const level = levelOf(xp);
  let rank: RankKey = 'rookie';
  for (const { key, from } of ranks) if (level >= from) rank = key;
  return rank;
}

/** Everything that the level bar shows. */
export function describeLevel(xp: number): Level {
  const level = levelOf(xp);
  return { level, rank: rankOf(xp), xp, from: startOfLevel(level), to: startOfLevel(level + 1) };
}

/** The day in India at this time, such as 2027-01-05. A new one starts at midnight there. */
export const dayOf = (time: Date): string => new Date(time.getTime() + xpSettings.aheadOfUtcMs).toISOString().slice(0, 10);

const dayMs = 24 * 60 * 60_000;
/** How long it is until the next one. */
export const untilNextDay = (time: number): number => dayMs - ((time + xpSettings.aheadOfUtcMs) % dayMs);
