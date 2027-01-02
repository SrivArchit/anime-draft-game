// The bosses above the normal floors: who stands in each one. Plain functions, used once when
// the server starts and by characters:check.
//
// PRIVATE: who a boss is depends on ratings. The player gets only the boss of their own floor,
// through describeTower in tower.ts.

import { towerSettings, type Attribute } from '../config/game.ts';
import type { TowerFloor } from '../persistence/characterModel.ts';
import { cutPart, sortByScore } from './draw.ts';

// --- The three functions that build a boss ------------------------------------------------
// Each number[] holds the ratings of a character or a fusion, in the order of the attributes.
// The ! after an index tells TypeScript that there is a number. Every list is equally long.

/** How much does this character add to the fighter? */
export function gain(fighter: number[], character: number[]): number {
  let score = 0;
  for (let i = 0; i < character.length; i++) {
    const difference = character[i]! - fighter[i]!;
    if (difference > 0) {
      score += difference;
    }
  }
  return score;
}

/** Which character adds the most? Returns the position, or -1 if nobody adds anything. */
export function findPartner(fighter: number[], list: number[][]): number {
  let best = -1;
  let bestScore = 0;
  for (let i = 0; i < list.length; i++) {
    const g = gain(fighter, list[i]!);
    if (bestScore < g) {
      bestScore = g;
      best = i;
    }
  }
  return best;
}

/** Keeps the better rating for each attribute. */
export function fuse(a: number[], b: number[]): number[] {
  const result = [...a];
  for (let i = 0; i < a.length; i++) {
    result[i] = Math.max(a[i]!, b[i]!);
  }
  return result;
}

// --- All bosses ---------------------------------------------------------------------------

/** What building needs of a character. The sheet's and the catalogue's both have it. */
type Candidate = { slug: string; ratings: Record<string, number>; towerFloor?: TowerFloor | null };

/** The first floor that the sheet can give a boss. */
export const firstBossFloor = towerSettings.floors.length + 1;

/** How many characters a boss has, if the list has enough who add something: 1 on the first of these floors, then 2. */
export const bossSize = (floor: number): number => floor - towerSettings.floors.length;

/**
 * The boss of every floor above the normal ones, the lowest first. Each starts with the
 * character from the sheet, and then takes whoever adds the most, from its own part of the list.
 *
 * Empty without bosses in the sheet. Null if one of them is missing, such as after an import
 * that couldn't upload a picture: another floor would then be the last one, and too easy.
 */
export function buildBosses<Item extends Candidate>(characters: Item[], attributes: Attribute[]): Item[][] | null {
  const firsts = characters.flatMap((character) => (character.towerFloor ? [{ character, place: character.towerFloor }] : []));
  firsts.sort((a, b) => a.place.floor - b.place.floor);
  const isWhole = firsts.every(({ place }, index) => place.floor === firstBossFloor + index && place.lastFloor === firstBossFloor + firsts.length - 1);
  if (!isWhole) return null;

  const byScore = sortByScore(characters, attributes);
  const ratingsOf = ({ ratings }: Item): number[] => attributes.map(({ key }) => ratings[key] ?? 0);
  return firsts.map(({ character, place }) => {
    const part = place.part ? cutPart(byScore, place.part) : [];
    const partRatings = part.map(ratingsOf);
    const boss = [character];
    let fighter = ratingsOf(character);
    while (boss.length < bossSize(place.floor)) {
      const partner = findPartner(fighter, partRatings);
      if (partner === -1) break;
      boss.push(part[partner]!);
      fighter = fuse(fighter, partRatings[partner]!);
    }
    return boss;
  });
}

/** In how many attributes the boss has the highest rating that any character has. */
export function countBests(boss: Candidate[], characters: Candidate[], attributes: Attribute[]): number {
  const highest = (from: Candidate[], key: string): number => from.reduce((best, { ratings }) => Math.max(best, ratings[key] ?? 0), 0);
  return attributes.filter(({ key }) => highest(boss, key) === highest(characters, key)).length;
}
