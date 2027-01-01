// Which sounds a room has earned. Only what room_state already shows: the page has no
// game rules, and these never decide anything.
//
// Every event has a key that stays the same when the same state comes again, after a
// reload or a reconnect too. A key that has played never plays again (see soundSettings.ts).
// A rematch starts its turns from 1 again, so the keys of a match have its number.

import type { RoomState } from '@anime-draft/shared';
import { buildersOf } from '../components/teams.ts';

export const effectNames = [
  'button',
  'player-join',
  'player-leave',
  'match-start',
  'card-reveal',
  'your-turn',
  'pick',
  'friend-pick',
  'timer-tick',
  'time-up',
  'win',
  'lose',
  'tie',
] as const;
export type SoundName = (typeof effectNames)[number];

export type SoundEvent = { key: string; sound: SoundName };

/** The last seconds of your own turn tick, once a second. */
export const tickFrom = 5;

/** Everything in this state that has a sound, in the order it happened. */
export function eventsIn(state: RoomState, myId: string): SoundEvent[] {
  const events: SoundEvent[] = [];
  const match = `match-${state.matchNumber}`;
  for (const { playerId, status } of state.players) {
    if (playerId === myId) continue;
    events.push({ key: `join:${playerId}`, sound: 'player-join' });
    if (status === 'forfeited') events.push({ key: `${match}:leave:${playerId}`, sound: 'player-leave' });
  }
  if (state.status !== 'lobby') events.push({ key: `${match}:start`, sound: 'match-start' });
  // A Mega draft lays out all its cards at once, so they make the sound once, and its turns none.
  if (state.openCards && state.status !== 'lobby') events.push({ key: `${match}:cards`, sound: 'card-reveal' });
  const mySide = mySideOf(state, myId);
  for (const { turnId, playerId, source } of state.selections) {
    // In a Bid war both sides place at the same moment, so you hear only your own side's card.
    if (state.settings.mode === 'bid-war' && !buildersOf(state, myId).includes(playerId)) continue;
    const sound = playerId !== myId ? 'friend-pick' : source === 'auto' ? 'time-up' : 'pick';
    events.push({ key: `${match}:pick:${turnId}`, sound });
  }
  // A friend's vote. Mine is a click, and changing a vote makes no new sound.
  for (const voterId of state.vote?.isOpen ? state.vote.votedIds : []) {
    if (voterId !== myId) events.push({ key: `${match}:vote:${voterId}`, sound: 'friend-pick' });
  }
  if (state.turn) {
    if (state.turn.character) events.push({ key: `${match}:card:${state.turn.turnId}`, sound: 'card-reveal' });
    if (state.turn.playerId === myId) events.push({ key: `${match}:your-turn:${state.turn.turnId}`, sound: 'your-turn' });
  }
  events.push(...roundEvents(state, myId, mySide));
  events.push(...clashEvents(state, myId));
  const ending = resultSound(state, myId);
  if (ending) events.push({ key: `${match}:result`, sound: ending });
  return events;
}

const mySideOf = ({ round }: RoomState, myId: string) => round?.sides.find(({ playerIds }) => playerIds.includes(myId));

/**
 * A Bid war's round. Its two cards come in with one sound, and so does the face-down one
 * when it turns over. "Your turn" when you bid, and when you pick first. When the other
 * side picks first, you hear someone else's pick.
 */
function roundEvents({ round, matchNumber }: RoomState, myId: string, mySide: ReturnType<typeof mySideOf>): SoundEvent[] {
  if (!round) return [];
  const key = `match-${matchNumber}:round-${round.number}`;
  const events: SoundEvent[] = [{ key: `${key}:cards`, sound: 'card-reveal' }];
  const isMine = mySide?.playerId === myId && !mySide.isDone;
  if (round.step === 'bid' && isMine) events.push({ key: `${key}:bid`, sound: 'your-turn' });
  if (round.step === 'pick' && isMine) events.push({ key: `${key}:first`, sound: 'your-turn' });
  if (round.step === 'pick' && mySide && mySide.playerId !== round.firstId) events.push({ key: `${key}:first`, sound: 'friend-pick' });
  if (round.step === 'place') events.push({ key: `${key}:turned-over`, sound: 'card-reveal' });
  return events;
}

/**
 * The Clash's round on show. Each round's characters come in with a card's sound. Its point
 * is a pick: yours, or someone else's. A round nobody wins is silent, and a Neg diff adds
 * the sound of time running out. Only the round on show, so a missed one never plays late.
 */
function clashEvents({ clash, matchNumber }: RoomState, myId: string): SoundEvent[] {
  if (!clash) return [];
  const round = `match-${matchNumber}:clash:${clash.round}`;
  const events: SoundEvent[] = [{ key: `${round}:look`, sound: 'card-reveal' }];
  if (!clash.wonBy || clash.wonBy.length === 0) return events;
  events.push({ key: `${round}:point`, sound: clash.wonBy.includes(myId) ? 'pick' : 'friend-pick' });
  if (clash.label === 'neg') events.push({ key: `${round}:neg`, sound: 'time-up' });
  return events;
}

/**
 * In a lobby, someone who leaves is gone from the next state, so only the change shows it.
 * So is someone a rematch started without.
 */
export function leaversSince(previous: RoomState | null, next: RoomState, myId: string): SoundEvent[] {
  if (previous?.roomCode !== next.roomCode) return [];
  return previous.players
    .filter(({ playerId }) => playerId !== myId && !next.players.some((player) => player.playerId === playerId))
    .map(({ playerId }) => ({ key: `match-${previous.matchNumber}:leave:${playerId}`, sound: 'player-leave' }));
}

/**
 * Win, lose or tie, for the player looking. A match that everyone left has none. In a
 * Team duel, teammates win together, so a tie is two winning teams.
 */
export function resultSound(state: RoomState, myId: string): 'win' | 'lose' | 'tie' | null {
  const { results } = state;
  if (!results || results.endReason === 'abandoned') return null;
  if (!results.winnerIds.includes(myId)) return 'lose';
  const winners = results.teams ? results.teams.filter(({ rank }) => rank === 1).length : results.winnerIds.length;
  return winners > 1 ? 'tie' : 'win';
}

/** A tick for each of the last seconds of your own running turn. */
export function tickEvent(state: RoomState | null, myId: string, seconds: number, isConnected: boolean): SoundEvent | null {
  if (!state || !isConnected || seconds < 1 || seconds > tickFrom) return null;
  const { turn, round } = state;
  // A step of a Bid war ticks for a player who still has to choose.
  const mySide = mySideOf(state, myId);
  if (round && !round.paused && mySide?.playerId === myId && !mySide.isDone) {
    return { key: `match-${state.matchNumber}:tick:step-${round.stepId}:${seconds}`, sound: 'timer-tick' };
  }
  if (!turn || turn.playerId !== myId || turn.paused) return null;
  return { key: `match-${state.matchNumber}:tick:${turn.turnId}:${seconds}`, sound: 'timer-tick' };
}

/** How loud the theme is during a match. */
export const matchLevel = 0.28;

/** How loud the theme is on each page, before the player's own Music volume. The vote and the Clash are still part of the match. */
export function musicLevelFor(state: RoomState | null): number {
  return state?.status === 'in_progress' || state?.status === 'voting' || state?.status === 'clash' ? matchLevel : 0.4;
}
