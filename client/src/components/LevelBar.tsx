import type { Level } from '@anime-draft/shared';

/**
 * How far a player is through their level, by XP. It never says anything about a rating. What
 * the last match added is lighter than the rest.
 */
export function LevelBar({ level: { level, xp, from, to }, gained = 0 }: { level: Level; gained?: number }) {
  const percent = (value: number) => (100 * Math.max(0, value - from)) / (to - from);
  const before = percent(xp - gained);
  return (
    <div
      role="progressbar"
      aria-label={`Level ${level}`}
      aria-valuemin={from}
      aria-valuemax={to}
      aria-valuenow={xp}
      aria-valuetext={`${xp - from} of ${to - from} XP`}
      className="flex h-2.5 border border-line-2 bg-bg-2"
    >
      <span className="bg-purple" style={{ width: `${before}%` }} />
      <span className="bg-highlight" style={{ width: `${percent(xp) - before}%` }} />
    </div>
  );
}
