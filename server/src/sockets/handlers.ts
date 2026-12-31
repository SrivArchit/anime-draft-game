// The twenty-one events a player can send. Each handler checks the request and calls
// the room service. No game or room rule belongs here.

import {
  castVoteSchema,
  checkConnectionSchema,
  sendReactionSchema,
  skipClashSchema,
  createRoomSchema,
  emptyReplySchema,
  flagPickSchema,
  joinRoomSchema,
  leaveRoomSchema,
  lockChoiceSchema,
  requestSyncSchema,
  roomReplySchema,
  selectAttributeSchema,
  sessionSchema,
  setBidSchema,
  setRematchReadySchema,
  startGameSchema,
  startRematchSchema,
  switchTeamSchema,
  suggestAttributeSchema,
  suggestCardSchema,
  suggestChoiceSchema,
  takeCardSchema,
  updateLobbySettingsSchema,
  type ClientToServerEvents,
  type EmptyReply,
  type ErrorCode,
  type FlagPick,
  type RoomReply,
  type RoomState,
  type ServerToClientEvents,
  type SessionEnded,
} from '@anime-draft/shared';
import type { DefaultEventsMap, Server, Socket } from 'socket.io';
import type { z } from 'zod';
import type { AccountService, Entrant } from '../accounts/accountService.ts';
import type { FlagStore } from '../persistence/flagStore.ts';
import type { Room } from '../rooms/room.ts';
import type { EnterResult, Member, RoomResult, RoomService } from '../rooms/roomService.ts';
import { addressLimitMessage, checkOutgoing, errorMessages, logError, matchLimitMessage } from './outgoing.ts';

/** What the server remembers about a connection. */
type SocketData = {
  /** Set only after it creates, joins or returns to a room. */
  member?: Member;
  /** How long the page's last check of the connection took, as it said. Only the status line reads it. */
  checkMs?: number | null;
};

export type GameServer = Server<ClientToServerEvents, ServerToClientEvents, DefaultEventsMap, SocketData>;
export type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, DefaultEventsMap, SocketData>;

type HandlerOptions = {
  socket: GameSocket;
  rooms: RoomService;
  viewRoom: (room: Room) => RoomState;
  /** Sends room_state to one connection, with its own side_state or xp_update if it has one. Returns false if it failed the check. */
  sendState: (socket: GameSocket, room: Room) => boolean;
  /** Sends session_ended and takes the connection out of its room. */
  endSession: (socket: GameSocket, reason: SessionEnded['reason']) => void;
  /** Every connection that is in a room now. */
  findSockets: (roomCode: string) => GameSocket[];
  /** Each one counts this request, and returns false if there were too many. */
  allowEvent: () => boolean;
  allowNewRoom: () => boolean;
  allowJoin: () => boolean;
  /** Started matches and rematches. `undo` takes one back that didn't start. */
  matches: { allow: () => boolean; undo: () => void };
  flags: FlagStore;
  /** Null while accounts are off. */
  accounts: AccountService | null;
  /** The cookie's token from when this page connected. SECRET. */
  signInToken: string | null;
  now: () => number;
};

const failed = (code: ErrorCode, message = errorMessages[code]) => ({ ok: false as const, error: { code, message } });

/** The Socket.IO channel for a room. Everything for that room's players goes through it. */
export const channelOf = (roomCode: string) => `room:${roomCode}`;

// With Socket.IO's normal in-memory adapter, join and leave take effect at once.
// So there is no await here, and no gap in which a message could be missed.
function bind(socket: GameSocket, member: Member): void {
  socket.data.member = member;
  void socket.join(channelOf(member.roomCode));
}

/** After this, the connection gets nothing more from the room and can enter another one. */
export function unbind(socket: GameSocket): void {
  const { member } = socket.data;
  if (!member) return;
  delete socket.data.member;
  void socket.leave(channelOf(member.roomCode));
}

export function registerHandlers(options: HandlerOptions): void {
  const { socket, rooms, viewRoom, sendState, endSession, findSockets, allowNewRoom, allowJoin, matches, flags, accounts, signInToken, now } = options;
  listen(options, 'create_room', createRoomSchema, (payload) => enter(allowNewRoom, payload, (entrant) => rooms.createRoom(payload, entrant)));
  listen(options, 'join_room', joinRoomSchema, (payload) => enter(allowJoin, payload, (entrant) => rooms.joinRoom(payload, entrant)));

  listen(options, 'update_lobby_settings', updateLobbySettingsSchema, (payload) =>
    asMember((member) => rooms.updateSettings(member, payload)),
  );
  listen(options, 'switch_team', switchTeamSchema, (payload) => asMember((member) => rooms.switchTeam(member, payload)));
  listen(options, 'start_game', startGameSchema, () => startMatch((member) => rooms.startGame(member)));
  listen(options, 'select_attribute', selectAttributeSchema, (payload) =>
    asMember((member) => rooms.selectAttribute(member, payload)),
  );
  listen(options, 'suggest_attribute', suggestAttributeSchema, (payload) =>
    asMember((member) => rooms.suggestAttribute(member, payload)),
  );
  listen(options, 'take_card', takeCardSchema, (payload) => asMember((member) => rooms.takeCard(member, payload)));
  listen(options, 'suggest_card', suggestCardSchema, (payload) => asMember((member) => rooms.suggestCard(member, payload)));
  listen(options, 'set_bid', setBidSchema, (payload) => asMember((member) => rooms.setBid(member, payload)));
  listen(options, 'lock_choice', lockChoiceSchema, (payload) => asMember((member) => rooms.lockChoice(member, payload)));
  listen(options, 'suggest_choice', suggestChoiceSchema, (payload) => asMember((member) => rooms.suggestChoice(member, payload)));
  listen(options, 'set_rematch_ready', setRematchReadySchema, (payload) =>
    asMember((member) => rooms.setRematchReady(member, payload)),
  );
  listen(options, 'start_rematch', startRematchSchema, () => startMatch((member) => rooms.startRematch(member)));
  listen(options, 'flag_pick', flagPickSchema, flagPick);
  listen(options, 'cast_vote', castVoteSchema, (payload) => asMember((member) => rooms.castVote(member, payload)));
  listen(options, 'skip_clash', skipClashSchema, () => asMember((member) => rooms.skipClash(member)));
  listen(options, 'send_reaction', sendReactionSchema, (payload) => asMember((member) => rooms.sendReaction(member, payload)));
  listen(options, 'leave_room', leaveRoomSchema, () => asMember(leave));
  listen(options, 'request_sync', requestSyncSchema, () =>
    asMember(({ roomCode }) => {
      const room = rooms.findRoom(roomCode);
      if (!room) return { ok: false, code: 'NOT_IN_ROOM' };
      return sendState(socket, room) ? { ok: true } : { ok: false, code: 'SERVER_ERROR' };
    }),
  );

  // Changes nothing in any room, so it needs no member.
  listen(options, 'check_connection', checkConnectionSchema, ({ lastMs }) => {
    socket.data.checkMs = lastMs;
    return { ok: true, data: {} };
  });

  socket.on('disconnect', () => {
    try {
      // An old tab that was replaced has no member, so closing it drops nobody.
      const { member } = socket.data;
      unbind(socket);
      if (member) rooms.dropPlayer(member);
    } catch (error) {
      logError('disconnect', error);
    }
  });

  // The browser sends its saved session, if it has one, each time it connects.
  // This is not a join, so a whole network can come back at once after a restart.
  const { auth } = socket.handshake;
  if (auth && Object.keys(auth).length > 0) {
    try {
      resume(auth);
    } catch (error) {
      logError('reconnect', error);
      endSession(socket, 'INVALID_SESSION');
    }
  }

  function resume(savedSession: unknown): void {
    const session = sessionSchema.safeParse(savedSession);
    if (!session.success) return endSession(socket, 'INVALID_SESSION');
    const result = rooms.reconnect(session.data);
    if (!result.ok) return endSession(socket, result.reason);

    // The newest tab wins. Ending the old one's session also takes it out of
    // the room, so a player never has two connections.
    const { roomCode, playerId } = session.data;
    for (const oldTab of findSockets(roomCode)) {
      if (oldTab.data.member?.playerId === playerId) endSession(oldTab, 'REPLACED');
    }
    bind(socket, { roomCode, playerId });
    sendState(socket, result.room);
  }

  /** A start that the rules refuse doesn't count. */
  function startMatch(start: (member: Member) => RoomResult): EmptyReply {
    if (!socket.data.member) return failed('NOT_IN_ROOM');
    if (!matches.allow()) return failed('RATE_LIMITED', matchLimitMessage);
    const reply = asMember(start);
    if (!reply.ok) matches.undo();
    return reply;
  }

  type EnterRoom = (entrant: Entrant | null) => EnterResult;

  function enter(isAllowed: () => boolean, { asGuest }: { asGuest?: true | undefined }, enterRoom: EnterRoom): RoomReply | Promise<RoomReply> {
    if (socket.data.member) return failed('ALREADY_IN_ROOM');
    if (!isAllowed()) return failed('RATE_LIMITED', addressLimitMessage);
    if (!accounts || signInToken === null || asGuest) return enterNow(null, enterRoom);
    return enterSignedIn(accounts, signInToken, enterRoom);
  }

  async function enterSignedIn(service: AccountService, token: string, enterRoom: EnterRoom): Promise<RoomReply> {
    const entrant = await service.findEntrant(token);
    if (typeof entrant === 'string') return failed(entrant);
    // A moment has passed. From here on there is no await, so nothing can change any more.
    if (socket.data.member) return failed('ALREADY_IN_ROOM');
    if (!socket.connected) return failed('SERVER_ERROR'); // nobody is left to take the seat
    if (service.isDeleted(entrant.accountId)) return failed('SIGNED_OUT');
    return enterNow(entrant, enterRoom);
  }

  function enterNow(entrant: Entrant | null, enterRoom: EnterRoom): RoomReply {
    const result = enterRoom(entrant);
    if (!result.ok) return failed(result.code);

    const { session, room } = result;
    const member = { roomCode: session.roomCode, playerId: session.playerId };
    const reply = checkOutgoing('The reply with a new session', roomReplySchema, () => ({
      ok: true,
      data: { session, state: viewRoom(room) },
    }));
    if (!reply) {
      // The player can't get their token, so free their name and seat.
      rooms.leaveRoom(member);
      return failed('SERVER_ERROR');
    }

    bind(socket, member);
    return reply;
  }

  function asMember(action: (member: Member) => RoomResult): EmptyReply {
    const { member } = socket.data;
    if (!member) return failed('NOT_IN_ROOM');
    const result = action(member);
    return result.ok ? { ok: true, data: {} } : failed(result.code);
  }

  /** The reply says only that the flag was saved. Never a rating, or anything about one. */
  async function flagPick({ turnId, direction }: FlagPick): Promise<EmptyReply> {
    const { member } = socket.data;
    if (!member) return failed('NOT_IN_ROOM');
    const found = rooms.findPickToFlag(member, turnId);
    if (!found.ok) return failed(found.code);
    const { pick } = found;
    try {
      if (direction === null) await flags.remove(pick);
      else await flags.save({ ...pick, direction, flaggedAt: new Date(now()) });
    } catch (error) {
      logError('Saving a flag', error);
      return failed('NOT_SAVED');
    }
    return { ok: true, data: {} };
  }

  function leave(member: Member): RoomResult {
    unbind(socket); // first, so that they get nothing about their own leaving
    return rooms.leaveRoom(member);
  }
}

/**
 * Runs one handler safely. Whatever a client sends, and whatever goes wrong
 * inside, the result is one reply and a server that keeps running.
 */
function listen<T>(
  { socket, allowEvent }: HandlerOptions,
  event: keyof ClientToServerEvents,
  schema: z.ZodType<T>,
  respond: (payload: T) => RoomReply | EmptyReply | Promise<RoomReply | EmptyReply>,
): void {
  // The event types describe our own client. A stranger can send anything, so
  // this treats every argument as unknown.
  const untyped = socket as unknown as Socket;
  untyped.on(event, (...received: unknown[]) => {
    const last = received.at(-1);
    if (typeof last !== 'function') return; // our client always asks for a reply
    const reply = last as (answer: RoomReply | EmptyReply) => void;

    const fail = (error: unknown) => {
      logError(event, error);
      reply(emptyReplySchema.parse(failed('SERVER_ERROR')));
    };
    try {
      // A blocked event stops here, so it can't change anything.
      if (!allowEvent()) return reply(failed('RATE_LIMITED'));
      const payload = schema.safeParse(received.length > 1 ? received[0] : undefined);
      if (!payload.success) return reply(failed('INVALID_PAYLOAD'));
      const answer = respond(payload.data);
      // Only a flag, and a signed-in player entering a room, wait for the database. Everything
      // else answers at once.
      if (answer instanceof Promise) answer.then(reply, fail);
      else reply(answer);
    } catch (error) {
      fail(error);
    }
  });
}
