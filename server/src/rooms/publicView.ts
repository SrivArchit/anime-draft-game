// Builds room_state, the only view of a room that players get.
//
// Copy every field by name. Spreading a player, character, selection or
// attribute would also copy its token hash, ratings or weight.

import type { RoomSettings, RoomState } from '@anime-draft/shared';
import { timing, type Attribute } from '../config/game.ts';
import { unfilledAttributes, type Match, type MatchPlayer, type ModeKey, type Turn } from '../domain/match.ts';
import { modeOf, rematchModes } from '../domain/modes/index.ts';
import { countVotes, type Vote } from '../domain/vote.ts';
import type { Rematch, Room } from './room.ts';

export function buildRoomState(room: Room, lobbyAttributes: Attribute[], now: number): RoomState {
  const { match, settings, rematch, vote } = room;
  // Until the vote is over, nobody gets a score, a rank, the winner or a best or weakest pick.
  const isVoting = vote !== null && vote.endedAt === null;
  return {
    version: room.version,
    roomCode: room.roomCode,
    status: isVoting ? 'voting' : (match?.status ?? 'lobby'),
    matchNumber: room.matchNumber,
    hostId: room.hostId,
    settings: copySettings(settings),
    // A match keeps the attributes it started with.
    attributes: (match?.attributes ?? lobbyAttributes).map(({ key, name, description }) => ({ key, name, description })),
    players: room.players.map(({ playerId, username, graceEndsAt, team, wantsToSwitch }, seat) => ({
      playerId,
      username,
      seat,
      ...statusOf(match?.players[seat] ?? lobbyStatus(graceEndsAt), now),
      team,
      wantsToSwitch,
    })),
    turn: match?.turn ? viewTurn(match, match.turn, now) : null,
    selections: (match?.selections ?? []).map(({ turnId, playerId, attributeKey, character, source }) => ({
      turnId,
      playerId,
      attributeKey,
      character: {
        characterId: character.characterId,
        name: character.name,
        title: character.title,
        anime: character.anime,
        imageUrl: character.imageUrl,
      },
      source,
    })),
    results: match?.results && !isVoting ? viewResults(match.results) : null,
    rematch: rematch && viewRematch(rematch, settings.mode),
    vote: match && vote ? viewVote(vote, match, now) : null,
  };
}

/**
 * The next match: who is ready, its settings, the modes the host can choose, and in a Team
 * duel its teams. played is the mode of the match whose results are shown.
 */
function viewRematch({ readyIds, settings, lineup }: Rematch, played: ModeKey): RoomState['rematch'] {
  const hasTeams = modeOf(settings.mode).hasTeams;
  return {
    readyIds: [...readyIds],
    settings: copySettings(settings),
    modes: rematchModes(settings.mode, played, lineup.length),
    // Inside each team, the player earlier in the list goes first.
    teams: hasTeams ? lineup.flatMap(({ playerId, team, wantsToSwitch }) => (team === null ? [] : [{ playerId, team, wantsToSwitch }])) : null,
  };
}

/** While it is open: who has voted, never for whom. Once it is over: how many votes each player got. */
function viewVote(vote: Vote, match: Match, now: number): RoomState['vote'] {
  if (vote.endedAt === null) {
    return { isOpen: true, remainingMs: Math.max(0, vote.endsAt - now), votedIds: vote.ballots.map(({ voterId }) => voterId) };
  }
  const { counts, verdict } = countVotes(vote, match);
  return { isOpen: false, counts: counts.map(({ playerId, votes }) => ({ playerId, votes })), verdict };
}

const copySettings = ({ mode, maxPlayers, turnSeconds, animeCategories }: RoomSettings): RoomSettings => ({
  mode,
  maxPlayers,
  turnSeconds,
  animeCategories: [...animeCategories],
});

type PlayerStatus = Pick<RoomState['players'][number], 'status' | 'connection' | 'graceRemainingMs'>;

type StatusSource = Pick<MatchPlayer, 'status' | 'connection' | 'graceEndsAt'>;

/** A lobby has no match players yet. */
const lobbyStatus = (graceEndsAt: number | null): StatusSource => ({
  status: 'active',
  connection: graceEndsAt === null ? 'connected' : 'reconnecting',
  graceEndsAt,
});

function statusOf({ status, connection, graceEndsAt }: StatusSource, now: number): PlayerStatus {
  return { status, connection, graceRemainingMs: graceEndsAt === null ? null : Math.max(0, graceEndsAt - now) };
}

function viewTurn(match: Match, turn: Turn, now: number): RoomState['turn'] {
  const { turnId, playerId, character, deadlineAt, pausedRemainingMs, suggestion } = turn;
  const timeLeft = deadlineAt === null ? (pausedRemainingMs ?? 0) : deadlineAt - now;
  return {
    turnId,
    playerId,
    character: {
      characterId: character.slug,
      name: character.name,
      title: character.title,
      anime: character.anime,
      imageUrl: character.imageUrl,
    },
    availableAttributes: unfilledAttributes(match, playerId).map(({ key }) => key),
    remainingMs: Math.max(0, timeLeft - timing.turnBufferMs), // players never see the buffer
    paused: deadlineAt === null,
    suggesterIds: modeOf(match.mode).suggestersOf(match, playerId),
    suggestion: suggestion && { playerId: suggestion.playerId, attributeKey: suggestion.attributeKey },
  };
}

const viewResults = ({ endReason, winnerIds, ranking, teams }: NonNullable<Match['results']>): RoomState['results'] => ({
  endReason,
  winnerIds: [...winnerIds],
  ranking: ranking.map(({ playerId, rank, score, bestAttribute, weakestAttribute }) => ({
    playerId,
    rank,
    score,
    bestAttribute,
    weakestAttribute,
  })),
  teams:
    teams?.map(({ team, playerIds, rank, score, bestAttribute, weakestAttribute }) => ({
      team,
      playerIds: [...playerIds],
      rank,
      score,
      bestAttribute,
      weakestAttribute,
    })) ?? null,
});
