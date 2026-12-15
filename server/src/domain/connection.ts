// What happens to a match when a player drops, returns, runs out of time or leaves.
//
// The caller must first check that a closed socket was still the player's
// current one. These rules know nothing about sockets.

import { timing } from '../config/game.ts';
import {
  findPlayer,
  hasFullProfile,
  type ActionResult,
  type Match,
  type MatchPlayer,
  type RandomInt,
} from './match.ts';
import { finishIfOver } from './results.ts';
import { endTurn, pauseTurn, resumeTurn } from './turns.ts';

const changed: ActionResult = { ok: true, changed: true };
const unchanged: ActionResult = { ok: true, changed: false };

/** A player's connection was lost. They get 10 seconds to return if they still have turns to play. */
export function disconnectPlayer(match: Match, playerId: string, now: number): ActionResult {
  const player = findPlayer(match, playerId);
  if (player.connection !== 'connected') return unchanged;

  if (!hasTurnsLeft(match, player)) {
    player.connection = 'offline';
    return changed;
  }

  player.connection = 'reconnecting';
  player.graceEndsAt = now + timing.graceMs;
  if (match.turn?.playerId === playerId) pauseTurn(match.turn, now);
  return changed;
}

/** A player came back. Forfeited players stay out of this match. */
export function reconnectPlayer(match: Match, playerId: string, now: number): ActionResult {
  const player = findPlayer(match, playerId);
  if (player.status === 'forfeited') return { ok: false, code: 'FORFEITED' };
  if (player.connection === 'connected') return unchanged;

  player.connection = 'connected';
  player.graceEndsAt = null;
  if (match.status !== 'in_progress') return changed;

  // Everyone else may have forfeited while this player was away.
  if (finishIfOver(match)) return changed;
  if (match.turn?.playerId === playerId) resumeTurn(match.turn, now);
  return changed;
}

/**
 * The server restarted, so nobody is connected. Everyone with attributes left to
 * fill has 60 seconds to return. The turn waits, then starts again with full time.
 */
export function resumeAfterRestart(match: Match, now: number): ActionResult {
  for (const player of match.players) {
    const isPlaying = hasTurnsLeft(match, player);
    player.connection = isPlaying ? 'reconnecting' : 'offline';
    player.graceEndsAt = isPlaying ? now + timing.restartGraceMs : null;
  }
  if (match.turn) {
    match.turn.deadlineAt = null;
    match.turn.pausedRemainingMs = match.turnMs;
    match.turn.pauseUsed = true;
  }
  return changed;
}

/** The 10 seconds ran out. Safe to call late, or for a player who has already returned. */
export function expireGrace(match: Match, playerId: string, now: number, randomInt: RandomInt): ActionResult {
  const player = findPlayer(match, playerId);
  if (player.graceEndsAt === null) return unchanged;
  if (now < player.graceEndsAt) return { ok: false, code: 'GRACE_NOT_OVER' };

  forfeit(match, player, now, randomInt);
  return changed;
}

/** A player clicked Leave. They forfeit at once, unless their profile is already full. */
export function leaveMatch(match: Match, playerId: string, now: number, randomInt: RandomInt): ActionResult {
  const player = findPlayer(match, playerId);
  if (hasTurnsLeft(match, player)) {
    forfeit(match, player, now, randomInt);
    return changed;
  }

  if (player.connection === 'offline') return unchanged;
  player.connection = 'offline';
  return changed;
}

const hasTurnsLeft = (match: Match, player: MatchPlayer) =>
  match.status === 'in_progress' && player.status === 'active' && !hasFullProfile(match, player.playerId);

function forfeit(match: Match, player: MatchPlayer, now: number, randomInt: RandomInt): void {
  player.status = 'forfeited';
  player.connection = 'offline';
  player.graceEndsAt = null;
  player.forfeitedAt = now;

  // On their own turn, the turn ends with no pick. Otherwise the current turn carries on.
  if (match.turn?.playerId === player.playerId) endTurn(match, match.turn, now, randomInt);
  else finishIfOver(match);
}
