// Plays random matches of every shape to their end, for the tests that check what comes after it.

import assert from 'node:assert/strict';
import { completeStep } from '../../src/domain/bidWar.ts';
import { leaveMatch } from '../../src/domain/connection.ts';
import type { Match, ModeKey, RandomInt, WinRuleKey } from '../../src/domain/match.ts';
import { completeTurn, openFirstTurn, startMatch } from '../../src/domain/turns.ts';
import { attributes, makeCharacter, startTime } from './helpers.ts';
import { seededRandom } from './simulateMatch.ts';

export const shapes: { mode: ModeKey; seats: number }[] = [
  { mode: 'normal', seats: 2 },
  { mode: 'normal', seats: 3 },
  { mode: 'normal', seats: 4 },
  { mode: 'team-duel', seats: 4 },
  { mode: 'mega-draft', seats: 2 },
  { mode: 'mega-draft', seats: 4 },
  { mode: 'bid-war', seats: 2 },
  { mode: 'bid-war', seats: 4 },
];

/**
 * A match in this shape, where every turn times out and the server picks at random, and
 * now and then someone leaves. The seed decides everything except the way to win, so two
 * ways to win with the same seed see exactly the same picks.
 */
export function playRandomMatch(seed: number, { mode, seats }: (typeof shapes)[number], howToWin: WinRuleKey): Match {
  const randomInt: RandomInt = seededRandom(seed);
  // Coarse ratings in half of the matches, so that equal scores and draws come up.
  const rate = () => (seed % 2 === 0 ? randomInt(101) : randomInt(3) * 50);
  const pool = Array.from({ length: 30 + randomInt(10) }, (_, index) => makeCharacter(`c${index}`, rate(), rate(), rate()));
  const hasTeams = mode === 'team-duel' || ((mode === 'mega-draft' || mode === 'bid-war') && seats === 4);
  const players = ['a', 'b', 'c', 'd'].slice(0, seats).map((playerId, seat) => ({ playerId, seat, team: hasTeams ? (seat < seats / 2 ? (1 as const) : (2 as const)) : null }));
  const match = startMatch({ mode, howToWin, players, attributes, pool, turnSeconds: 10 }, startTime, randomInt);
  let now = startTime;
  while (match.status === 'in_progress') {
    now += 20_000;
    if (match.lookEndsAt !== null) {
      openFirstTurn(match, now, randomInt);
    } else if (randomInt(12) === 0) {
      const active = match.players.filter(({ status }) => status === 'active');
      leaveMatch(match, active[randomInt(active.length)]!.playerId, now, randomInt);
    } else if (match.round) {
      completeStep(match, { source: 'auto', stepId: match.round.stepId }, now, randomInt);
    } else {
      assert.ok(match.turn);
      completeTurn(match, { source: 'auto', turnId: match.turn.turnId }, now, randomInt);
    }
  }
  return match;
}
