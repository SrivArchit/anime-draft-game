import { z } from 'zod';

// Every error code a player can receive. The game rules also have internal
// codes for the server's own timers. Those are not listed, so they can't be sent.
export const errorCodeSchema = z.enum([
  // Any event
  'INVALID_PAYLOAD',
  'RATE_LIMITED',
  'NOT_IN_ROOM',
  'SERVER_ERROR',
  // Creating and joining
  'ALREADY_IN_ROOM',
  'ROOM_NOT_FOUND',
  'GAME_ALREADY_STARTED',
  'ROOM_FULL',
  'USERNAME_TAKEN',
  // Only for signed-in players: a second seat in one room, a sign-in that has ended, and
  // a database that can't be reached
  'ACCOUNT_IN_ROOM',
  'SIGNED_OUT',
  'ACCOUNT_NOT_CHECKED',
  // The host's lobby
  'NOT_HOST',
  'INVALID_SETTINGS',
  'NOT_ENOUGH_PLAYERS',
  'POOL_TOO_SMALL',
  // A Team duel: 4 connected players, 2 on each team
  'TEAMS_NOT_READY',
  'NOT_TEAM_DUEL',
  // Only the picker's teammate can suggest an attribute
  'NOT_TEAMMATE',
  // A rematch
  'NOT_READY',
  // Picking
  'GAME_NOT_ACTIVE',
  'TURN_ENDED',
  'NOT_YOUR_TURN',
  'UNKNOWN_ATTRIBUTE',
  'ATTRIBUTE_FILLED',
  // Mega draft: the card isn't one of the open cards, or it's taken
  'CARD_NOT_OPEN',
  // Bid war: more coins than the side has, or a change after locking in
  'BID_TOO_HIGH',
  'ALREADY_LOCKED',
  // "This feels wrong" on the results page
  'NOT_ON_RESULTS',
  'UNKNOWN_PICK',
  'NOT_SAVED',
  // The friends' vote, after the last pick
  'VOTE_CLOSED',
  'UNKNOWN_PLAYER',
  // Skip pressed when no Clash is running, or by someone not in it
  'CLASH_OVER',
]);

export type ErrorCode = z.infer<typeof errorCodeSchema>;
