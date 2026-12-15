// Every change to a room goes through here, whether it starts from a click, a
// timer or a lost connection.
//
// No function here may contain an await. Each request then finishes before the
// next one starts, so two players can never take the same seat or start twice.

import {
  usernameKey,
  type CreateRoom,
  type ErrorCode,
  type JoinRoom,
  type RoomNotice,
  type SelectAttribute,
  type Session,
  type UpdateLobbySettings,
} from '@anime-draft/shared';
import { lobbyDefaults, lobbyOptions, roomTimes, type Attribute } from '../config/game.ts';
import { leaveMatch } from '../domain/connection.ts';
import { findPlayer, type RandomInt, type RuleErrorCode } from '../domain/match.ts';
import { completeTurn, startMatch } from '../domain/turns.ts';
import type { CharacterCatalogue } from '../persistence/characterCatalogue.ts';
import { hashToken, makePlayerId, makeRoomCode, makeToken } from './identity.ts';
import type { Room, RoomPlayer } from './room.ts';

/** How the service tells the outside world what happened. It knows nothing about sockets. */
export type RoomEvents = {
  roomChanged: (room: Room) => void;
  notice: (room: Room, notice: RoomNotice) => void;
  roomClosed: (room: Room) => void;
};

export type RoomServiceOptions = {
  catalogue: CharacterCatalogue;
  attributes: Attribute[];
  now: () => number;
  randomInt: RandomInt;
  events: RoomEvents;
};

/** Says which player is asking. The caller must already have proved it. */
export type Member = { roomCode: string; playerId: string };

type Failure = { ok: false; code: ErrorCode };
export type EnterResult = { ok: true; session: Session; room: Room } | Failure;
export type RoomResult = { ok: true } | Failure;

export type RoomService = ReturnType<typeof createRoomService>;

const done: RoomResult = { ok: true };
const refuse = (code: ErrorCode): Failure => ({ ok: false, code });

export function createRoomService({ catalogue, attributes, now, randomInt, events }: RoomServiceOptions) {
  const rooms = new Map<string, Room>();

  // --- Requests from players --------------------------------------------------

  function createRoom({ username }: CreateRoom): EnterResult {
    let roomCode = makeRoomCode(randomInt);
    while (rooms.has(roomCode)) roomCode = makeRoomCode(randomInt);

    const { player, token } = makePlayer(username);
    const room: Room = {
      roomCode,
      version: 1,
      hostId: player.playerId,
      settings: { ...lobbyDefaults, animeCategories: catalogue.categories.map(({ key }) => key) },
      players: [player],
      match: null,
      lobbyActiveAt: now(),
      matchEndedAt: null,
    };
    rooms.set(roomCode, room);
    return { ok: true, session: { roomCode, playerId: player.playerId, token }, room };
  }

  function joinRoom({ roomCode, username }: JoinRoom): EnterResult {
    const room = rooms.get(roomCode);
    if (!room) return refuse('ROOM_NOT_FOUND');
    if (room.match) return refuse('GAME_ALREADY_STARTED');
    if (room.players.length >= room.settings.maxPlayers) return refuse('ROOM_FULL');

    const key = usernameKey(username);
    if (room.players.some((player) => usernameKey(player.username) === key)) return refuse('USERNAME_TAKEN');

    const { player, token } = makePlayer(username);
    room.players.push(player);
    room.lobbyActiveAt = now();
    announceChange(room);
    events.notice(room, { type: 'player_joined', playerId: player.playerId });
    return { ok: true, session: { roomCode, playerId: player.playerId, token }, room };
  }

  /** Changes every setting in the request, or none of them. */
  function updateSettings(member: Member, changes: UpdateLobbySettings): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    if (room.hostId !== member.playerId) return refuse('NOT_HOST');
    if (room.match) return refuse('GAME_ALREADY_STARTED');

    const { settings } = room;
    const maxPlayers = changes.maxPlayers ?? settings.maxPlayers;
    const turnSeconds = changes.turnSeconds ?? settings.turnSeconds;
    const chosen = new Set(changes.animeCategories ?? settings.animeCategories);
    const known = catalogue.categories.map(({ key }) => key);

    const seatsAreValid = lobbyOptions.maxPlayers.includes(maxPlayers) && maxPlayers >= room.players.length;
    const timerIsValid = lobbyOptions.turnSeconds.includes(turnSeconds);
    const categoriesAreValid = chosen.size > 0 && [...chosen].every((key) => known.includes(key));
    if (!seatsAreValid || !timerIsValid || !categoriesAreValid) return refuse('INVALID_SETTINGS');

    room.settings = { maxPlayers, turnSeconds, animeCategories: known.filter((key) => chosen.has(key)) };
    room.lobbyActiveAt = now();
    announceChange(room);
    return done;
  }

  function startGame(member: Member): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    if (room.hostId !== member.playerId) return refuse('NOT_HOST');
    if (room.match) return refuse('GAME_ALREADY_STARTED');
    if (room.players.length < 2) return refuse('NOT_ENOUGH_PLAYERS');

    const chosen = new Set(room.settings.animeCategories);
    const pool = catalogue.characters.filter(({ categoryKey }) => chosen.has(categoryKey));
    if (pool.length < lobbyOptions.minPoolSize) return refuse('POOL_TOO_SMALL');

    const players = room.players.map(({ playerId }, seat) => ({ playerId, seat }));
    const { turnSeconds } = room.settings;
    room.match = startMatch({ players, attributes, pool, turnSeconds }, now(), randomInt);
    announceChange(room);
    return done;
  }

  function selectAttribute(member: Member, { turnId, attributeKey }: SelectAttribute): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    if (!room.match) return refuse('GAME_NOT_ACTIVE');

    const request = { source: 'manual', turnId, playerId: member.playerId, attributeKey } as const;
    const result = completeTurn(room.match, request, now(), randomInt);
    if (!result.ok) return refuse(toPublicCode(result.code));
    if (result.changed) {
      recordMatchEnd(room);
      announceChange(room);
    }
    return done;
  }

  function leaveRoom(member: Member): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');

    const { playerId } = member;
    let hasForfeited = false;
    if (room.match) {
      const result = leaveMatch(room.match, playerId, now(), randomInt);
      if (result.ok && !result.changed) return done; // they had already left
      hasForfeited = findPlayer(room.match, playerId).status === 'forfeited';
      recordMatchEnd(room);
    } else {
      // Removing a player from the list moves everyone behind them up one seat.
      room.players = room.players.filter((player) => player.playerId !== playerId);
      room.lobbyActiveAt = now();
      if (room.players.length === 0) {
        closeRoom(room);
        return done;
      }
    }

    // Sent before the change, because room_state may no longer hold this player's name.
    events.notice(room, { type: hasForfeited ? 'player_forfeited' : 'player_left', playerId });
    const hostChanged = room.hostId === playerId && moveHost(room);
    announceChange(room);
    if (hostChanged) events.notice(room, { type: 'host_changed', playerId: room.hostId });
    return done;
  }

  // --- Closing ----------------------------------------------------------------

  /** Closes lobbies nobody uses and matches that ended a while ago. Called once a minute. */
  function closeExpiredRooms(): void {
    const time = now();
    for (const room of [...rooms.values()]) {
      const isIdleLobby = !room.match && time - room.lobbyActiveAt >= roomTimes.idleLobbyMs;
      const isOldMatch = room.matchEndedAt !== null && time - room.matchEndedAt >= roomTimes.endedMatchMs;
      if (!isIdleLobby && !isOldMatch) continue;

      try {
        closeRoom(room);
      } catch (error) {
        console.error('A room was closed, but telling its players failed.', error);
      }
    }
  }

  function closeRoom(room: Room): void {
    rooms.delete(room.roomCode);
    events.roomClosed(room);
  }

  // --- Helpers ----------------------------------------------------------------

  function makePlayer(username: string): { player: RoomPlayer; token: string } {
    const token = makeToken();
    return { player: { playerId: makePlayerId(), username, tokenHash: hashToken(token) }, token };
  }

  function findRoomOf({ roomCode, playerId }: Member): Room | undefined {
    const room = rooms.get(roomCode);
    return room?.players.some((player) => player.playerId === playerId) ? room : undefined;
  }

  function announceChange(room: Room): void {
    room.version += 1;
    events.roomChanged(room);
  }

  function recordMatchEnd(room: Room): void {
    if (room.match && room.match.status !== 'in_progress') room.matchEndedAt ??= now();
  }

  /** Gives the host role to the lowest seat that is still here. Returns false if nobody is. */
  function moveHost(room: Room): boolean {
    const { match } = room;
    const next = room.players.find(({ playerId }) => {
      if (!match) return true;
      const player = findPlayer(match, playerId);
      return player.status === 'active' && player.connection === 'connected';
    });
    if (!next) return false;
    room.hostId = next.playerId;
    return true;
  }

  return {
    createRoom,
    joinRoom,
    updateSettings,
    startGame,
    selectAttribute,
    leaveRoom,
    closeExpiredRooms,
    findRoom: (roomCode: string): Room | undefined => rooms.get(roomCode),
  };
}

/** A click can never cause the other codes, so seeing one here is a bug in the server. */
function toPublicCode(code: RuleErrorCode): ErrorCode {
  if (code === 'FORFEITED' || code === 'TURN_NOT_DUE' || code === 'GRACE_NOT_OVER') {
    throw new Error(`The internal code ${code} answered a player's pick.`);
  }
  return code;
}
