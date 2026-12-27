// Every way to play. To add one: write its file with the list of rules in types.ts, add
// it to the list here and its key to modeKeySchema in shared/src/room.ts, and describe it
// in docs/game-rules.md. The lobby lists it by itself, from /api/config.

import type { ModeKey } from '../match.ts';
import { bidWar } from './bidWar.ts';
import { megaDraft } from './megaDraft.ts';
import { normal } from './normal.ts';
import { teamDuel } from './teamDuel.ts';
import type { Mode } from './types.ts';

export type { Cards, Mode, Starter } from './types.ts';

/** In the order the lobby lists them. */
export const modes: Mode[] = [normal, teamDuel, megaDraft, bidWar];

export function modeOf(key: ModeKey): Mode {
  const mode = modes.find((candidate) => candidate.key === key);
  if (!mode) throw new Error(`There is no mode called ${key}.`);
  return mode;
}

/** How many players a team has: half the seats, when a match with this many seats has two teams. 0 without teams. */
export const teamSizeOf = (mode: Mode, seats: number): number => (mode.hasTeams(seats) ? seats / 2 : 0);

/** For a player's request, which may name anything. */
export const findMode = (key: string): Mode | undefined => modes.find((mode) => mode.key === key);

/**
 * The modes the host can choose for the next match on the results page, its own first.
 * Each mode says whether it fits the number of players still here: Normal always, a Team
 * duel exactly 4, and a Mega draft or a Bid war 2 or 4.
 */
export function rematchModes(current: ModeKey, here: number): ModeKey[] {
  const from = modeOf(current);
  const others = modes.filter((to) => to !== from && to.fitsRematch(here));
  return [from.key, ...others.map(({ key }) => key)];
}
