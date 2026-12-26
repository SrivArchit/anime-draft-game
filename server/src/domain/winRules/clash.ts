// Clash: after the last pick, the attributes are fought one by one, and most rounds won
// wins the match. Equal rounds go to the higher score, and equal scores too are a draw.
// The rounds themselves are in domain/clash.ts.

import type { WinRule } from './types.ts';

export const clash: WinRule = {
  key: 'clash',
  name: 'Clash',
  description: 'After the last pick, the attributes fight one by one. Most rounds won wins.',
  notice: 'Clash after the last pick',
  // The Clash itself shows who won, so there is nothing left to guess.
  hasVote: false,
  hasClash: true,
  beats: (a, b) => {
    const [mine, theirs] = [a.roundsWon ?? 0, b.roundsWon ?? 0];
    return mine > theirs || (mine === theirs && a.score > b.score);
  },
  bestPick: 'raised-most',
};
