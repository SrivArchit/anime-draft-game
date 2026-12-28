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
import { dropFromRound, replaceInRound, restartStep, returnToRound } from './bidWar.ts';
import { modeOf } from './modes/index.ts';
import { finishIfOver } from './results.ts';
import { endTurn, pauseTurn, resumeTurn } from './turns.ts';

const changed: ActionResult = { ok: true, changed: true };
const unchanged: ActionResult = { ok: true, changed: false };

/**
 * A player's connection was lost. They get 10 seconds to return if they still have turns
 * to play. After the match, the results page holds their place for a rematch for 2 minutes.
 */
export function disconnectPlayer(match: Match, playerId: string, now: number): ActionResult {
  const player = findPlayer(match, playerId);
  if (player.connection !== 'connected') return unchanged;

  if (isOnResults(match, player)) {
    player.connection = 'reconnecting';
    player.graceEndsAt = now + timing.resultsSeatMs;
    return changed;
  }

  if (!hasTurnsLeft(match, player)) {
    player.connection = 'offline';
    return changed;
  }

  player.connection = 'reconnecting';
  player.graceEndsAt = now + timing.graceMs;
  if (match.turn?.playerId === playerId) pauseTurn(match.turn, now);
  dropFromRound(match, playerId, now);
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
  returnToRound(match, playerId, now);
  return changed;
}

/**
 * The server restarted, so nobody is connected. Everyone with attributes left to
 * fill has 60 seconds to return. The turn waits, then starts again with full time.
 * A look at the open cards starts again with its full time too.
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
  restartStep(match, now);
  const { cards } = modeOf(match.mode);
  if (cards.from === 'open' && match.lookEndsAt !== null) match.lookEndsAt = now + cards.lookSeconds * 1_000;
  return changed;
}

/**
 * The 10 seconds ran out, so the player forfeits. After the match, their 2 minutes ran out:
 * they keep their results but lose their place for a rematch. Safe to call late, or for a
 * player who has already returned.
 */
export function expireGrace(match: Match, playerId: string, now: number, randomInt: RandomInt): ActionResult {
  const player = findPlayer(match, playerId);
  if (player.graceEndsAt === null) return unchanged;
  if (now < player.graceEndsAt) return { ok: false, code: 'GRACE_NOT_OVER' };

  if (match.status !== 'in_progress') goOffline(player);
  else forfeit(match, player, now, randomInt);
  return changed;
}

/** The server restarted while the results were shown. Everyone in the ranking gets 2 minutes to return. */
export function holdResultsAfterRestart(match: Match, now: number): ActionResult {
  for (const player of match.players) {
    if (player.status !== 'active') continue;
    player.connection = 'reconnecting';
    player.graceEndsAt = now + timing.resultsSeatMs;
  }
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
  goOffline(player);
  return changed;
}

const hasTurnsLeft = (match: Match, player: MatchPlayer) =>
  match.status === 'in_progress' && player.status === 'active' && !hasFullProfile(match, player.playerId);

/** Forfeited players are out, so only the others can wait for a rematch. */
const isOnResults = (match: Match, player: MatchPlayer) => match.status === 'finished' && player.status === 'active';

function goOffline(player: MatchPlayer): void {
  player.connection = 'offline';
  player.graceEndsAt = null;
}

function forfeit(match: Match, player: MatchPlayer, now: number, randomInt: RandomInt): void {
  player.status = 'forfeited';
  player.connection = 'offline';
  player.graceEndsAt = null;
  player.forfeitedAt = now;

  // The suggestion of someone who left goes with them. A Bid war does the same in replaceInRound.
  const { turn } = match;
  if (turn?.suggestion?.playerId === player.playerId) turn.suggestion = null;
  if (turn?.suggestedCard?.playerId === player.playerId) turn.suggestedCard = null;

  // On their own turn, the turn ends with no pick. Otherwise the current turn carries on.
  if (match.turn?.playerId === player.playerId) endTurn(match, match.turn, now, randomInt);
  // In a Bid war, a teammate takes over the round.
  else if (!finishIfOver(match)) replaceInRound(match, player.playerId, now);
}
