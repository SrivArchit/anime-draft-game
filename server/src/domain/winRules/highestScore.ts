// Highest score: the way the game has always been won. test/rooms/normalBaseline.test.ts
// and test/domain/winRules.test.ts check that it stays exactly the same.

import type { WinRule } from './types.ts';

export const highestScore: WinRule = {
  key: 'highest-score',
  name: 'Highest score',
  description: 'The highest score wins.',
  notice: null,
  hasVote: true,
  hasClash: false,
  beats: (a, b) => a.score > b.score,
  bestPick: 'raised-most',
};
