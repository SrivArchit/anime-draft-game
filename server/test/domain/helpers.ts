import assert from 'node:assert/strict';
import { timing } from '../../src/config/game.ts';
import type { DraftCharacter, Match, RandomInt, Turn } from '../../src/domain/match.ts';
import { completeTurn, startMatch } from '../../src/domain/turns.ts';

// Three attributes keep the tests short. The weights still add up to 100.
export const attributes = [
  { key: 'strength', name: 'Strength', description: '', weight: 50 },
  { key: 'speed', name: 'Speed', description: '', weight: 30 },
  { key: 'iq', name: 'IQ', description: '', weight: 20 },
];

export const makeCharacter = (slug: string, strength: number, speed: number, iq: number): DraftCharacter => ({
  slug,
  name: slug.toUpperCase(),
  title: 'The Tester',
  anime: 'Test Anime',
  imageUrl: `https://example.com/${slug}.png`,
  ratings: { strength, speed, iq },
  ratingVersion: 1,
});

/** Always chooses the first character and the first unfilled attribute. */
export const first: RandomInt = () => 0;

/** Returns the given numbers in order, then 0. */
export function sequence(...numbers: number[]): RandomInt {
  return () => numbers.shift() ?? 0;
}

export const startTime = 1_000_000;
export const turnMs = 10_000 + timing.turnBufferMs;
export const { graceMs } = timing;

type Options = { pool?: DraftCharacter[]; randomInt?: RandomInt };

/** Starts a match between players a, b, c and d, in seat order. */
export function makeMatch(playerCount: number, { pool, randomInt = first }: Options = {}): Match {
  const players = ['a', 'b', 'c', 'd'].slice(0, playerCount).map((playerId, seat) => ({ playerId, seat }));
  return startMatch(
    { players, attributes, pool: pool ?? [makeCharacter('hero', 60, 50, 40)], turnSeconds: 10 },
    startTime,
    randomInt,
  );
}

export function currentTurn(match: Match): Turn {
  assert.ok(match.turn, 'expected a live turn');
  return match.turn;
}

/** The current turn's card, in a mode that deals one card per turn. */
export function currentCard(match: Match): DraftCharacter {
  const { character } = currentTurn(match);
  assert.ok(character, 'expected a dealt card');
  return character;
}

/** The active player picks an attribute. */
export function pick(match: Match, attributeKey: string, now = startTime, randomInt: RandomInt = first) {
  const { turnId, playerId } = currentTurn(match);
  return completeTurn(match, { source: 'manual', turnId, playerId, attributeKey }, now, randomInt);
}

export const timeOut = (match: Match, now: number, randomInt: RandomInt = first) =>
  completeTurn(match, { source: 'auto', turnId: currentTurn(match).turnId }, now, randomInt);

/** Plays several picks in a row and checks that each one counted. */
export function pickAll(match: Match, ...attributeKeys: string[]) {
  for (const key of attributeKeys) assert.deepEqual(pick(match, key), { ok: true, changed: true });
}
