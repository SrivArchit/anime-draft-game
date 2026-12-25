// Mega draft: 30 cards lie open, and two sides choose from them until each build is full.
// 1 against 1, or 2 against 2. A random side starts, and in 2 against 2 a random teammate
// goes first in each team. Then the sides take turns, and teammates take turns. A chosen
// card goes straight into a free attribute. The score decides, with no vote.
//
// 1 against 1 has no teams: each player builds their own character, so it ends and ranks
// as a Normal match of two players does. 2 against 2 plays by the team rules in sides.ts.

import { shuffle } from '../deck.ts';
import { findPlayer, freeCards, hasFullProfile, isTeamMatch, type Match, type MatchPlayer, type RandomInt, type Team } from '../match.ts';
import { normal } from './normal.ts';
import { checkTeams, firstTeamWithRoom, interleave, rankSides, sidesEnd, sidesTakeTurns, teammatesOf } from './sides.ts';
import type { Mode } from './types.ts';

/** How many cards lie open. A match needs at least this many characters in its anime. */
const cardCount = 30;

export const megaDraft: Mode = {
  key: 'mega-draft',
  name: 'Mega draft',
  description: '30 cards lie open. 1 against 1 or 2 against 2.',
  seats: [2, 4], // never 3
  fillsEverySeat: true,
  players: { min: 2, max: 4 },
  minPool: cardCount,
  turnSeconds: 20, // choosing from 30 cards takes longer than taking the one dealt
  hasTeams: (seats) => seats === 4,
  cards: { from: 'open', count: cardCount, lookSeconds: 15 },
  hasVote: false, // the results come straight after the last pick
  teamForNewcomer: (current, teamSize) => (teamSize === 0 ? null : firstTeamWithRoom(current, teamSize)),
  // Every seat filled by a connected player, and as 2 against 2 two on each team.
  checkStart: (starters, seats) => {
    if (seats === 4) return checkTeams(starters, seats);
    const isFull = seats === 2 && starters.length === 2 && starters.every(({ isConnected }) => isConnected);
    return isFull ? null : 'NOT_ENOUGH_PLAYERS';
  },
  orderOfPlay,
  nextPlayer: (match, afterSeat) => {
    if (isTeamMatch(match)) return sidesTakeTurns(match);
    // 1 against 1: the player chosen to start, and then the two take turns.
    return afterSeat === null ? firstInOrder(match) : normal.nextPlayer(match, afterSeat);
  },
  suggestersOf: teammatesOf,
  // When time runs out: a random free attribute, for the card below.
  autoPick: (_match, unfilled, randomInt) => unfilled[randomInt(unfilled.length)],
  // The teammate's suggested card, or a random one of those still open.
  autoCard: (match, randomInt) => {
    const free = freeCards(match);
    const suggested = match.turn?.suggestedCard?.characterId;
    return free.find((id) => id === suggested) ?? free[randomInt(free.length)];
  },
  findEndReason: (match) => (isTeamMatch(match) ? sidesEnd(match) : normal.findEndReason(match)),
  buildResults: (match, endReason) => (isTeamMatch(match) ? rankSides(match, endReason) : normal.buildResults(match, endReason)),
  // As 1 against 1 with 2 players here, or 2 against 2 with 4.
  fitsRematch: (here) => here === 2 || here === 4,
};

/**
 * Completely random: a random side starts, and inside each team a random player goes first.
 * After that the sides take turns, and so do teammates.
 */
function orderOfPlay(players: MatchPlayer[], randomInt: RandomInt): string[] {
  const ids = (list: MatchPlayer[]) => list.map(({ playerId }) => playerId);
  if (!players.some(({ team }) => team !== null)) return ids(shuffle(players, randomInt));
  const first: Team = randomInt(2) === 0 ? 1 : 2;
  const inRandomOrder = (team: Team) => shuffle(players.filter((player) => player.team === team), randomInt);
  return interleave(inRandomOrder(first), inRandomOrder(first === 1 ? 2 : 1));
}

/** The first player in the order of play who can still take a turn. */
function firstInOrder(match: Match): MatchPlayer {
  const next = match.order
    .map((playerId) => findPlayer(match, playerId))
    .find(({ playerId, status }) => status === 'active' && !hasFullProfile(match, playerId));
  if (!next) throw new Error('Nobody is left to take a turn.');
  return next;
}
