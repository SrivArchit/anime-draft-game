// In a Team duel, the two players of a team build one character together. These only
// read the teams in room_state. The server decides everything about them.

import type { PublicConfig, RoomState } from '@anime-draft/shared';

type Pick = RoomState['selections'][number];
type Player = RoomState['players'][number];
export type Team = NonNullable<Player['team']>;

export const teams: Team[] = [1, 2];

/** True in a lobby or match with teams. Every player there has one. */
export const hasTeams = ({ players }: RoomState): boolean => players.some(({ team }) => team !== null);

export const teamOf = ({ players }: RoomState, playerId: string): Team | null =>
  players.find((player) => player.playerId === playerId)?.team ?? null;

/** A team's players, in their order of play. */
export const playersOf = ({ players }: RoomState, team: Team): Player[] => players.filter((player) => player.team === team);

/** Who builds with this player: their team, or only themselves without teams. */
export function buildersOf(state: RoomState, playerId: string): string[] {
  const team = teamOf(state, playerId);
  return team === null ? [playerId] : playersOf(state, team).map((player) => player.playerId);
}

/** The picks of the build that this player is a part of. */
export function picksOfBuild(state: RoomState, playerId: string): Pick[] {
  const builders = buildersOf(state, playerId);
  return state.selections.filter((pick) => builders.includes(pick.playerId));
}

/** A name that a build's players share. A flying card lands on it. */
export function buildKey(state: RoomState, playerId: string): string {
  const team = teamOf(state, playerId);
  return team === null ? playerId : `team ${team}`;
}

/** "Archit & Rin". */
export const namesOf = (players: Player[]): string => players.map(({ username }) => username).join(' & ');

/** The mode of this room, from /api/config. Undefined while it loads. */
export const modeOf = (config: PublicConfig | null, key: RoomState['settings']['mode']) =>
  config?.modes.find((mode) => mode.key === key);
