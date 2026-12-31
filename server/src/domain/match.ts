// The shape of a live match, and small helpers the other rule files share.
//
// A match holds private ratings, weights and pool totals. Never send one to a
// client: build the public view by copying named fields.

import type { ErrorCode, MatchResults, ModeKey, RoundCard, RoundChoice, RoundStep, Team, WinRuleKey } from '@anime-draft/shared';
import type { Attribute } from '../config/game.ts';

// Players see the results, so their types are defined once, in shared/.
export type { ClashLabelKey, ClashRound, EndReason, MatchResults, ModeKey, RankingEntry, Team, TeamResult, WinRuleKey } from '@anime-draft/shared';

/** Returns a random whole number from 0 up to, but not including, max. */
export type RandomInt = (max: number) => number;

/** The parts of a catalogue character that the rules need. */
export type DraftCharacter = {
  slug: string;
  name: string;
  /** Shown on the card, such as "Copy Ninja". Never used for scoring. Empty if there is none. */
  title: string;
  anime: string;
  imageUrl: string;
  ratings: Record<string, number>; // PRIVATE
  ratingVersion: number; // PRIVATE
};

export type MatchPlayer = {
  playerId: string;
  seat: number;
  status: 'active' | 'forfeited';
  /** An active player is only ever offline when their profile is full. */
  connection: 'connected' | 'reconnecting' | 'offline';
  /** When a reconnecting player forfeits. Otherwise null. */
  graceEndsAt: number | null;
  forfeitedAt: number | null;
  /** In a mode with teams, the team this player builds with. Null otherwise. */
  team: Team | null;
};

export type Turn = {
  turnId: number;
  playerId: string;
  /** The card dealt for this turn. Null in a mode with open cards, where the player chooses one. */
  character: DraftCharacter | null;
  /** When the turn times out. Null while it is paused. */
  deadlineAt: number | null;
  /** The time left on a paused turn. Null while it is running. */
  pausedRemainingMs: number | null;
  pauseUsed: boolean;
  /** A teammate's suggestion of a free attribute. Null until there is one. Each turn starts without. */
  suggestion: Suggestion | null;
  /** With open cards: a teammate's suggestion of a card. Null until there is one. Each turn starts without. */
  suggestedCard: CardSuggestion | null;
};

export type Suggestion = { playerId: string; attributeKey: string };
export type CardSuggestion = { playerId: string; characterId: string };

export type Selection = {
  turnId: number;
  playerId: string;
  attributeKey: string;
  character: { characterId: string; name: string; title: string; anime: string; imageUrl: string };
  source: 'manual' | 'auto';
  rating: number; // PRIVATE, copied at pick time
  ratingVersion: number; // PRIVATE
  pickedAt: number;
};

/** One side of a Bid war: a player, or a team. */
export type RoundSide = {
  /** Who bids, picks and places for it in this round. */
  playerId: string;
  coins: number;
  /** PRIVATE until both sides are done bidding. The last amount set, 0 at first. */
  bid: number;
  /** PRIVATE until both sides have placed. */
  slot: string | null;
  /** The server chose the slot, because the time ran out. */
  isAutoSlot: boolean;
  /** This step waits for nothing more from this side. */
  isDone: boolean;
  /** PRIVATE to the side. A teammate's suggestion for this step. */
  suggestion: { playerId: string; choice: RoundChoice } | null;
  /** Each side can stop the clock once in a step, while its player is away. */
  pause: 'unused' | 'holding' | 'used';
};

/** The round of a Bid war that is being played. Its rules are in bidWar.ts. */
export type Round = {
  /** Goes up by one with every step: 3 in each round. */
  stepId: number;
  number: number;
  step: RoundStep;
  /** When the step times out. Null while it is paused. */
  deadlineAt: number | null;
  /** The time left on a paused step. Null while it is running. */
  pausedRemainingMs: number | null;
  open: DraftCharacter;
  /** PRIVATE until the card turns over, which is when `taken` is set. */
  faceDown: DraftCharacter;
  /** The face-down card's anime, or null when naming it would say too much. */
  hint: string | null;
  /** The starting player's side first. It stays so for the whole match. */
  sides: [RoundSide, RoundSide];
  /** Which side picks first, and paid. Null while they bid. */
  first: 0 | 1 | null;
  isTie: boolean;
  taken: RoundCard | null;
};

export type Match = {
  /** How this match is played. See modes/. */
  mode: ModeKey;
  /** How this match is won. See winRules/. */
  howToWin: WinRuleKey;
  status: 'in_progress' | 'finished' | 'abandoned';
  turnMs: number;
  attributes: Attribute[]; // weights are PRIVATE
  pool: DraftCharacter[]; // ratings are PRIVATE
  poolTotals: Record<string, number>; // PRIVATE, each attribute's ratings added up
  poolSize: number; // PRIVATE
  /** PRIVATE. The Ids of the characters still to be dealt, next first. See deck.ts. */
  deck: string[];
  /** PRIVATE. The last few Ids dealt, newest last. A new deck doesn't start with the last 5 of them. */
  recentlyDealt: string[];
  /**
   * With open cards: the Ids of the cards laid out at the start, in the order they're shown.
   * Everyone sees them. A taken card stays in the list, and its pick says who took it.
   * Empty when cards are dealt.
   */
  openCards: string[];
  /** With open cards: when the look at the cards ends and the first turn starts. Null once it has. */
  lookEndsAt: number | null;
  /** The round of a Bid war. Null in every other mode, and once the match is over. */
  round: Round | null;
  /** Bid war: who had no coins left, and after which round. Both players of a team. Coins never come back. */
  broke: { playerId: string; round: number }[];
  /** Who plays first, second and so on in the first round, as player Ids. See the mode's orderOfPlay. */
  order: string[];
  /** In seat order. */
  players: MatchPlayer[];
  /** Null once the match is over, while players look at the open cards, and always in a Bid war. */
  turn: Turn | null;
  selections: Selection[];
  /** Null until the match is over. */
  results: MatchResults | null;
};

export type RuleErrorCode =
  // Extract keeps only the codes that also exist in the public list.
  | Extract<
      ErrorCode,
      | 'GAME_NOT_ACTIVE'
      | 'TURN_ENDED'
      | 'NOT_YOUR_TURN'
      | 'UNKNOWN_ATTRIBUTE'
      | 'ATTRIBUTE_FILLED'
      | 'CARD_NOT_OPEN'
      | 'NOT_TEAM_DUEL'
      | 'NOT_TEAMMATE'
      | 'BID_TOO_HIGH'
      | 'ALREADY_LOCKED'
    >
  // Not a public error code. The player gets session_ended with this reason instead.
  | 'FORFEITED'
  // These two only ever answer the server's own timers, never a player.
  | 'TURN_NOT_DUE'
  | 'GRACE_NOT_OVER';

/** changed is false when a request was harmless but had nothing to do. */
export type ActionResult = { ok: true; changed: boolean } | { ok: false; code: RuleErrorCode };

export function findPlayer(match: Match, playerId: string): MatchPlayer {
  const player = match.players.find((candidate) => candidate.playerId === playerId);
  if (!player) throw new Error(`Player ${playerId} is not in this match.`);
  return player;
}

/** True when the players build in two teams. In a Mega draft that is 2 against 2. */
export const isTeamMatch = ({ players }: Match): boolean => players.some(({ team }) => team !== null);

/** With open cards: the Ids of those nobody has taken yet, in the order they're shown. */
export function freeCards({ openCards, selections }: Match): string[] {
  const taken = new Set(selections.map(({ character }) => character.characterId));
  return openCards.filter((id) => !taken.has(id));
}

/**
 * The players who build one character together: everyone in this player's team, or in a
 * mode without teams only the player. Each pick keeps who placed it.
 */
export function buildOf(match: Match, playerId: string): string[] {
  const { team } = findPlayer(match, playerId);
  if (team === null) return [playerId];
  return match.players.filter((player) => player.team === team).map((player) => player.playerId);
}

/** The picks in this player's build, whoever in it placed them. */
export function picksOf(match: Match, playerId: string): Selection[] {
  const builders = buildOf(match, playerId);
  return match.selections.filter((selection) => builders.includes(selection.playerId));
}

/** The attributes still free in a player's build, in the configured order. */
export function unfilledAttributes(match: Match, playerId: string): Attribute[] {
  const filled = new Set(picksOf(match, playerId).map(({ attributeKey }) => attributeKey));
  return match.attributes.filter(({ key }) => !filled.has(key));
}

/** True when the player's build, or their team's, has every attribute. */
export const hasFullProfile = (match: Match, playerId: string) => unfilledAttributes(match, playerId).length === 0;

/** Throws on a missing rating. Counting it as 0 would quietly give wrong scores. */
export function ratingOf(character: DraftCharacter, attributeKey: string): number {
  const rating = character.ratings[attributeKey];
  if (rating === undefined) throw new Error(`${character.slug} has no rating for ${attributeKey}.`);
  return rating;
}
