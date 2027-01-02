// Made-up characters and a whole climb, for the Tower's tests. No rating here is a real one.

import assert from 'node:assert/strict';
import { attributes as configured, type Attribute } from '../../src/config/game.ts';
import type { RandomInt } from '../../src/domain/match.ts';
import type { CatalogueCharacter } from '../../src/persistence/characterCatalogue.ts';
import { firstBossFloor } from '../../src/tower/bosses.ts';
import { drawRun, type DrawnRun, type TowerCharacter } from '../../src/tower/draw.ts';
import { makeRun, placeCard, type SavedRun } from '../../src/tower/tower.ts';

export const day = '2027-01-05';

/** All different, and adding up to 100: 1, 2, 3 and so on, and the rest for the last one. */
export const unevenAttributes: Attribute[] = configured.map(({ key, name, description }, index) => ({
  ...{ key, name, description },
  weight: index < configured.length - 1 ? index + 1 : 100 - ((configured.length - 1) * configured.length) / 2,
}));

export function makeCharacter(slug: string, rate: (column: number) => number): CatalogueCharacter {
  return {
    ...{ slug, name: `Character ${slug}`, title: 'The Tester', anime: 'Test', categoryKey: 'test', imageUrl: 'https://example.com/a.png', ratingVersion: 1 },
    ratings: Object.fromEntries(configured.map(({ key }, column) => [key, rate(column)])),
  };
}

/** The later in the list, the stronger, but uneven in the single attributes. */
export const makeCast = (count: number): CatalogueCharacter[] =>
  Array.from({ length: count }, (_, index) => makeCharacter(`c-${index}`, (column) => Math.min(100, Math.floor((index / count) * 80) + ((index * 7 + column * 13) % 21))));

export const cast = makeCast(300);

/** The same characters, with a boss for each of these, one floor above the other. Null for the first one, who stands alone. */
export function withFloors(characters: CatalogueCharacter[], parts: Record<string, [from: number, to: number] | null>): CatalogueCharacter[] {
  const slugs = Object.keys(parts);
  return characters.map((character) => {
    const index = slugs.indexOf(character.slug);
    const part = parts[character.slug];
    return index < 0 ? character : { ...character, towerFloor: { floor: firstBossFloor + index, lastFloor: firstBossFloor + slugs.length - 1, part: part ? { from: part[0], to: part[1] } : null } };
  });
}

/** The cast, with someone who has the best rating in everything, and three bosses. That one is in the last. */
export const bossCast = withFloors([...cast, makeCharacter('the-best', () => 100)], { 'c-120': null, 'c-180': [20, 80], 'c-250': [60, 100] });

export function drawnRun(randomInt: RandomInt, attributes: Attribute[] = configured, characters = cast): DrawnRun {
  const drawn = drawRun(characters, attributes, randomInt);
  assert.ok(drawn, 'enough characters for a run');
  return drawn;
}

export const newRun = (drawn: DrawnRun): SavedRun => makeRun({ ownerKey: 'account:rin', runId: 'run-run-run-run1', day, drawn }, new Date(0));

/** With every card in the first free attribute. */
export function placeAll(run: SavedRun): SavedRun {
  return run.drawn.attributes.reduce((placed, { key }) => {
    const next = placeCard(placed, key);
    assert.ok(next);
    return next;
  }, run);
}

/** The same run, with these ratings for the player's cards and for everyone else. */
export function rate(drawn: DrawnRun, own: number, others: number): DrawnRun {
  const withRating = (character: TowerCharacter, rating: number) => ({ ...character, ratings: Object.fromEntries(Object.keys(character.ratings).map((key) => [key, rating])) });
  return { ...drawn, cards: drawn.cards.map((card) => withRating(card, own)), floors: drawn.floors.map((floor) => floor.map((opponent) => opponent.map((one) => withRating(one, others)))) };
}
