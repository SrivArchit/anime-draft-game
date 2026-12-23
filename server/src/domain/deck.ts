// The characters of a match come from a deck: every character in the chosen
// categories once, in a fair random order, one per turn. When it runs out, a new
// deck is shuffled.
//
// The deck is PRIVATE. Its order would tell players which characters come next.

import type { RandomInt } from './match.ts';

/** A new deck never starts with any of the last this many characters dealt. */
export const freshStart = 5;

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
