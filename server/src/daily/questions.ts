// Draws a player's questions for one day. Plain functions: the random numbers are passed in.
//
// PRIVATE: ratings go in, and the right answers come out. See daily.ts for what a player gets.

import { dailySettings, type ConfiguredAttribute } from '../config/game.ts';
import type { RandomInt } from '../domain/match.ts';
import type { CatalogueCharacter } from '../persistence/characterCatalogue.ts';

/** Only what the page shows of a character. Saved with the question, so an import can't change it halfway. */
export type ShownCharacter = { characterId: string; name: string; anime: string; imageUrl: string };

export type DrawnQuestion = {
  attributeKey: string;
  text: string;
  characters: [ShownCharacter, ShownCharacter];
  /** PRIVATE. The one with the higher rating. */
  answerId: string;
  /** PRIVATE. */
  kind: DifficultyKey;
};

type Kind = (typeof dailySettings.kinds)[number];
export type DifficultyKey = Kind['key'];
type Attribute = Pick<ConfiguredAttribute, 'key' | 'name' | 'question'>;

export const askFor = ({ name, question }: Attribute): string => question ?? `Who has more ${name}?`;

/** With few characters, the first choices can leave none for the last question. Then it starts again. */
const tries = 50;

/**
 * One question for each kind and count in dailySettings, in a random order: all with different
 * attributes and different characters, and none marked Hidden. Null if there are too few.
 */
export function drawQuestions(characters: CatalogueCharacter[], attributes: Attribute[], randomInt: RandomInt): DrawnQuestion[] | null {
  const visible = characters.filter(({ isHidden }) => !isHidden);
  const kinds = dailySettings.kinds.flatMap((kind) => Array.from({ length: kind.count }, () => kind));
  for (let round = 0; round < tries; round += 1) {
    const questions = tryToDraw(visible, shuffle(attributes, randomInt), shuffle(kinds, randomInt), randomInt);
    if (questions) return questions;
  }
  return null;
}

function tryToDraw(characters: CatalogueCharacter[], attributes: Attribute[], kinds: Kind[], randomInt: RandomInt): DrawnQuestion[] | null {
  const questions: DrawnQuestion[] = [];
  let left = characters;
  const openAttributes = [...attributes];
  for (const kind of kinds) {
    const question = findFirst(openAttributes, (attribute) => drawPair(left, attribute, kind, randomInt));
    if (!question) return null;
    questions.push(question);
    openAttributes.splice(openAttributes.findIndex(({ key }) => key === question.attributeKey), 1);
    left = left.filter(({ slug }) => question.characters.every(({ characterId }) => characterId !== slug));
  }
  return questions;
}

/** Two characters whose ratings are as far apart as this kind of question asks for. */
function drawPair(characters: CatalogueCharacter[], attribute: Attribute, { key: kind, from, to }: Kind, randomInt: RandomInt): DrawnQuestion | null {
  const ratingOf = ({ ratings }: CatalogueCharacter) => ratings[attribute.key] ?? Number.NaN; // never within a gap
  const isApart = (gap: number) => gap >= from && gap <= to;
  return findFirst(shuffle(characters, randomInt), (one) => {
    const others = characters.filter((other) => isApart(Math.abs(ratingOf(one) - ratingOf(other))));
    if (others.length === 0) return null;
    const other = others[randomInt(others.length)]!;
    // A flip of its own for the order. Whoever is drawn first is the higher one more or less
    // often than the other, so without it a player could guess from who stands on the left.
    const [left, right] = randomInt(2) === 0 ? [one, other] : [other, one];
    return {
      ...{ attributeKey: attribute.key, text: askFor(attribute), kind },
      characters: [show(left), show(right)],
      answerId: (ratingOf(one) > ratingOf(other) ? one : other).slug,
    };
  });
}

/** Copies the fields by name. The whole character has its ratings. */
const show = ({ slug, name, anime, imageUrl }: CatalogueCharacter): ShownCharacter => ({ characterId: slug, name, anime, imageUrl });

function findFirst<Item, Found>(items: readonly Item[], find: (item: Item) => Found | null): Found | null {
  for (const item of items) {
    const found = find(item);
    if (found !== null) return found;
  }
  return null;
}

function shuffle<Item>(items: readonly Item[], randomInt: RandomInt): Item[] {
  const left = [...items];
  const shuffled: Item[] = [];
  while (left.length > 0) shuffled.push(...left.splice(randomInt(left.length), 1));
  return shuffled;
}
