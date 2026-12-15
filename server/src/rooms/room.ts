import type { RoomSettings } from '@anime-draft/shared';
import type { Match } from '../domain/match.ts';

export type RoomPlayer = {
  playerId: string;
  username: string;
  tokenHash: string; // PRIVATE. The token itself is never stored.
  /** When a dropped player loses their lobby seat. Null while connected. A match keeps its own countdowns. */
  graceEndsAt: number | null;
};

/** A live room. It holds private data, so never send it to a client. */
export type Room = {
  roomCode: string;
  /** Goes up by one with every change that players can see. */
  version: number;
  hostId: string;
  settings: RoomSettings;
  /** In seat order: the first player has seat 0. The list is fixed once the match starts. */
  players: RoomPlayer[];
  /** Null while the room is a lobby. */
  match: Match | null;
  /** The ID of the saved match. Null while the room is a lobby, because lobbies aren't saved. */
  gameId: string | null;
  /** When the match started. Null before that. */
  matchStartedAt: number | null;
  /** The last time someone joined, left or changed a setting in the lobby. */
  lobbyActiveAt: number;
  /** When the match ended. Null before that. */
  matchEndedAt: number | null;
};
