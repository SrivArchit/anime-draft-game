import { reactionSchema, roomNoticeSchema, roomStateSchema, sessionEndedSchema, sideStateSchema, xpUpdateSchema, type SessionEnded } from '@anime-draft/shared';
import { randomInt as cryptoRandomInt } from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { BlockList } from 'node:net';
import { Server } from 'socket.io';
import type { AccountService } from '../accounts/accountService.ts';
import { readCookie } from '../accounts/cookie.ts';
import { mayConnect } from '../accounts/ownPage.ts';
import { attributes as configuredAttributes, limits as configuredLimits, roomTimes, type Attribute, type Limits } from '../config/game.ts';
import type { RandomInt } from '../domain/match.ts';
import type { CharacterCatalogue } from '../persistence/characterCatalogue.ts';
import type { FlagStore } from '../persistence/flagStore.ts';
import { createLuckTable, type LuckTable } from '../rooms/luckTable.ts';
import type { MatchSaver } from '../rooms/matchSaver.ts';
import { buildRoomState, buildXpUpdate } from '../rooms/publicView.ts';
import type { Room } from '../rooms/room.ts';
import { buildSideState } from '../rooms/sideView.ts';
import { createRoomService, type RoomEvents, type RoomServiceOptions, type Schedule } from '../rooms/roomService.ts';
import { describeProxies, findAddress } from './clientAddress.ts';
import { channelOf, registerHandlers, unbind, type GameServer, type GameSocket } from './handlers.ts';
import { checkOutgoing, logError } from './outgoing.ts';
import { createAddressLimiter, createCounter, type AddressLimiter } from './rateLimiter.ts';

type SocketServerOptions = {
  catalogue: CharacterCatalogue;
  saver: MatchSaver;
  flags: FlagStore;
  /** Null while accounts are off, as is xp. */
  accounts?: AccountService | null;
  xp?: RoomServiceOptions['xp'];
  /** Null means that no proxy is trusted. */
  trustedProxies: BlockList | null;
  /** The name of the title for beating the last floor of the Tower. PRIVATE, until a player shows it in a room. */
  secretTitle?: string | null;
  /** The count of plain requests, which http/app.ts makes. Here it is only cleaned up. */
  requests?: AddressLimiter | null;
  // Tests replace these. The real server uses the defaults.
  attributes?: Attribute[];
  now?: () => number;
  schedule?: Schedule;
  randomInt?: RandomInt;
  luck?: LuckTable;
  buildState?: typeof buildRoomState;
  limits?: Limits;
};

const proxyWarnings = {
  notSet:
    'A connection had a forwarded address, but TRUSTED_PROXY is not set, so it was ignored. ' +
    'If players reach this server through a proxy, they all share one limit until you set it.',
  unreadable:
    "A trusted proxy sent a forwarded address that can't be read, such as one with a port. " +
    "The proxy's own address was used, so the players behind it share one limit.",
};

export const scheduleWithTimeout: Schedule = (run, delayMs) => {
  const timeout = setTimeout(run, delayMs);
  return () => clearTimeout(timeout);
};

export function createSocketServer(
  httpServer: HttpServer,
  {
    catalogue,
    saver,
    flags,
    accounts = null,
    xp = null,
    trustedProxies,
    secretTitle = null,
    requests = null,
    attributes = configuredAttributes,
    now = Date.now,
    schedule = scheduleWithTimeout,
    randomInt = (max) => cryptoRandomInt(max),
    luck = createLuckTable({ randomInt: (max) => cryptoRandomInt(max), failed: logError }),
    buildState = buildRoomState,
    limits = configuredLimits,
  }: SocketServerOptions,
) {
  const newRooms = createAddressLimiter(limits.roomsPerAddress, now);
  const joins = createAddressLimiter(limits.joinsPerAddress, now);
  const newConnections = createAddressLimiter(limits.connectionsPerAddress, now);
  const matches = createAddressLimiter(limits.matchesPerAddress, now);
  /** How many connections each address has open right now. */
  const open = new Map<string, number>();

  const addressOf = ({ socket, headers }: IncomingMessage) =>
    findAddress({ remoteAddress: socket.remoteAddress, forwardedFor: headers['x-forwarded-for'] }, trustedProxies);

  /** Set when the matches here have ended, because the server stops or another one goes on with them. */
  let hasStopped = false;

  /** Asked once for each new connection, before it opens. The browser then keeps trying by itself. */
  function mayOpen(request: IncomingMessage): boolean {
    if (hasStopped) return false;
    // The browser sends the cookie whichever page asks, so only our own page may connect.
    // Without accounts there is no cookie, and nothing to protect.
    if (accounts && !mayConnect(request.headers)) return false;
    const { key } = addressOf(request);
    return newConnections.allow(key) && (open.get(key) ?? 0) < limits.openPerAddress;
  }

  const io: GameServer = new Server(httpServer, {
    // Socket.IO's defaults can take 45 seconds to notice a lost connection.
    // These notice it within 10, which the 10-second reconnect rule depends on.
    pingInterval: 5_000,
    pingTimeout: 5_000,
    // No game message comes near 10 KB. The default limit is 1 MB.
    maxHttpBufferSize: 10_000,
    // Socket.IO would also hand out its own script for browsers. The page brings its own.
    serveClient: false,
    allowRequest: (request, answer) => answer(null, mayOpen(request)),
  });

  // Socket.IO's type for a connection leaves out its request, which it always has.
  io.engine.on('connection', (connection: { request: IncomingMessage; once: (event: 'close', run: () => void) => void; close: (discard: boolean) => void }) => {
    if (hasStopped) return connection.close(true); // it was let in a moment before
    const { key } = addressOf(connection.request);
    open.set(key, (open.get(key) ?? 0) + 1);
    connection.once('close', () => {
      const left = (open.get(key) ?? 1) - 1;
      if (left > 0) open.set(key, left);
      else open.delete(key);
    });
  });

  const viewRoom = (room: Room) => buildState(room, attributes, now(), accounts !== null, secretTitle);
  const checkState = (room: Room) => checkOutgoing('room_state', roomStateSchema, () => viewRoom(room));

  const events: RoomEvents = {
    roomChanged(room) {
      const state = checkState(room);
      if (state) io.to(channelOf(room.roomCode)).emit('room_state', state);
      if (room.match?.round) for (const socket of findSockets(room.roomCode)) sendSide(socket, room);
    },
    sideChanged(room, playerIds) {
      for (const socket of findSockets(room.roomCode)) {
        if (playerIds.includes(socket.data.member?.playerId ?? '')) sendSide(socket, room);
      }
    },
    xpChanged(room, playerId) {
      for (const socket of findSockets(room.roomCode)) if (socket.data.member?.playerId === playerId) sendXp(socket, room);
    },
    notice(room, notice) {
      const checked = checkOutgoing('room_notice', roomNoticeSchema, () => notice);
      if (checked) io.to(channelOf(room.roomCode)).emit('room_notice', checked);
    },
    reaction(room, reaction) {
      // Copied field by field, then checked, like every other message.
      const checked = checkOutgoing('reaction', reactionSchema, () => ({ playerId: reaction.playerId, emoji: reaction.emoji }));
      if (checked) io.to(channelOf(room.roomCode)).emit('reaction', checked);
    },
    roomClosed({ roomCode }) {
      for (const socket of findSockets(roomCode)) endSession(socket, 'ROOM_CLOSED');
    },
    leftOut({ roomCode }, playerIds) {
      for (const socket of findSockets(roomCode)) {
        const playerId = socket.data.member?.playerId;
        if (playerId && playerIds.includes(playerId)) endSession(socket, 'REMATCH_STARTED');
      }
    },
    failed: logError,
  };

  const rooms = createRoomService({ catalogue, attributes, now, schedule, randomInt, saver, luck, xp, events });

  function sendState(socket: GameSocket, room: Room): boolean {
    const state = checkState(room);
    if (state) socket.emit('room_state', state);
    sendSide(socket, room);
    sendXp(socket, room);
    return state !== null;
  }

  /** Bid war: what this connection's own side has set. The player comes from their token, never from a request. */
  function sendSide(socket: GameSocket, room: Room): void {
    const playerId = socket.data.member?.playerId;
    if (playerId === undefined || buildSideState(room, playerId) === null) return;
    const side = checkOutgoing('side_state', sideStateSchema, () => buildSideState(room, playerId));
    if (side) socket.emit('side_state', side);
  }

  /** What the finished match gave this connection's own player. Like a side, it comes from their token. */
  function sendXp(socket: GameSocket, room: Room): void {
    const playerId = socket.data.member?.playerId;
    if (playerId === undefined || !room.xpNews.has(playerId)) return;
    const update = checkOutgoing('xp_update', xpUpdateSchema, () => buildXpUpdate(room, playerId));
    if (update) socket.emit('xp_update', update);
  }

  function endSession(socket: GameSocket, reason: SessionEnded['reason']): void {
    const ended = checkOutgoing('session_ended', sessionEndedSchema, () => ({ reason }));
    if (ended) socket.emit('session_ended', ended);
    unbind(socket);
  }

  /** Returns a new list, so that it stays complete while sockets are taken out of the room. */
  function findSockets(roomCode: string): GameSocket[] {
    const socketIds = [...(io.sockets.adapter.rooms.get(channelOf(roomCode)) ?? [])];
    return socketIds.flatMap((socketId) => io.sockets.sockets.get(socketId) ?? []);
  }

  const given = new Set<string>();
  /** Without these, every player behind a proxy would quietly share one limit. Never put an address in one. */
  function warnOnce(warning: string): void {
    if (given.has(warning)) return;
    given.add(warning);
    console.warn(warning);
  }

  let hasDescribedProxies = false;

  // The page connects once on each connection. A second time would start a new count of
  // events, and thousands of them fit into one message, so it ends the whole connection.
  const connections = new WeakSet<object>();
  io.use(({ conn }, next) => {
    if (!connections.has(conn)) {
      connections.add(conn);
      return next();
    }
    conn.close(true); // at once, without waiting for an answer
    next(new Error('already connected')); // Socket.IO then forgets the extra one
  });

  io.on('connection', (socket) => {
    const { headers } = socket.handshake;
    const { key: address, isUnreadable, proxies } = addressOf(socket.request);
    if (headers['x-forwarded-for'] !== undefined && !trustedProxies) warnOnce(proxyWarnings.notSet);
    if (isUnreadable) warnOnce(proxyWarnings.unreadable);
    if (proxies && !hasDescribedProxies) {
      hasDescribedProxies = true;
      console.log(describeProxies(proxies));
    }

    registerHandlers({
      socket,
      rooms,
      viewRoom,
      sendState,
      endSession,
      findSockets,
      allowEvent: createCounter(limits.eventsPerConnection, now).allow,
      allowNewRoom: () => newRooms.allow(address),
      allowJoin: () => joins.allow(address),
      matches: { allow: () => matches.allow(address), undo: () => matches.undo(address) },
      flags,
      accounts,
      // Read once: a page connects again after signing in or out.
      signInToken: accounts ? (readCookie(headers)?.token ?? null) : null,
      now,
    });
  });

  const limiters = [newRooms, joins, newConnections, matches, ...(requests ? [requests] : [])];

  /** Removes what is no longer needed. Runs once a minute. */
  function cleanUp(): void {
    if (!hasStopped) rooms.closeExpiredRooms();
    for (const limiter of limiters) limiter.removeEnded();
    accounts?.cleanUp();
  }

  /**
   * Nothing changes a match after this. The connections end as if the network was gone, and not
   * with a goodbye, after which a page would not try again.
   */
  function stopPlaying(): void {
    hasStopped = true;
    rooms.stop();
    const { clients } = io.engine as unknown as { clients: Record<string, { close: (discard: boolean) => void }> };
    for (const connection of Object.values(clients)) connection.close(true);
  }

  const cleaning = setInterval(cleanUp, roomTimes.checkEveryMs);
  httpServer.once('close', () => {
    clearInterval(cleaning);
    rooms.stop();
  });

  return { io, rooms, cleanUp, stopPlaying, countAddresses: () => limiters.reduce((sum, limiter) => sum + limiter.size(), open.size) };
}
