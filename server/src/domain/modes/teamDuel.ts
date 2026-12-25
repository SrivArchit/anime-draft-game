// Team duel: 2 against 2. Each team builds one character, and its players take turns.
// The order is Team 1's first player, Team 2's first, Team 1's second, Team 2's second,
// then round again. A team's first player is the one in the lower seat. A pick goes into
// any free attribute of the team's build. The rules it shares with a Mega draft of
// 2 against 2 are in sides.ts. test/rooms/teamDuelBaseline.test.ts checks that they stay
// exactly the same.

import { lobbyOptions } from '../../config/game.ts';
import type { MatchPlayer, Team } from '../match.ts';
import { checkTeams, firstTeamWithRoom, interleave, rankSides, sidesEnd, sidesTakeTurns, teammatesOf } from './sides.ts';
import type { Mode } from './types.ts';

const seats = 4;

/** The players of one team in seat order. */
const inTeam = (players: MatchPlayer[], team: Team) => players.filter((player) => player.team === team);

export const teamDuel: Mode = {
  key: 'team-duel',
  name: 'Team duel',
  description: '2 against 2. Each team builds one character, and teammates take turns.',
  seats: [seats],
  fillsEverySeat: true,
  players: { min: seats, max: seats },
  minPool: lobbyOptions.minPoolSize,
  turnSeconds: null,
  hasTeams: () => true,
  cards: { from: 'deck' },
  hasVote: false, // the results come straight after the last pick
  teamForNewcomer: firstTeamWithRoom,
  checkStart: checkTeams,
  // Team 1 starts. The players come in seat order, so inside each team the lower seat goes first.
  orderOfPlay: (players) => interleave(inTeam(players, 1), inTeam(players, 2)),
  nextPlayer: sidesTakeTurns,
  suggestersOf: teammatesOf,
  // When time runs out, the teammate's suggestion. Without one, a random free attribute of the team's build.
  autoPick: (match, unfilled, randomInt) =>
    unfilled.find(({ key }) => key === match.turn?.suggestion?.attributeKey) ?? unfilled[randomInt(unfilled.length)],
  autoCard: () => undefined, // the cards are dealt
  findEndReason: sidesEnd,
  buildResults: rankSides,
  fitsRematch: (here) => here === seats,
};
