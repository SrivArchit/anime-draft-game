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
import { lobbyDefaults, lobbyOptions, roomTimes, timing, type Attribute } from '../config/game.ts';
import { disconnectPlayer, expireGrace, leaveMatch, reconnectPlayer, resumeAfterRestart } from '../domain/connection.ts';
import { findPlayer, type ActionResult, type Match, type RandomInt, type RuleErrorCode } from '../domain/match.ts';
import { completeTurn, startMatch } from '../domain/turns.ts';
import type { CharacterCatalogue } from '../persistence/characterCatalogue.ts';
import { hashToken, makeGameId, makePlayerId, makeRoomCode, makeToken, tokenMatches } from './identity.ts';
import type { MatchSaver } from './matchSaver.ts';
import type { Room, RoomPlayer } from './room.ts';

/** How the service tells the outside world what happened. It knows nothing about sockets. */
export type RoomEvents = {
  roomChanged: (room: Room) => void;
  notice: (room: Room, notice: RoomNotice) => void;
  roomClosed: (room: Room) => void;
  /** Something threw. The service has already dealt with it, so this is only for the log. */
  failed: (action: string, error: unknown) => void;
};

/** Runs something later. Returns a function that cancels it. */
export type Schedule = (run: () => void, delayMs: number) => () => void;

export type RoomServiceOptions = {
  catalogue: CharacterCatalogue;
  attributes: Attribute[];
  now: () => number;
  schedule: Schedule;
  randomInt: RandomInt;
  saver: MatchSaver;
  events: RoomEvents;
};

/** Says which player is asking. The caller must already have proved it. */
export type Member = { roomCode: string; playerId: string };

type Failure = { ok: false; code: ErrorCode };
export type EnterResult = { ok: true; session: Session; room: Room } | Failure;
export type RoomResult = { ok: true } | Failure;
/** A player who can't come back gets session_ended with the reason. */
export type ReconnectResult = { ok: true; room: Room } | { ok: false; reason: 'INVALID_SESSION' | 'FORFEITED' };

export type RoomService = ReturnType<typeof createRoomService>;

/** The next thing that happens in a room if nobody does anything. */
type Deadline = { at: number; kind: 'turn'; turnId: number } | { at: number; kind: 'countdown'; playerId: string };

const maxRoomCodeTries = 100;

const done: RoomResult = { ok: true };
const refuse = (code: ErrorCode): Failure => ({ ok: false, code });

export function createRoomService(options: RoomServiceOptions) {
  const { catalogue, attributes, now, schedule, randomInt, saver, events } = options;
  const rooms = new Map<string, Room>();
  /** Each room has at most one timer, set for its next deadline. The value cancels it. */
  const timers = new Map<Room, () => void>();
  let isStopped = false;

  // --- Requests from players --------------------------------------------------

  function createRoom({ username }: CreateRoom): EnterResult {
    const roomCode = findFreeRoomCode();
    const { player, token } = makePlayer(username);
    const room: Room = {
      roomCode,
      version: 1,
      hostId: player.playerId,
      settings: { ...lobbyDefaults, animeCategories: catalogue.categories.map(({ key }) => key) },
      players: [player],
      match: null,
      gameId: null,
      matchStartedAt: null,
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

    const reconnecting = room.players.filter(({ graceEndsAt }) => graceEndsAt !== null);
    if (room.players.length - reconnecting.length < 2) return refuse('NOT_ENOUGH_PLAYERS');

    const chosen = new Set(room.settings.animeCategories);
    const pool = catalogue.characters.filter(({ categoryKey }) => chosen.has(categoryKey));
    if (pool.length < lobbyOptions.minPoolSize) return refuse('POOL_TOO_SMALL');

    const time = now();
    const players = room.players.map(({ playerId }, seat) => ({ playerId, seat }));
    const { turnSeconds } = room.settings;
    const match = startMatch({ players, attributes, pool, turnSeconds }, time, randomInt);

    // Someone who is reconnecting plays too, with a fresh 10 seconds to return.
    for (const player of reconnecting) {
      disconnectPlayer(match, player.playerId, time);
      player.graceEndsAt = null; // the match keeps the countdown from here on
    }
    room.match = match;
    room.gameId = makeGameId();
    room.matchStartedAt = time;
    announceChange(room);
    return done;
  }

  function selectAttribute(member: Member, { turnId, attributeKey }: SelectAttribute): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match } = room;
    if (!match) return refuse('GAME_NOT_ACTIVE');

    const request = { source: 'manual', turnId, playerId: member.playerId, attributeKey } as const;
    const result = changeMatch(room, 'A pick', () => completeTurn(match, request, now(), randomInt));
    if (!result) return refuse('SERVER_ERROR');
    if (!result.ok) return refuse(toPublicCode(result.code));
    if (result.changed) announceChange(room);
    return done;
  }

  /** The player clicked Leave. There is no countdown. */
  function leaveRoom(member: Member): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { playerId } = member;
    const { match } = room;
    if (!match) {
      removeFromLobby(room, playerId);
      return done;
    }

    const result = changeMatch(room, 'Leaving', () => leaveMatch(match, playerId, now(), randomInt));
    if (!result) return refuse('SERVER_ERROR');
    if (result.ok && !result.changed) return done; // they had already left
    const hasForfeited = findPlayer(match, playerId).status === 'forfeited';
    announceDeparture(room, playerId, hasForfeited ? 'player_forfeited' : 'player_left');
    return done;
  }

  /** The player's connection was lost. They have 10 seconds to return. */
  function dropPlayer(member: Member): void {
    if (isStopped) return; // the server closed the connection itself
    const room = findRoomOf(member);
    if (!room) return;
    const { playerId } = member;
    const { match } = room;

    if (match) {
      const result = changeMatch(room, 'A lost connection', () => disconnectPlayer(match, playerId, now()));
      if (!result?.ok || !result.changed) return;
    } else {
      const player = room.players.find((candidate) => candidate.playerId === playerId);
      if (!player || player.graceEndsAt !== null) return;
      player.graceEndsAt = now() + timing.graceMs;
    }

    announceChange(room);
    // A player with a full profile goes offline without a countdown.
    const isWaitedFor = !match || findPlayer(match, playerId).connection === 'reconnecting';
    if (isWaitedFor) events.notice(room, { type: 'player_reconnecting', playerId });
  }

  /** Lets a player back into their seat. Only the token proves who they are. */
  function reconnect({ roomCode, playerId, token }: Session): ReconnectResult {
    // A missing room, an unknown player and a wrong token all get the same answer.
    // Otherwise a script could find room codes here, without the limit on joining.
    const room = rooms.get(roomCode);
    const player = room?.players.find((candidate) => candidate.playerId === playerId);
    if (!room || !player || !tokenMatches(token, player.tokenHash)) return { ok: false, reason: 'INVALID_SESSION' };

    const { match } = room;
    if (match) {
      const result = changeMatch(room, 'A reconnect', () => reconnectPlayer(match, playerId, now()));
      if (!result) return { ok: false, reason: 'INVALID_SESSION' }; // it broke, so the room is closed
      if (!result.ok) return { ok: false, reason: 'FORFEITED' };
      if (!result.changed) return { ok: true, room };
    } else {
      // A second tab, or a refresh that arrived before the old connection closed.
      if (player.graceEndsAt === null) return { ok: true, room };
      player.graceEndsAt = null;
    }

    announceChange(room);
    events.notice(room, { type: 'player_reconnected', playerId });
    return { ok: true, room };
  }

  // --- Timers -----------------------------------------------------------------

  /** Replaces the room's timer with one for its next deadline, if it has one. */
  function setTimer(room: Room): void {
    clearTimer(room);
    if (isStopped) return;
    const deadline = findNextDeadline(room);
    if (!deadline) return;
    timers.set(room, schedule(() => onTimer(room, deadline), Math.max(0, deadline.at - now())));
  }

  function clearTimer(room: Room): void {
    timers.get(room)?.();
    timers.delete(room);
  }

  function onTimer(room: Room, deadline: Deadline): void {
    timers.delete(room);
    const time = now();
    try {
      const hasChanged =
        deadline.kind === 'turn'
          ? expireTurn(room, deadline.turnId, time)
          : expireCountdown(room, deadline.playerId, time);
      if (hasChanged) return; // announcing the change has set the next timer

      // Setting a due timer again would run it again at once, forever.
      if (time >= deadline.at) throw new Error(`The ${deadline.kind} timer was due, but it changed nothing.`);

      // It fired early, which real timers sometimes do by a millisecond. Without
      // a new timer, the match would wait here forever.
      setTimer(room);
    } catch (error) {
      failRoom(room, 'A timer', error);
    }
  }

  /** Returns false if it was too early. */
  function expireTurn(room: Room, turnId: number, time: number): boolean {
    const { match } = room;
    if (!match) return false;
    const result = completeTurn(match, { source: 'auto', turnId }, time, randomInt);
    if (!result.ok) return false;

    announceChange(room);
    const pick = match.selections.at(-1);
    if (pick) {
      const { playerId, attributeKey } = pick;
      events.notice(room, { type: 'auto_picked', playerId, attributeKey });
    }
    return true;
  }

  /** Returns false if it was too early. */
  function expireCountdown(room: Room, playerId: string, time: number): boolean {
    if (room.match) {
      const result = expireGrace(room.match, playerId, time, randomInt);
      if (!result.ok || !result.changed) return false;
      announceDeparture(room, playerId, 'player_forfeited');
      return true;
    }

    const player = room.players.find((candidate) => candidate.playerId === playerId);
    if (!player || player.graceEndsAt === null || time < player.graceEndsAt) return false;
    removeFromLobby(room, playerId);
    return true;
  }

  // --- Closing ----------------------------------------------------------------

  /** Closes lobbies nobody uses and matches that ended a while ago. Called once a minute. */
  function closeExpiredRooms(): void {
    const time = now();
    for (const room of [...rooms.values()]) {
      const isIdleLobby = !room.match && time - room.lobbyActiveAt >= roomTimes.idleLobbyMs;
      const isOldMatch = room.matchEndedAt !== null && time - room.matchEndedAt >= roomTimes.endedMatchMs;
      if (isIdleLobby || isOldMatch) closeRoom(room);
    }
  }

  /** Never throws, so that a problem in one room can't reach another. */
  function closeRoom(room: Room): void {
    clearTimer(room);
    saver.forget(room);
    rooms.delete(room.roomCode);
    try {
      events.roomClosed(room);
    } catch (error) {
      events.failed('Telling players that their room closed', error);
    }
  }

  /**
   * Something threw while changing this room. The match may be half-changed, so
   * trying again isn't safe, and doing nothing could leave it frozen.
   */
  function failRoom(room: Room, action: string, error: unknown): void {
    events.failed(action, error);
    saver.abandon(room);
    closeRoom(room);
  }

  /**
   * Puts the saved rooms back when the server starts. This change is not saved. A
   * server that keeps crashing then still gives up on a match after 10 minutes.
   */
  function restore(savedRooms: Room[]): void {
    for (const room of savedRooms) {
      rooms.set(room.roomCode, room);
      const { match } = room;
      if (match?.status === 'in_progress') {
        const result = changeMatch(room, 'Resuming a match', () => resumeAfterRestart(match, now()));
        if (!result) continue; // the room is closed again
      }
      room.version += 1;
      setTimer(room);
    }
  }

  /** For when the server shuts down. From here on, only a player's request can change a match. */
  function stop(): void {
    isStopped = true;
    for (const room of [...timers.keys()]) clearTimer(room);
  }

  // --- Helpers ----------------------------------------------------------------

  /** There are 887 million codes, so a second try is already rare. A limit means a bug can't freeze the server. */
  function findFreeRoomCode(): string {
    for (let tries = 0; tries < maxRoomCodeTries; tries += 1) {
      const roomCode = makeRoomCode(randomInt);
      if (!rooms.has(roomCode)) return roomCode;
    }
    throw new Error(`No free room code after ${maxRoomCodeTries} tries.`);
  }

  function makePlayer(username: string): { player: RoomPlayer; token: string } {
    const token = makeToken();
    return { player: { playerId: makePlayerId(), username, tokenHash: hashToken(token), graceEndsAt: null }, token };
  }

  function findRoomOf({ roomCode, playerId }: Member): Room | undefined {
    const room = rooms.get(roomCode);
    return room?.players.some((player) => player.playerId === playerId) ? room : undefined;
  }

  /** Runs one change to a match. If it throws, the room is closed and the result is null. */
  function changeMatch(room: Room, action: string, change: () => ActionResult): ActionResult | null {
    try {
      return change();
    } catch (error) {
      failRoom(room, action, error);
      return null;
    }
  }

  /** Every change that players can see ends here, so the timer always fits the room. */
  function announceChange(room: Room): void {
    if (room.match && room.match.status !== 'in_progress') room.matchEndedAt ??= now();
    room.version += 1;
    setTimer(room);
    if (room.match) saver.save(room); // runs on its own, so nobody waits for it
    events.roomChanged(room);
  }

  /** Taking a player out of the list moves everyone behind them up one seat. */
  function removeFromLobby(room: Room, playerId: string): void {
    room.players = room.players.filter((player) => player.playerId !== playerId);
    room.lobbyActiveAt = now();
    if (room.players.length === 0) closeRoom(room);
    else announceDeparture(room, playerId, 'player_left');
  }

  function announceDeparture(room: Room, playerId: string, type: 'player_left' | 'player_forfeited'): void {
    // Sent before the change, because room_state may no longer hold this player's name.
    events.notice(room, { type, playerId });
    const hostChanged = room.hostId === playerId && moveHost(room);
    announceChange(room);
    if (hostChanged) events.notice(room, { type: 'host_changed', playerId: room.hostId });
  }

  /** Gives the host role to the lowest seat that is connected. Returns false if it stays where it is. */
  function moveHost(room: Room): boolean {
    const next = room.match ? findNextMatchHost(room, room.match) : findNextLobbyHost(room);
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
    dropPlayer,
    reconnect,
    closeExpiredRooms,
    restore,
    stop,
    findRoom: (roomCode: string): Room | undefined => rooms.get(roomCode),
  };
}

const findNextMatchHost = (room: Room, match: Match): RoomPlayer | undefined =>
  room.players.find(({ playerId }) => {
    const { status, connection } = findPlayer(match, playerId);
    return status === 'active' && connection === 'connected';
  });

/** A lobby always needs a host, so if everyone is reconnecting, the lowest seat gets the role. */
const findNextLobbyHost = ({ players }: Room): RoomPlayer | undefined =>
  players.find(({ graceEndsAt }) => graceEndsAt === null) ?? players[0];

/** Returns null when the room is waiting for nothing. */
function findNextDeadline({ match, players }: Room): Deadline | null {
  const deadlines: Deadline[] = [];
  // The turn comes first, so it wins a tie. Its auto-pick may fill the profile
  // of someone whose countdown ends at the same moment, and save their place.
  if (match?.turn && match.turn.deadlineAt !== null) {
    deadlines.push({ at: match.turn.deadlineAt, kind: 'turn', turnId: match.turn.turnId });
  }
  for (const { playerId, graceEndsAt } of match?.players ?? players) {
    if (graceEndsAt !== null) deadlines.push({ at: graceEndsAt, kind: 'countdown', playerId });
  }
  const earliest = Math.min(...deadlines.map(({ at }) => at));
  return deadlines.find(({ at }) => at === earliest) ?? null;
}

/** A click can never cause the other codes, so seeing one here is a bug in the server. */
function toPublicCode(code: RuleErrorCode): ErrorCode {
  if (code === 'FORFEITED' || code === 'TURN_NOT_DUE' || code === 'GRACE_NOT_OVER') {
    throw new Error(`The internal code ${code} answered a player's pick.`);
  }
  return code;
}
