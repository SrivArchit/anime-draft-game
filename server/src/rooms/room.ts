import type { RoomSettings, Team } from '@anime-draft/shared';
import type { Match } from '../domain/match.ts';
import type { Vote } from '../domain/vote.ts';

export type RoomPlayer = {
  playerId: string;
  username: string;
  tokenHash: string; // PRIVATE. The token itself is never stored.
  /** When a dropped player loses their lobby seat. Null while connected. A match keeps its own countdowns. */
  graceEndsAt: number | null;
  /** In a mode with teams. Inside a team, the player earlier in the list goes first. */
  team: Team | null;
  /** Asked to switch teams while the other team was full. Only in a lobby. */
  wantsToSwitch: boolean;
};

/** While the results of a finished match are shown: who wants to play again, and how. */
export type Rematch = {
  /** The players who pressed Play again, in the order they pressed it. */
  readyIds: string[];
  /** For the next match. The host can change the anime and the turn length. */
  settings: RoomSettings;
  /** When the match ended, or the last Play again, undo or setting change. The room closes 10 minutes later. */
  activeAt: number;
  /** When the role moves if the host is still away. Null while the host is here. Not saved. */
  hostMovesAt: number | null;
};

/** A live room. It holds private data, so never send it to a client. */
export type Room = {
  roomCode: string;
  /** Goes up by one with every change that players can see. */
  version: number;
  hostId: string;
  /** The lobby's settings, or those of the match being played or shown. */
  settings: RoomSettings;
  /**
   * In seat order: the first player has seat 0. The list is fixed once the match starts.
   * In a Team duel lobby the order inside each team is also its turn order.
   */
  players: RoomPlayer[];
  /** Null while the room is a lobby. */
  match: Match | null;
  /** 1 for the room's first match, 2 for its first rematch, and so on. */
  matchNumber: number;
  /** The ID of the saved match. Null while the room is a lobby, because lobbies aren't saved. A rematch gets a new one. */
  gameId: string | null;
  /** When the match started. Null before that. */
  matchStartedAt: number | null;
  /** The last time someone joined, left or changed a setting in the lobby. */
  lobbyActiveAt: number;
  /** When the match ended. Null before that. */
  matchEndedAt: number | null;
  /**
   * "Who do you think won?" after a match played to the end. While it is open, the results
   * wait. It stays, closed, while the results are shown. Null if the match had none.
   */
  vote: Vote | null;
  /** Only while the results of a finished match are shown. Not while the vote is open. */
  rematch: Rematch | null;
};
