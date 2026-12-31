// The last check before a message leaves the server.

import type { ErrorCode } from '@anime-draft/shared';
import type { z } from 'zod';
import { errorText } from '../errorText.ts';

/**
 * Builds a message and checks it with its strict schema. Returns null if it must
 * not be sent. A bad message is a bug, but it never stops the server.
 */
export function checkOutgoing<T>(name: string, schema: z.ZodType<T>, build: () => unknown): T | null {
  let message: unknown;
  try {
    message = build();
  } catch (error) {
    logError(`Building ${name}`, error);
    return null;
  }

  const result = schema.safeParse(message);
  if (result.success) return result.data;
  console.error(`${name} was not sent. Problem at: ${findPaths(result.error).join(', ')}`);
  return null;
}

/** Only where the problem is, such as players.0.rating. The value could be private, so it is never included. */
function findPaths(error: z.ZodError): string[] {
  return error.issues.flatMap((issue) => {
    const extraFields = issue.code === 'unrecognized_keys' ? issue.keys : [];
    const paths = extraFields.length > 0 ? extraFields.map((key) => [...issue.path, key]) : [issue.path];
    return paths.map((path) => path.join('.') || 'the top level');
  });
}

export function logError(action: string, error: unknown): void {
  console.error(`${action} failed.`, errorText(error));
}

/** For the limits on new rooms and joining, where a moment is not enough. */
export const addressLimitMessage = 'Too many requests from your network. Try again in a few minutes.';
export const matchLimitMessage = 'Too many matches were started from your network. Try again in an hour.';

/** Record makes TypeScript report any code that has no message. */
export const errorMessages: Record<ErrorCode, string> = {
  INVALID_PAYLOAD: 'That request was not valid.',
  RATE_LIMITED: 'Too many requests. Wait a moment and try again.',
  NOT_IN_ROOM: 'You are not in a room.',
  SERVER_ERROR: 'Something went wrong on the server.',
  ALREADY_IN_ROOM: 'You are already in a room.',
  ROOM_NOT_FOUND: 'There is no room with that code.',
  GAME_ALREADY_STARTED: 'That game has already started.',
  ROOM_FULL: 'That room is full.',
  USERNAME_TAKEN: 'Someone in that room already has that name.',
  ACCOUNT_IN_ROOM: 'You’re already in that room, in another tab or on another device.',
  SIGNED_OUT: 'You’ve been signed out. Sign in again, or play as a guest.',
  ACCOUNT_NOT_CHECKED: 'We can’t check your account right now. Try again, or play as a guest.',
  NOT_HOST: 'Only the host can do that.',
  INVALID_SETTINGS: 'Those settings are not available.',
  NOT_ENOUGH_PLAYERS: 'You need at least two players to start.',
  POOL_TOO_SMALL: 'The chosen anime do not have enough characters.',
  TEAMS_NOT_READY: 'A Team duel needs 4 connected players, 2 on each team.',
  NOT_TEAM_DUEL: 'That works only in a Team duel.',
  NOT_TEAMMATE: 'Only the picker’s teammate can suggest an attribute.',
  NOT_READY: 'Press Play again before you start the rematch.',
  GAME_NOT_ACTIVE: 'There is no game in progress.',
  TURN_ENDED: 'That turn is already over.',
  NOT_YOUR_TURN: 'It is not your turn.',
  UNKNOWN_ATTRIBUTE: 'There is no such attribute.',
  ATTRIBUTE_FILLED: 'You have already filled that attribute.',
  CARD_NOT_OPEN: 'That card has been taken, or it isn’t one of the open cards.',
  BID_TOO_HIGH: 'You don’t have that many coins.',
  ALREADY_LOCKED: 'You have already locked that in.',
  NOT_ON_RESULTS: 'That works only while the results are shown.',
  UNKNOWN_PICK: 'There is no such pick in this match.',
  NOT_SAVED: 'That wasn’t saved. Try again.',
  VOTE_CLOSED: 'The vote is over.',
  CLASH_OVER: 'The Clash is over.',
  UNKNOWN_PLAYER: 'That player isn’t in the vote.',
};
