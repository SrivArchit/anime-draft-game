// Every way to play. To add one: write its file with the list of rules in types.ts, add
// it to the list here and its key to modeKeySchema in shared/src/room.ts, and describe it
// in docs/game-rules.md. The lobby lists it by itself, from /api/config.

import type { ModeKey } from '../match.ts';
import { normal } from './normal.ts';
import { teamDuel } from './teamDuel.ts';
import type { Mode } from './types.ts';

export type { Mode, Starter } from './types.ts';

/** In the order the lobby lists them. */
export const modes: Mode[] = [normal, teamDuel];

export function modeOf(key: ModeKey): Mode {
  const mode = modes.find((candidate) => candidate.key === key);
  if (!mode) throw new Error(`There is no mode called ${key}.`);
  return mode;
}

/** How many players a team has: half the seats, in a mode with two teams. 0 without teams. */
export const teamSizeOf = (mode: Mode): number => (mode.hasTeams && mode.seats !== null ? mode.seats / 2 : 0);

/** For a player's request, which may name anything. */
export const findMode = (key: string): Mode | undefined => modes.find((mode) => mode.key === key);

/**
 * The modes the host can choose for the next match on the results page, its own first. A
 * mode with fixed seats needs exactly that many players still here. The next match can leave
 * such a mode once fewer are left, or to go back to the mode just played. So a Team duel can
 * become Normal with fewer than 4 players here, Normal a Team duel with exactly 4, and the
 * host can undo that.
 */
export function rematchModes(current: ModeKey, played: ModeKey, here: number): ModeKey[] {
  const from = modeOf(current);
  const canChangeTo = (to: Mode) =>
    to.seats !== null ? here === to.seats : from.seats === null || here < from.seats || to.key === played;
  const others = modes.filter((to) => to !== from && canChangeTo(to));
  return [from.key, ...others.map(({ key }) => key)];
}
