// Normal: 2 to 4 players, and each builds their own character. These are the rules the
// game had before there were modes. test/rooms/normalBaseline.test.ts checks that they
// stay exactly the same.

import { lobbyOptions } from '../../config/game.ts';
import { hasFullProfile, type EndReason, type Match, type MatchPlayer, type MatchResults } from '../match.ts';
import { clashRoundsOf, rankByScore, unscoredEntry } from '../scoring.ts';
import type { Mode } from './types.ts';

export const normal: Mode = {
  key: 'normal',
  name: 'Normal',
  description: '2 to 4 players. Each builds their own character.',
  seats: lobbyOptions.maxPlayers,
  fillsEverySeat: false,
  players: { min: 2, max: 4 },
  minPool: lobbyOptions.minPoolSize,
  turnSeconds: null,
  hasTeams: () => false,
  cards: { from: 'deck' },
  hasVote: true,
  teamForNewcomer: () => null,
  // Someone who is reconnecting plays too, with a fresh 10 seconds to return.
  checkStart: (starters) => (starters.filter(({ isConnected }) => isConnected).length >= 2 ? null : 'NOT_ENOUGH_PLAYERS'),
  // Seat 0 goes first, then round the table.
  orderOfPlay: (players) => players.map(({ playerId }) => playerId),
  nextPlayer,
  suggestersOf: () => [],
  autoPick: (_match, unfilled, randomInt) => unfilled[randomInt(unfilled.length)],
  autoCard: () => undefined, // the cards are dealt
  findEndReason,
  buildResults,
  fitsRematch: () => true,
};

/** The next seat that is still playing and has something to fill, going round the table. */
function nextPlayer(match: Match, afterSeat: number | null): MatchPlayer {
  const waiting = match.players.filter(({ playerId, status }) => status === 'active' && !hasFullProfile(match, playerId));
  const next = waiting.find(({ seat }) => afterSeat !== null && seat > afterSeat) ?? waiting[0];
  if (!next) throw new Error('Nobody is left to take a turn.');
  return next;
}

function findEndReason(match: Match): EndReason | null {
  const left = match.players.filter(({ status }) => status === 'active');
  const [first] = left;
  if (!first) return 'abandoned';

  // A lone player who is reconnecting must return before they can win.
  // A lone player who is offline has a full profile, so they win at once.
  if (left.length === 1) return first.connection === 'reconnecting' ? null : 'walkover';

  return left.every(({ playerId }) => hasFullProfile(match, playerId)) ? 'completed' : null;
}

function buildResults(match: Match, endReason: EndReason): MatchResults {
  const left = match.players.filter(({ status }) => status === 'active');
  const forfeited = match.players.filter(({ status }) => status === 'forfeited');

  // A Clash only after a match played to the end.
  const rounds = endReason === 'completed' ? clashRoundsOf(match) : null;
  const ranked =
    endReason === 'completed' ? rankByScore(match, left, rounds) : left.map(({ playerId }) => unscoredEntry(playerId, 1));

  return {
    endReason,
    winnerIds: ranked.filter(({ rank }) => rank === 1).map(({ playerId }) => playerId),
    ranking: [...ranked, ...forfeited.map(({ playerId }) => unscoredEntry(playerId, null))],
    teams: null,
    rounds,
    luckOrSkill: null, // the room service adds it, see luckOrSkill.ts
  };
}
