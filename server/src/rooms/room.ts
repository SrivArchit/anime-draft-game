import type { RankKey, RoomSettings, Team, TitleKey } from '@anime-draft/shared';
import type { Clash } from '../domain/clash.ts';
import type { Match } from '../domain/match.ts';
import type { Vote } from '../domain/vote.ts';
import type { XpNews } from '../xp/news.ts';

/** What everyone in the room sees of an account, next to its name. */
export type Badge = { rank: RankKey; title: TitleKey | null };

export type RoomPlayer = {
  playerId: string;
  username: string;
  tokenHash: string; // PRIVATE. The token itself is never stored.
  accountId: string | null; // PRIVATE. Set when the seat is taken, and null for a guest.
  /** Null for a guest. Not saved with the match, because it changes. */
  badge: Badge | null;
  /** When a dropped player loses their lobby seat. Null while connected. A match keeps its own countdowns. */
  graceEndsAt: number | null;
  /** In a mode with teams. Inside a team, the player earlier in the list goes first. */
  team: Team | null;
  /** Asked to switch teams while the other team was full. Only in a lobby: the results page has the lineup's. */
  wantsToSwitch: boolean;
};

/**
 * A place in a list with teams: the next match's lineup on the results page. The lobby's
 * players have these fields too, so the same rules move both.
 */
export type TeamSeat = {
  playerId: string;
  /** In a mode with teams. Inside a team, the player earlier in the list goes first. Null otherwise. */
  team: Team | null;
  /** Asked to switch teams while the other team was full. */
  wantsToSwitch: boolean;
};

/** While the results of a finished match are shown: who wants to play again, and how. */
export type Rematch = {
  /** The players who pressed Play again, in the order they pressed it. */
  readyIds: string[];
  /** For the next match. The host can change the anime and the turn length, and sometimes the mode. */
  settings: RoomSettings;
  /**
   * The players still here, in the next match's order, with its teams. A player who leaves
   * is taken out, and one who comes back is added at the end. The room's own list stays as
   * the finished match had it, so the old match never changes.
   */
  lineup: TeamSeat[];
  /** When the match ended, or the last Play again, undo, team switch or setting change. The room closes 10 minutes later. */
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
  /**
   * The Clash after a match played to the end, when the way to win has one. While it runs,
   * the results wait. It stays, ended, while the results are shown. Null if the match had none.
   */
  clash: Clash | null;
  /** Only while the results of a finished match are shown. Not while the vote or the Clash is open. */
  rematch: Rematch | null;
  /** The match is over and has signed-in players, who may still wait for its XP. Saved, so that a restart can't lose it. */
  isXpDue: boolean;
  /**
   * What this match gave each signed-in player, by player ID. Each gets only their own. Empty
   * until the results are shown. A rematch starts with an empty one.
   */
  xpNews: Map<string, XpNews>;
};
