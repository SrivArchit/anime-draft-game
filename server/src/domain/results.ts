// When a match ends. The match's mode decides when that is, who won and how the
// builds rank. scoring.ts has the score and the best and weakest pick.

import type { Match } from './match.ts';
import { modeOf } from './modes/index.ts';

/** Ends the match if nothing is left to play. Returns true if it ended. */
export function finishIfOver(match: Match): boolean {
  const mode = modeOf(match.mode);
  const endReason = mode.findEndReason(match);
  if (!endReason) return false;

  match.status = endReason === 'abandoned' ? 'abandoned' : 'finished';
  match.turn = null;
  match.round = null;
  match.lookEndsAt = null; // everyone on one side may leave while the cards are looked at
  match.results = mode.buildResults(match, endReason);
  return true;
}
