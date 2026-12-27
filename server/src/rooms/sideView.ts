// Builds side_state: what one side of a Bid war has set in the step being played. Only the
// players of that side ever get it. room_state goes to everyone, so none of this is in it.
//
// Copy every field by name, as in publicView.ts.

import type { RoundChoice, SideState } from '@anime-draft/shared';
import { buildOf, findPlayer } from '../domain/match.ts';
import type { Room } from './room.ts';

/** Null when there is no round, or this player isn't playing in it. */
export function buildSideState({ roomCode, matchNumber, match }: Room, playerId: string): SideState | null {
  const round = match?.round;
  if (!match || !round || !match.players.some((player) => player.playerId === playerId)) return null;
  if (findPlayer(match, playerId).status !== 'active') return null;
  const side = round.sides.find((one) => buildOf(match, one.playerId).includes(playerId));
  if (!side) return null;
  return {
    roomCode,
    matchNumber,
    stepId: round.stepId,
    bid: side.bid,
    slot: side.slot,
    suggestion: side.suggestion && { playerId: side.suggestion.playerId, choice: copyChoice(side.suggestion.choice) },
  };
}

export function copyChoice(choice: RoundChoice): RoundChoice {
  if (choice.step === 'bid') return { step: 'bid', amount: choice.amount };
  if (choice.step === 'pick') return { step: 'pick', card: choice.card };
  return { step: 'place', attributeKey: choice.attributeKey };
}
