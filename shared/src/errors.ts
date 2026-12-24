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
  // The host's lobby
  'NOT_HOST',
  'INVALID_SETTINGS',
  'NOT_ENOUGH_PLAYERS',
  'POOL_TOO_SMALL',
  // A rematch
  'NOT_READY',
  // Picking
  'GAME_NOT_ACTIVE',
  'TURN_ENDED',
  'NOT_YOUR_TURN',
  'UNKNOWN_ATTRIBUTE',
  'ATTRIBUTE_FILLED',
]);

export type ErrorCode = z.infer<typeof errorCodeSchema>;
