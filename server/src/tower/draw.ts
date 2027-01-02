// Draws a whole run of the Tower at once: the player's cards, and who waits on every floor.
// Plain functions: the random numbers are passed in.
//
// PRIVATE: ratings go in and come out, because a run keeps those it started with. What a
// player may see is decided in tower.ts.

import { towerSettings, type Attribute } from '../config/game.ts';
import type { RandomInt } from '../domain/match.ts';
import type { CatalogueCharacter } from '../persistence/characterCatalogue.ts';

/** Saved with the run, so an import can't change it halfway. */
export type TowerCharacter = {
  characterId: string;
  name: string;
  title: string;
  anime: string;
  imageUrl: string;
  /** PRIVATE. Only for the run's attributes. */
  ratings: Record<string, number>;
};

/** One character, or a fusion of several. */
export type Opponent = TowerCharacter[];

/** From one place in the list of all characters to another, in percent. */
export type Part = { from: number; to: number };

/** PRIVATE. It never changes during a run. */
export type DrawnRun = {
  /** With their weights, which are PRIVATE. */
  attributes: Attribute[];
  /** One for each attribute, in the order they come. */
  cards: TowerCharacter[];
  /** For each floor, those the player can choose from. A boss waits alone. The last one is the end of the Tower. */
  floors: Opponent[][];
};

type Floor = (typeof towerSettings.floors)[number];

const choicesOn = ({ isBoss }: Floor): number => (isBoss ? 1 : towerSettings.choices);

/** How many characters a run needs, all of them different: 55 with 10 attributes. */
export const countNeeded = (attributeCount: number): number =>
  attributeCount + towerSettings.floors.reduce((sum, floor) => sum + choicesOn(floor) * floor.fighters, 0);

/** The weighted score of these ratings, as in a match. */
export const scoreOf = (attributes: Attribute[], ratingOf: (key: string) => number): number =>
  attributes.reduce((sum, { key, weight }) => sum + ratingOf(key) * weight, 0);

/**
 * Null if there are too few characters. The cards come first and from everyone, so each
 * character is as likely as any other. No character comes twice among the cards and on the
 * normal floors. Above those wait the bosses, the same in every run, and anyone can be in them.
 */
export function drawRun(characters: CatalogueCharacter[], attributes: Attribute[], randomInt: RandomInt, bosses: CatalogueCharacter[][] = []): DrawnRun | null {
  if (attributes.length === 0 || characters.length < countNeeded(attributes.length)) return null;
  const used = new Set<string>();

  /** Takes this many of them, each as likely as the others. */
  function take(from: CatalogueCharacter[], count: number): TowerCharacter[] {
    const left = [...from];
    return Array.from({ length: count }, () => {
      const [character] = left.splice(randomInt(left.length), 1);
      used.add(character!.slug);
      return copy(character!, attributes);
    });
  }

  const cards = take(characters, attributes.length);
  const byScore = sortByScore(characters, attributes);
  const floors = towerSettings.floors.map((floor) => {
    const fighters = take(findPart(byScore, floor, used), choicesOn(floor) * floor.fighters);
    return Array.from({ length: choicesOn(floor) }, (_, index) => fighters.slice(index * floor.fighters, (index + 1) * floor.fighters));
  });
  const bossFloors = bosses.map((boss) => [boss.map((character) => copy(character, attributes))]);

  return { attributes: attributes.map(({ key, name, description, weight }) => ({ key, name, description, weight })), cards, floors: [...floors, ...bossFloors] };
}

/** All of them by their weighted score, the weakest first. */
export const sortByScore = <Item extends { slug: string; ratings: Record<string, number> }>(characters: Item[], attributes: Attribute[]): Item[] =>
  characters
    .map((character) => ({ character, score: scoreOf(attributes, (key) => character.ratings[key] ?? 0) }))
    .sort((a, b) => a.score - b.score || (a.character.slug < b.character.slug ? -1 : 1))
    .map(({ character }) => character);

/** Where a part begins and ends in a list of this length. */
const edgesOf = (length: number, { from, to }: Part) => ({ start: Math.floor((length * from) / 100), end: Math.ceil((length * to) / 100) });

/** Everyone in this part of the list, used or not. */
export function cutPart<Item>(byScore: Item[], part: Part): Item[] {
  const { start, end } = edgesOf(byScore.length, part);
  return byScore.slice(start, end);
}

/**
 * The unused characters in this floor's part of the list, the weakest first. If there are too
 * few, the part grows by one character at both ends until there are enough.
 */
export function findPart<Item extends { slug: string }>(byScore: Item[], floor: Floor, used: ReadonlySet<string>): Item[] {
  let { start, end } = edgesOf(byScore.length, floor);
  for (;;) {
    const part = byScore.slice(Math.max(0, start), end).filter(({ slug }) => !used.has(slug));
    const isWhole = start <= 0 && end >= byScore.length;
    if (part.length >= choicesOn(floor) * floor.fighters || isWhole) return part;
    start -= 1;
    end += 1;
  }
}

/** Copies the fields by name. */
const copy = ({ slug, name, title, anime, imageUrl, ratings }: CatalogueCharacter, attributes: Attribute[]): TowerCharacter => ({
  ...{ characterId: slug, name, title, anime, imageUrl },
  ratings: Object.fromEntries(attributes.map(({ key }) => [key, ratings[key] ?? 0])),
});
