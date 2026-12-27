// Bid war: in every round two cards appear, one open and one face-down, and the two sides
// bid coins in secret for who picks first. 1 against 1, or 2 against 2.
//
// The rounds, their three steps and the coins are in ../bidWar.ts. This file has only what
// the rest of the game asks every mode. As in a Mega draft, 1 against 1 has no teams and
// ends and ranks as a Normal match does, and 2 against 2 plays by the team rules in sides.ts.

import { megaDraft } from './megaDraft.ts';
import type { Mode } from './types.ts';

export const bidWar: Mode = {
  key: 'bid-war',
  name: 'Bid war',
  description: 'Bid coins in secret for the first pick. 1 against 1 or 2 against 2.',
  seats: [2, 4], // never 3
  fillsEverySeat: true,
  players: { min: 2, max: 4 },
  minPool: 30, // each match shows 20, so some always stay unknown
  turnSeconds: 15, // each round has up to three steps this long
  hasTeams: megaDraft.hasTeams,
  cards: { from: 'rounds' },
  hasVote: false, // the results come straight after the last round
  teamForNewcomer: megaDraft.teamForNewcomer,
  checkStart: megaDraft.checkStart,
  // Both sides act at once, so in 1 against 1 this decides nothing. In 2 against 2 it says
  // which teammate has the first round.
  orderOfPlay: megaDraft.orderOfPlay,
  nextPlayer: () => {
    throw new Error('A Bid war has rounds, not turns.');
  },
  suggestersOf: megaDraft.suggestersOf,
  autoPick: (_match, unfilled, randomInt) => unfilled[randomInt(unfilled.length)],
  autoCard: () => undefined, // there are only the round's two cards
  findEndReason: megaDraft.findEndReason,
  buildResults: megaDraft.buildResults,
  fitsRematch: megaDraft.fitsRematch,
};
