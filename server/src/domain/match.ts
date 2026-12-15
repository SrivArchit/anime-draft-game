// The shape of a live match, and small helpers the other rule files share.
//
// A match holds private ratings, weights and pool totals. Never send one to a
// client: build the public view by copying named fields.

import type { Attribute } from '../config/game.ts';

/** Returns a random whole number from 0 up to, but not including, max. */
export type RandomInt = (max: number) => number;

/** The parts of a catalogue character that the rules need. */
export type DraftCharacter = {
  slug: string;
  name: string;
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
};

export type Turn = {
  turnId: number;
  playerId: string;
  character: DraftCharacter;
  /** When the turn times out. Null while it is paused. */
  deadlineAt: number | null;
  /** The time left on a paused turn. Null while it is running. */
  pausedRemainingMs: number | null;
  pauseUsed: boolean;
};

export type Selection = {
  turnId: number;
  playerId: string;
  attributeKey: string;
  character: { characterId: string; name: string; anime: string; imageUrl: string };
  source: 'manual' | 'auto';
  rating: number; // PRIVATE, copied at pick time
  ratingVersion: number; // PRIVATE
  pickedAt: number;
};

export type EndReason = 'completed' | 'walkover' | 'abandoned';

export type RankingEntry = {
  playerId: string;
  /** Null for forfeited players. */
  rank: number | null;
  /** Null for forfeited players and for a walkover, as are the two attributes. */
  score: number | null;
  bestAttribute: string | null;
  weakestAttribute: string | null;
};

export type MatchResults = {
  endReason: EndReason;
  /** Two or more IDs mean a draw. */
  winnerIds: string[];
  ranking: RankingEntry[];
};

export type Match = {
  status: 'in_progress' | 'finished' | 'abandoned';
  turnMs: number;
  attributes: Attribute[]; // weights are PRIVATE
  pool: DraftCharacter[]; // ratings are PRIVATE
  poolTotals: Record<string, number>; // PRIVATE, each attribute's ratings added up
  poolSize: number; // PRIVATE
  /** In seat order. */
  players: MatchPlayer[];
  /** Null once the match is over. */
  turn: Turn | null;
  selections: Selection[];
  /** Null until the match is over. */
  results: MatchResults | null;
};

export type RuleErrorCode =
  | 'GAME_NOT_ACTIVE'
  | 'TURN_ENDED'
  | 'NOT_YOUR_TURN'
  | 'UNKNOWN_ATTRIBUTE'
  | 'ATTRIBUTE_FILLED'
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

export const picksOf = (match: Match, playerId: string) =>
  match.selections.filter((selection) => selection.playerId === playerId);

/** The attributes a player has not filled yet, in the configured order. */
export function unfilledAttributes(match: Match, playerId: string): Attribute[] {
  const filled = new Set(picksOf(match, playerId).map(({ attributeKey }) => attributeKey));
  return match.attributes.filter(({ key }) => !filled.has(key));
}

export const hasFullProfile = (match: Match, playerId: string) => unfilledAttributes(match, playerId).length === 0;

/** Throws on a missing rating. Counting it as 0 would quietly give wrong scores. */
export function ratingOf(character: DraftCharacter, attributeKey: string): number {
  const rating = character.ratings[attributeKey];
  if (rating === undefined) throw new Error(`${character.slug} has no rating for ${attributeKey}.`);
  return rating;
}
