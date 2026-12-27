// Reads a Bid war's round from room_state. The server decides everything about it.

import type { RoomState, RoundCard, RoundState, SideState } from '@anime-draft/shared';
import type { Character } from './CharacterCard.tsx';
import { teamOf } from './teams.ts';

export type RoundSide = RoundState['sides'][number];

/** Your own side and the other one. The server always sends two. */
export function sidesFor(round: RoundState, myId: string): { mine: RoundSide; other: RoundSide } {
  const [one, two] = round.sides as [RoundSide, RoundSide];
  return one.playerIds.includes(myId) ? { mine: one, other: two } : { mine: two, other: one };
}

/** What your side has set in secret, if it belongs to the step on the page. An older one says nothing. */
export const sideStateOf = (sideState: SideState | null, { matchNumber }: RoomState, { stepId }: RoundState): SideState | null =>
  sideState?.matchNumber === matchNumber && sideState.stepId === stepId ? sideState : null;

/** In the last round each side has one free slot, so the two cards only show for a moment. */
export const isLastLook = ({ step, number, roundCount }: RoundState): boolean => step === 'place' && number === roundCount;

/** Which of the two cards this side has or gets. Null until the first side has picked. */
export function cardOfSide({ taken, firstId }: RoundState, side: RoundSide): RoundCard | null {
  if (taken === null) return null;
  if (side.playerId === firstId) return taken;
  return taken === 'open' ? 'face-down' : 'open';
}

/** The character of a side's card, once it is known. */
export function characterOfSide(round: RoundState, side: RoundSide): Character | null {
  const card = cardOfSide(round, side);
  return card === null ? null : card === 'open' ? round.open : round.faceDown.character;
}

export const usernameOf = ({ players }: RoomState, playerId: string): string => players.find((player) => player.playerId === playerId)?.username ?? '';

/** "You" or "Kabir". With teams: "Your team" or "Team 2". */
export function sideName(state: RoomState, myId: string, side: RoundSide): string {
  const team = teamOf(state, side.playerId);
  if (side.playerIds.includes(myId)) return team === null ? 'You' : 'Your team';
  return team === null ? usernameOf(state, side.playerId) : `Team ${team}`;
}

export const coinsText = (coins: number): string => `${coins} ${coins === 1 ? 'coin' : 'coins'}`;
