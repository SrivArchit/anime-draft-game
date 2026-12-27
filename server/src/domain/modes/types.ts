// The list of rules that every mode fills in. The rest of the game asks the match's mode
// whenever these differ, so each mode's rules stay in its own file.

import type { ErrorCode } from '@anime-draft/shared';
import type { Attribute } from '../../config/game.ts';
import type { EndReason, Match, MatchPlayer, MatchResults, ModeKey, RandomInt, Team } from '../match.ts';

/** A player who would play the match: in the lobby, or ready for a rematch. */
export type Starter = { team: Team | null; isConnected: boolean };

/**
 * How a player gets a card. 'deck': one card per turn, dealt from the match's shuffled deck
 * (see deck.ts). 'open': this many cards lie open from the start, and on each turn the player
 * chooses one. Everyone first looks at them for lookSeconds, and nobody can take one then.
 * 'rounds': two cards per round from the match's deck, which the sides bid for (see bidWar.ts).
 */
export type Cards = { from: 'deck' } | { from: 'open'; count: number; lookSeconds: number } | { from: 'rounds' };

export type Mode = {
  key: ModeKey;
  /** In the lobby's list. */
  name: string;
  description: string;
  /** The seat counts the host can choose in the lobby. With only one, it is fixed. Never more than 4. */
  seats: number[];
  /** True when a match needs every seat filled by a connected player. False when any 2 or more can play. */
  fillsEverySeat: boolean;
  /** Connected players a match needs: at least and at most. */
  players: { min: number; max: number };
  /** A match needs at least this many characters in its chosen anime. */
  minPool: number;
  /** When the host chooses this mode, the turn length becomes this many seconds. Null keeps it. */
  turnSeconds: number | null;
  /** Whether a match with this many seats is played in two teams that each build one character. */
  hasTeams: (seats: number) => boolean;
  cards: Cards;
  /** "Who do you think won?" between the last pick and the scores. */
  hasVote: boolean;
  /** The team that a new player joins, given everyone's teams now and the size of a team. Null without teams. */
  teamForNewcomer: (teams: (Team | null)[], teamSize: number) => Team | null;
  /** Why a match can't start with these players in this many seats, or null when it can. */
  checkStart: (starters: Starter[], seats: number) => Extract<ErrorCode, 'NOT_ENOUGH_PLAYERS' | 'TEAMS_NOT_READY'> | null;
  /** Who plays first, second and so on in the first round, as player Ids. Decided when the match starts. */
  orderOfPlay: (players: MatchPlayer[], randomInt: RandomInt) => string[];
  /** Who plays the next turn. afterSeat is the seat whose turn just ended, or null for the first turn. */
  nextPlayer: (match: Match, afterSeat: number | null) => MatchPlayer;
  /** Who may suggest to the player whose turn it is: their teammate. None in a match without teams. */
  suggestersOf: (match: Match, pickerId: string) => string[];
  /** The attribute that the server picks when time runs out. */
  autoPick: (match: Match, unfilled: Attribute[], randomInt: RandomInt) => Attribute | undefined;
  /** With open cards: the Id of the card that the server takes when time runs out. Unused when cards are dealt. */
  autoCard: (match: Match, randomInt: RandomInt) => string | undefined;
  /** Why the match is over, or null while it goes on. */
  findEndReason: (match: Match) => EndReason | null;
  /** Who won, the scores, and each build's best and weakest pick. */
  buildResults: (match: Match, endReason: EndReason) => MatchResults;
  /** Whether the host may make the next match this mode, on the results page, with this many players still here. */
  fitsRematch: (playersHere: number) => boolean;
};
