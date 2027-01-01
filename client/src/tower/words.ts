// The words of the Tower that need more than a name.

import type { TowerFight, TowerRun } from '@anime-draft/shared';

type Named = { name: string };

/** "Goku × Light Yagami". */
export const describeFighters = (fighters: Named[]): string => fighters.map(({ name }) => name).join(' × ');

/** "Bertholdt Hoover (Colossal Titan)" without what is in brackets, for a place with little room. */
export const shortName = (name: string): string => name.replace(/\s*\(.*?\)/g, '').trim() || name;

/** "1 floor cleared". */
export const describeCleared = (floors: number): string => `${floors === 0 ? 'No' : floors} floor${floors === 1 ? '' : 's'} cleared`;

/** What became of the prize. Empty after a lost fight, and on the top floor. */
export function describePrize({ prize, prizeKey, rounds }: TowerFight, attributes: TowerRun['attributes']): string {
  const round = rounds.find(({ attributeKey }) => attributeKey === prizeKey);
  const attribute = attributes.find(({ key }) => key === prizeKey)?.name ?? '';
  if (!prize || !round) return '';
  if (prize === 'taken') return `${attribute}: ${round.other.name} replaces ${round.own.name}.`;
  if (prize === 'equal') return `${attribute}: both are equal, so you keep ${round.own.name}.`;
  return `${attribute}: you keep ${round.own.name}, who is better than ${round.other.name}.`;
}
