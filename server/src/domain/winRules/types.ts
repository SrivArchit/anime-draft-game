// The list of rules that every way of winning fills in. A mode decides who plays, who goes
// next and when the match ends. The way of winning decides, from the finished builds, who won.
// Any way of winning works in every mode.

import type { WinRuleKey } from '../match.ts';

/** What a way of winning compares between two builds. roundsWon is null without a Clash. */
export type Standing = { score: number; roundsWon: number | null };

export type WinRule = {
  key: WinRuleKey;
  /** In the lobby's list. */
  name: string;
  description: string;
  /** A short line shown on every turn, so that nobody forgets. Null for the usual way. */
  notice: string | null;
  /** Whether a mode that has the friends' vote holds it with this way of winning. */
  hasVote: boolean;
  /** Whether the attributes are fought one by one after the last pick. See domain/clash.ts. */
  hasClash: boolean;
  /** Whether a beats b. Equal standings beat neither, so they share a rank. */
  beats: (a: Standing, b: Standing) => boolean;
  /**
   * Which pick is a build's best: the one that raised its score most compared with the
   * pool, or the one that lowered it most. Its weakest pick is the other end.
   */
  bestPick: 'raised-most' | 'lowered-most';
};
