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
