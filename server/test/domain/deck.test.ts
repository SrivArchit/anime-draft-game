import assert from 'node:assert/strict';
import { randomInt as cryptoRandomInt } from 'node:crypto';
import { test } from 'node:test';
import { attributes as realAttributes } from '../../src/config/game.ts';
import { freshStartFor, newDeck, shuffle } from '../../src/domain/deck.ts';
import type { DraftCharacter, Match, RandomInt } from '../../src/domain/match.ts';
import { completeTurn, startMatch } from '../../src/domain/turns.ts';
import { startTime } from './helpers.ts';

/** The same secure random numbers the server uses. */
const secure: RandomInt = (max) => cryptoRandomInt(max);

const makeIds = (count: number) => Array.from({ length: count }, (_, index) => `c${index}`);

/**
 * Runs `make` once with every list of random numbers it could get, and counts how often
 * each result comes out. Every run asks for numbers in the same ranges, so every run is
 * exactly as likely as any other. A result that comes out once per run is then exactly
 * as likely as every other result.
 */
function everyResult(make: (randomInt: RandomInt) => string[]): Map<string, number> {
  const results = new Map<string, number>();
  const rangeLists = new Set<string>();
  let choices: number[] = [];
  for (;;) {
    const ranges: number[] = [];
    const result = make((max) => {
      const choice = choices[ranges.length] ?? 0;
      choices[ranges.length] = choice;
      ranges.push(max);
      return choice;
    });
    const key = result.join(' ');
    results.set(key, (results.get(key) ?? 0) + 1);
    rangeLists.add(ranges.join(','));

    // The next list, like an odometer: the last number that can go up goes up by one.
    let index = ranges.length - 1;
    while (index >= 0 && (choices[index] ?? 0) + 1 >= (ranges[index] ?? 0)) index -= 1;
    if (index < 0) break;
    choices = [...choices.slice(0, index), (choices[index] ?? 0) + 1];
  }
  assert.equal(rangeLists.size, 1, 'every run must ask for the same ranges');
  return results;
}

/** A character with a rating for every real attribute. The value doesn't matter here. */
const makeCharacter = (slug: string): DraftCharacter => ({
  slug,
  name: slug,
  title: '',
  anime: 'Test Anime',
  imageUrl: 'https://example.com/a.png',
  ratings: Object.fromEntries(realAttributes.map(({ key }) => [key, 50])),
  ratingVersion: 1,
});

/** Starts a match with all 10 real attributes and plays it to the end. Returns every character dealt. */
function playWholeMatch(playerCount: number, groupSize: number, randomInt: RandomInt): string[] {
  const players = Array.from({ length: playerCount }, (_, seat) => ({ playerId: `p${seat}`, seat }));
  const attributes = realAttributes.map(({ key, name, description, weight }) => ({ key, name, description, weight }));
  const pool = makeIds(groupSize).map(makeCharacter);
  const match: Match = startMatch({ players, attributes, pool, turnSeconds: 10 }, startTime, randomInt);

  const dealt: string[] = [];
  while (match.turn) {
    const { turnId, deadlineAt, character } = match.turn;
    assert.ok(character, 'a Normal match deals a card each turn');
    dealt.push(character.slug);
    // The turn times out, so the server picks for the player with the same random numbers.
    const result = completeTurn(match, { source: 'auto', turnId }, deadlineAt ?? 0, randomInt);
    assert.deepEqual(result, { ok: true, changed: true });
  }
  assert.equal(dealt.length, playerCount * realAttributes.length);
  return dealt;
}

/**
 * Pearson's chi-square: how far the counts are from all being equal. With 50 degrees of
 * freedom a fair deal goes over 120 about once in 7 million runs, so the test doesn't flake.
 */
function chiSquare(counts: number[]): number {
  const total = counts.reduce((sum, count) => sum + count, 0);
  const expected = total / counts.length;
  return counts.reduce((sum, count) => sum + (count - expected) ** 2 / expected, 0);
}

// --- Shuffling ----------------------------------------------------------------

test('a shuffle keeps every character once, and 0 keeps the order', () => {
  const ids = makeIds(10);
  assert.deepEqual(shuffle(ids, () => 0), ids);
  assert.deepEqual([...shuffle(ids, secure)].sort(), [...ids].sort());
  assert.deepEqual(ids, makeIds(10), 'the list it was given is left as it was');
});

test('a shuffle can give every order, each exactly as likely', () => {
  const results = everyResult((randomInt) => shuffle(makeIds(5), randomInt));
  assert.equal(results.size, 120); // 5 × 4 × 3 × 2 × 1 orders
  assert.deepEqual(new Set(results.values()), new Set([1]));
});

// --- A new deck ---------------------------------------------------------------

test('a new deck avoids the last 5 dealt at its start, or fewer in a very small group', () => {
  const counts = [1, 2, 3, 7, 9, 10, 11, 51, 300].map((size) => `${size}: ${freshStartFor(size)}`);
  assert.deepEqual(counts, ['1: 0', '2: 1', '3: 1', '7: 3', '9: 4', '10: 5', '11: 5', '51: 5', '300: 5']);
});

test('a group of 10 after c5 to c9: every allowed order is exactly as likely, and no other comes out', () => {
  const ids = makeIds(10);
  const recentlyDealt = ['c5', 'c6', 'c7', 'c8', 'c9'];
  const results = everyResult((randomInt) => newDeck(ids, recentlyDealt, randomInt));

  for (const deck of results.keys()) {
    const order = deck.split(' ');
    assert.deepEqual([...order].sort(), [...ids].sort(), 'every character once');
    assert.ok(!order.slice(0, 5).some((id) => recentlyDealt.includes(id)), `${deck} starts with a recent one`);
  }
  // The allowed orders: c0 to c4 in any order, then c5 to c9 in any order.
  assert.equal(results.size, 120 * 120);
  assert.deepEqual(new Set(results.values()), new Set([1]));
});

test('a group of 7 avoids only the last 3, and earlier ones may start the deck', () => {
  const ids = makeIds(7);
  const recentlyDealt = ['c2', 'c3', 'c4', 'c5', 'c6'];
  const results = everyResult((randomInt) => newDeck(ids, recentlyDealt, randomInt));

  for (const deck of results.keys()) {
    const order = deck.split(' ');
    assert.deepEqual([...order].sort(), [...ids].sort());
    assert.ok(!order.slice(0, 3).some((id) => ['c4', 'c5', 'c6'].includes(id)), deck);
  }
  // 4 × 3 × 2 ways to start with three of c0 to c3, then the other 4 in any order.
  assert.equal(results.size, 24 * 24);
  assert.deepEqual(new Set(results.values()), new Set([1]));
  assert.ok([...results.keys()].some((deck) => deck.startsWith('c2')));
});

test('characters that left the game are ignored, and a group of one always deals the same one', () => {
  const deck = newDeck(['c0', 'c1', 'c2'], ['gone', 'c2'], () => 0);
  assert.deepEqual(deck, ['c0', 'c1', 'c2']);
  assert.deepEqual(newDeck(['c0'], ['c0'], secure), ['c0']);
});

// --- Whole matches ---------------------------------------------------------------

test('a group of exactly 10: every deck deals all 10, and a new deck never starts with the last 5', () => {
  for (let run = 0; run < 500; run += 1) {
    const dealt = playWholeMatch(4, 10, secure); // 40 turns, so 4 decks
    for (let start = 0; start < dealt.length; start += 10) {
      const deck = dealt.slice(start, start + 10);
      assert.equal(new Set(deck).size, 10, `deck ${start / 10 + 1} repeats a character: ${deck.join(' ')}`);
      if (start === 0) continue;
      const lastFive = dealt.slice(start - 5, start);
      const firstFive = deck.slice(0, 5);
      assert.ok(!firstFive.some((id) => lastFive.includes(id)), `${lastFive.join(' ')} | ${firstFive.join(' ')}`);
    }
  }
});

test('no repeats while the deck lasts, and every character is dealt equally often', () => {
  // 51 characters, as many as Special Mentions has, and 20-turn matches.
  const groupSize = 51;
  const matches = 4_000;
  const all = new Map<string, number>(makeIds(groupSize).map((id) => [id, 0]));
  const firstTurn = new Map(all);

  for (let run = 0; run < matches; run += 1) {
    const dealt = playWholeMatch(2, groupSize, secure);
    assert.equal(new Set(dealt).size, dealt.length, `a character came twice: ${dealt.join(' ')}`);
    for (const id of dealt) all.set(id, (all.get(id) ?? 0) + 1);
    const [first] = dealt;
    if (first) firstTurn.set(first, (firstTurn.get(first) ?? 0) + 1);
  }

  // Every character was dealt about 4,000 × 20 / 51, or 1,569 times, and came first about 78 times.
  assert.ok(chiSquare([...all.values()]) < 120, `uneven over all turns: ${[...all.values()].join(' ')}`);
  assert.ok(chiSquare([...firstTurn.values()]) < 120, `uneven first turns: ${[...firstTurn.values()].join(' ')}`);
});
