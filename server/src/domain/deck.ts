// The characters of a match come from a deck: every character in the chosen
// categories once, in a fair random order, one per turn. When it runs out, a new
// deck is shuffled. A Mega draft deals none: it lays out open cards instead.
//
// The deck is PRIVATE. Its order would tell players which characters come next.

import type { DraftCharacter, Match, RandomInt } from './match.ts';

/** A new deck never starts with any of the last this many characters dealt. */
export const freshStart = 5;
/**
 * How many of the last characters dealt a match remembers. Twice as many, so that it still
 * knows the ones that a deck keeps away while the first cards of that deck come up.
 */
const remembered = 2 * freshStart;

/**
 * How many of the last characters dealt a new deck keeps away from its start. Fewer in a
 * group of under 10, so that enough others are left to start the deck with.
 */
export const freshStartFor = (groupSize: number): number => Math.min(freshStart, Math.floor(groupSize / 2));

/**
 * Fisher–Yates: every order is equally likely, as long as randomInt is fair.
 * A randomInt that always returns 0 keeps the order as it was, which tests use.
 */
export function shuffle<Item>(items: readonly Item[], randomInt: RandomInt): Item[] {
  const shuffled = [...items];
  for (let index = 0; index < shuffled.length - 1; index += 1) {
    const other = index + randomInt(shuffled.length - index);
    const item = shuffled[index] as Item; // both are in range, so neither is undefined
    shuffled[index] = shuffled[other] as Item;
    shuffled[other] = item;
  }
  return shuffled;
}

/**
 * The open cards of a Mega draft: a fair draw of this many from the pool, so every
 * character has the same chance. They are shown in order of anime, then name, so they are
 * easy to find. Returns their Ids.
 */
export function layOut(pool: readonly DraftCharacter[], count: number, randomInt: RandomInt): string[] {
  const drawn = shuffle(pool, randomInt).slice(0, count);
  drawn.sort((a, b) => a.anime.localeCompare(b.anime, 'en') || a.name.localeCompare(b.name, 'en'));
  return drawn.map(({ slug }) => slug);
}

/**
 * A new deck of these character Ids. Its first few are never among the last few dealt,
 * so a reshuffle can't bring a character straight back. Every order that keeps that rule
 * is equally likely: the start is a fair draw from the others, and the rest is shuffled.
 */
export function newDeck(ids: readonly string[], recentlyDealt: readonly string[], randomInt: RandomInt): string[] {
  const keepAway = freshStartFor(ids.length);
  const recent = new Set(keepAway === 0 ? [] : recentlyDealt.slice(-keepAway));
  const others = shuffle(
    ids.filter((id) => !recent.has(id)),
    randomInt,
  );
  const start = others.slice(0, keepAway);
  const rest = [...others.slice(keepAway), ...ids.filter((id) => recent.has(id))];
  return [...start, ...shuffle(rest, randomInt)];
}

/**
 * The characters that can't be the card at this place in a match's first deck, because
 * newDeck kept them away from its start. The first card is at place 1, and it and the cards
 * after it have been dealt. Players saw these characters at the end of the match before.
 */
export function keptAwayAt(place: number, { pool, recentlyDealt }: Match): string[] {
  const keepAway = freshStartFor(pool.length);
  return place > keepAway ? [] : recentlyDealt.slice(-(place + keepAway), -place);
}

/** Counts a character as dealt, so that the next deck doesn't start with it. */
export function countAsDealt(match: Match, slug: string): void {
  match.recentlyDealt = [...match.recentlyDealt, slug].slice(-remembered);
}

/** The next character from the deck. A finished deck is replaced by a newly shuffled one. */
export function deal(match: Match, randomInt: RandomInt): DraftCharacter {
  if (match.deck.length === 0) {
    match.deck = newDeck(
      match.pool.map(({ slug }) => slug),
      match.recentlyDealt,
      randomInt,
    );
  }
  const slug = match.deck.shift();
  const character = match.pool.find((candidate) => candidate.slug === slug);
  // A restored match keeps only the Ids that are still in its pool, so this is a bug.
  if (!character) throw new Error('The deck holds a character that is not in the pool.');
  countAsDealt(match, character.slug);
  return character;
}
