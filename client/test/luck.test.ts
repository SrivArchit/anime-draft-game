// The sentence and the labels of "Luck or skill?" on the results page.

import type { LuckOrSkill, RoomState } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { luckLabels } from '../../server/src/config/game.ts';
import { describeVerdict, luckNames } from '../src/components/luck.ts';

type Results = NonNullable<RoomState['results']>;
type Verdict = LuckOrSkill['verdict'];
type Setup = {
  /** Each side's rank, best first. */
  ranks?: number[];
  /** Only after a Clash. */
  roundsWon?: number[];
  names?: string[];
  isDealt?: boolean;
  isLowest?: boolean;
};

/** The sentence for a match with one player on each side. */
function sentence(verdict: Verdict, { ranks = [1, 2], roundsWon, names = ['You', 'Kabir', 'Rin', 'Mei'], isDealt = true, isLowest = false }: Setup = {}): string {
  const luckOrSkill: LuckOrSkill = {
    sides: ranks.map((_rank, index) => ({ playerIds: [`p${index}`], placing: 50, luck: isDealt ? 'average' : null })),
    verdict,
  };
  const results: Results = {
    endReason: 'completed',
    winnerIds: ranks.flatMap((rank, index) => (rank === 1 ? [`p${index}`] : [])),
    ranking: ranks.map((rank, index) => ({ playerId: `p${index}`, rank, score: 5_000, bestAttribute: null, weakestAttribute: null, roundsWon: roundsWon?.[index] ?? null })),
    teams: null,
    rounds: roundsWon ? [] : null,
    luckOrSkill,
  };
  return describeVerdict(results, luckOrSkill, isLowest ? 'lowest-score' : 'highest-score', (playerId) => names[Number(playerId.slice(1))] ?? '');
}

test('dealt cards: the sentence says what put the winner ahead of second place', () => {
  assert.equal(sentence('cards-and-placing'), 'You beat Kabir with better cards and better placing.');
  assert.equal(sentence('cards'), 'You beat Kabir with better cards, not better placing.');
  assert.equal(sentence('placing'), 'You beat Kabir with better placing, not better cards.');
  assert.equal(sentence('close'), 'Too close to call.');
  // On the other page, and in a Team duel.
  assert.equal(sentence('placing', { names: ['Kabir', 'You'] }), 'Kabir beat you with better placing, not better cards.');
  assert.equal(sentence('cards', { names: ['Team 2', 'Your team'] }), 'Team 2 beat your team with better cards, not better placing.');
});

test('chosen cards: the winner picked stronger ones, and nothing is called luck', () => {
  const chosen = { isDealt: false };
  assert.equal(sentence('cards-and-placing', chosen), 'You picked stronger cards than Kabir and placed them better.');
  assert.equal(sentence('cards', chosen), 'You picked stronger cards than Kabir, but didn’t place them better.');
  assert.equal(sentence('placing', chosen), 'You beat Kabir with better placing, not by picking stronger cards.');
  assert.equal(sentence('close', chosen), 'Too close to call.');
});

test('Lowest score: weaker cards are the ones that help', () => {
  assert.equal(sentence('cards-and-placing', { isLowest: true }), 'You beat Kabir with weaker cards and better placing.');
  assert.equal(sentence('placing', { isLowest: true }), 'You beat Kabir with better placing, not weaker cards.');
  assert.equal(sentence('cards', { isLowest: true, isDealt: false }), 'You picked weaker cards than Kabir, but didn’t place them better.');
});

test('it names everyone who shares second place, and nobody after that', () => {
  assert.equal(sentence('cards', { ranks: [1, 2, 3, 4] }), 'You beat Kabir with better cards, not better placing.');
  assert.equal(sentence('cards', { ranks: [1, 2, 2, 4] }), 'You beat Kabir and Rin with better cards, not better placing.');
  assert.equal(sentence('cards', { ranks: [1, 2, 2, 2] }), 'You beat Kabir, Rin and Mei with better cards, not better placing.');
  assert.equal(sentence('cards', { ranks: [1, 2, 2], names: ['Rin', 'Kabir', 'You'] }), 'Rin beat Kabir and you with better cards, not better placing.');
});

test('a draw is too close to call, and a Clash can be won by its rounds alone', () => {
  assert.equal(sentence('close', { ranks: [1, 1, 3] }), 'Too close to call.');
  const byRounds = 'Cards and placing didn’t decide this one. The rounds did.';
  assert.equal(sentence('close', { roundsWon: [6, 4] }), byRounds);
  assert.equal(sentence('close', { roundsWon: [5, 5] }), 'Too close to call.', 'equal rounds: the score decided it');
  assert.equal(sentence('close', { ranks: [1, 2, 2], roundsWon: [4, 3, 4] }), 'Too close to call.');
  assert.equal(sentence('close', { ranks: [1, 1], roundsWon: [5, 5] }), 'Too close to call.');
  assert.equal(sentence('cards', { roundsWon: [6, 4] }), 'You beat Kabir with better cards, not better placing.');
});

test('every label that the server can send has a name', () => {
  assert.deepEqual(Object.keys(luckNames), luckLabels.map(({ key }) => key));
  assert.deepEqual(Object.values(luckNames), ['Very unlucky', 'Unlucky', 'Average cards', 'Lucky', 'Very lucky']);
});
