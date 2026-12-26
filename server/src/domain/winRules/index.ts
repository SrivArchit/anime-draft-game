// Every way to win. To add one: write its file with the list of rules in types.ts, add it
// to the list here and its key to winRuleKeySchema in shared/src/room.ts, and describe it
// in docs/game-rules.md. The lobby lists it by itself, from /api/config.

import type { WinRuleKey } from '../match.ts';
import { clash } from './clash.ts';
import { highestScore } from './highestScore.ts';
import { lowestScore } from './lowestScore.ts';
import type { WinRule } from './types.ts';

export type { Standing, WinRule } from './types.ts';

/** In the order the lobby lists them. The first is the default. */
export const winRules: WinRule[] = [highestScore, clash, lowestScore];

export function winRuleOf(key: WinRuleKey): WinRule {
  const rule = winRules.find((candidate) => candidate.key === key);
  if (!rule) throw new Error(`There is no way to win called ${key}.`);
  return rule;
}

/** For a player's request, which may name anything. */
export const findWinRule = (key: string): WinRule | undefined => winRules.find((rule) => rule.key === key);
