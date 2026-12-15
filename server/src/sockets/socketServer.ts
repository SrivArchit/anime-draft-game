import { roomNoticeSchema, roomStateSchema, sessionEndedSchema, type SessionEnded } from '@anime-draft/shared';
import { randomInt as cryptoRandomInt } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { attributes as configuredAttributes, roomTimes, type Attribute } from '../config/game.ts';
import type { RandomInt } from '../domain/match.ts';
import type { CharacterCatalogue } from '../persistence/characterCatalogue.ts';
import type { MatchSaver } from '../rooms/matchSaver.ts';
import { buildRoomState } from '../rooms/publicView.ts';
import type { Room } from '../rooms/room.ts';
import { createRoomService, type RoomEvents, type Schedule } from '../rooms/roomService.ts';
import { channelOf, registerHandlers, unbind, type GameServer, type GameSocket } from './handlers.ts';
import { checkOutgoing, logError } from './outgoing.ts';

type SocketServerOptions = {
  catalogue: CharacterCatalogue;
  saver: MatchSaver;
  // Tests replace these. The real server uses the defaults.
  attributes?: Attribute[];
  now?: () => number;
  schedule?: Schedule;
  randomInt?: RandomInt;
  buildState?: typeof buildRoomState;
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
    attributes = configuredAttributes,
    now = Date.now,
    schedule = scheduleWithTimeout,
    randomInt = (max) => cryptoRandomInt(max),
    buildState = buildRoomState,
  }: SocketServerOptions,
) {
  const io: GameServer = new Server(httpServer, {
    // Socket.IO's defaults can take 45 seconds to notice a lost connection.
    // These notice it within 10, which the 10-second reconnect rule depends on.
    pingInterval: 5_000,
    pingTimeout: 5_000,
    // No game message comes near 10 KB. The default limit is 1 MB.
    maxHttpBufferSize: 10_000,
  });

  const viewRoom = (room: Room) => buildState(room, attributes, now());
  const checkState = (room: Room) => checkOutgoing('room_state', roomStateSchema, () => viewRoom(room));

  const events: RoomEvents = {
    roomChanged(room) {
      const state = checkState(room);
      if (state) io.to(channelOf(room.roomCode)).emit('room_state', state);
    },
    notice(room, notice) {
      const checked = checkOutgoing('room_notice', roomNoticeSchema, () => notice);
      if (checked) io.to(channelOf(room.roomCode)).emit('room_notice', checked);
    },
    roomClosed({ roomCode }) {
      for (const socket of findSockets(roomCode)) endSession(socket, 'ROOM_CLOSED');
    },
    failed: logError,
  };

  const rooms = createRoomService({ catalogue, attributes, now, schedule, randomInt, saver, events });

  function sendState(socket: GameSocket, room: Room): boolean {
    const state = checkState(room);
    if (state) socket.emit('room_state', state);
    return state !== null;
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

  io.on('connection', (socket) => {
    registerHandlers({ socket, rooms, viewRoom, sendState, endSession, findSockets });
  });

  const closingCheck = setInterval(() => rooms.closeExpiredRooms(), roomTimes.checkEveryMs);
  httpServer.once('close', () => {
    clearInterval(closingCheck);
    rooms.stop();
  });

  return { io, rooms };
}
