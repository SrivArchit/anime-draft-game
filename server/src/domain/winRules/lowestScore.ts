// Lowest score: the worst build wins. The score is worked out as always, and the lowest wins.

import type { WinRule } from './types.ts';

export const lowestScore: WinRule = {
  key: 'lowest-score',
  name: 'Lowest score',
  description: 'The worst build wins: the lowest score wins.',
  notice: 'Lowest score wins',
  hasVote: true,
  hasClash: false,
  beats: (a, b) => a.score < b.score,
  // The pick that pulled the score down most helped most.
  bestPick: 'lowered-most',
};
