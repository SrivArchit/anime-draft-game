// The list of rules that every mode fills in. The rest of the game asks the match's mode
// whenever these differ, so each mode's rules stay in its own file.

import type { ErrorCode } from '@anime-draft/shared';
import type { Attribute } from '../../config/game.ts';
import type { EndReason, Match, MatchPlayer, MatchResults, ModeKey, RandomInt, Team } from '../match.ts';

/** A player who would play the match: in the lobby, or ready for a rematch. */
export type Starter = { team: Team | null; isConnected: boolean };

export type Mode = {
  key: ModeKey;
  /** In the lobby's list. */
  name: string;
  description: string;
  /** The lobby's seats: always this many, or null when the host chooses from lobbyOptions.maxPlayers. */
  seats: number | null;
  /** Connected players a match needs: at least and at most. */
  players: { min: number; max: number };
  /** Two teams that each build one character. Without teams, each player builds their own. */
  hasTeams: boolean;
  /**
   * How a player gets a card. 'dealt': one card per turn, from the match's shuffled deck
   * (see deck.ts). A mode where players choose from open cards would add its own value.
   */
  cards: 'dealt';
  /** "Who do you think won?" between the last pick and the scores. */
  hasVote: boolean;
  /** The team that a new player joins, given everyone's teams now. Null without teams. */
  teamForNewcomer: (teams: (Team | null)[]) => Team | null;
  /** Why a match can't start with these players, or null when it can. */
  checkStart: (starters: Starter[]) => Extract<ErrorCode, 'NOT_ENOUGH_PLAYERS' | 'TEAMS_NOT_READY'> | null;
  /** Who plays the next turn. afterSeat is the seat whose turn just ended, or null for the first turn. */
  nextPlayer: (match: Match, afterSeat: number | null) => MatchPlayer;
  /** Who may suggest an attribute to the player whose turn it is. None in a mode without teams. */
  suggestersOf: (match: Match, pickerId: string) => string[];
  /** The attribute that the server picks when time runs out. */
  autoPick: (match: Match, unfilled: Attribute[], randomInt: RandomInt) => Attribute | undefined;
  /** Why the match is over, or null while it goes on. */
  findEndReason: (match: Match) => EndReason | null;
  /** Who won, the scores, and each build's best and weakest pick. */
  buildResults: (match: Match, endReason: EndReason) => MatchResults;
};
