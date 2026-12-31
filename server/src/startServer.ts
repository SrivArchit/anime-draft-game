// Starts and stops the server. The order of the steps matters.

import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo, BlockList } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { SetupError } from './config/env.ts';
import { startup, type Attribute, type Limits } from './config/game.ts';
import { createApp } from './http/app.ts';
import type { CharacterCatalogue } from './persistence/characterCatalogue.ts';
import type { FlagStore } from './persistence/flagStore.ts';
import { describeError } from './persistence/savedMatch.ts';
import { loadRooms } from './rooms/loadRooms.ts';
import { createMatchSaver, type MatchStore } from './rooms/matchSaver.ts';
import type { Room } from './rooms/room.ts';
import { createSocketServer, scheduleWithTimeout } from './sockets/socketServer.ts';
import { startStatusLine } from './statusLine.ts';

/** Everything the server needs from the database. Only a test may pass something other than MongoDB. */
export type Database = {
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  isConnected: () => boolean;
  loadCatalogue: () => Promise<CharacterCatalogue>;
  store: MatchStore;
  /** "This feels wrong" about a pick. Kept apart from the matches. */
  flags: FlagStore;
};

type Options = {
  /** Which of this computer's addresses takes connections. 127.0.0.1 is only itself, and 0.0.0.0 is all of them. */
  host: string;
  port: number;
  database: Database;
  /** The attributes with the weights from .env. Without them, the equal ones in config/game.ts. */
  attributes?: Attribute[];
  /** The proxies whose word about a player's address counts. Null means none. */
  trustedProxies: BlockList | null;
  /** One line a minute about connections, delays, saves and memory. Only npm run dev:phone asks for it. */
  hasStatusLine?: boolean;
  // Only tests pass these two.
  retryMs?: number;
  limits?: Limits;
};

export async function startServer({ host, port, database, attributes, trustedProxies, hasStatusLine = false, retryMs = startup.retryMs, limits }: Options) {
  // The port stays closed until the matches are loaded. Until then pages can't
  // connect, so they keep trying. If they could, the server would not know their
  // room, and the session_ended it sends would make them delete their session.
  const { catalogue, savedRooms } = await loadUntilReady(database, retryMs);

  const httpServer = createServer(createApp({ catalogue, isDatabaseConnected: database.isConnected }));
  const saver = createMatchSaver({ store: database.store, now: Date.now, schedule: scheduleWithTimeout });
  const { io, rooms } = createSocketServer(httpServer, { catalogue, saver, flags: database.flags, attributes, trustedProxies, limits });
  rooms.restore(savedRooms);
  await listen(httpServer, port, host);
  const stopStatusLine = hasStatusLine ? startStatusLine({ io, saver }) : () => {};

  /** Saves every match before it returns. Pages then keep trying until the server is back. */
  async function shutDown(): Promise<void> {
    // From here on, no timer and no lost connection can change a match.
    rooms.stop();
    stopStatusLine();
    const closing = io.close(); // takes no more requests, and closes the HTTP server too
    await saver.saveAll();
    httpServer.closeAllConnections();
    await closing;
    await database.disconnect();
  }

  const { port: openPort } = httpServer.address() as AddressInfo;
  return { port: openPort, characterCount: catalogue.characters.length, matchCount: savedRooms.length, shutDown };
}

/** Tries again for as long as the database can't be reached. A failed query counts as that too. */
async function loadUntilReady(
  database: Database,
  retryMs: number,
): Promise<{ catalogue: CharacterCatalogue; savedRooms: Room[] }> {
  for (;;) {
    try {
      await database.connect();
      const catalogue = await database.loadCatalogue();
      const savedRooms = await loadRooms({ store: database.store, catalogue, now: Date.now() });
      return { catalogue, savedRooms };
    } catch (error) {
      console.error(error instanceof SetupError ? `\n${error.message}` : `Loading failed: ${describeError(error)}`);
      console.error(`Players can't connect yet. Trying again in ${retryMs / 1_000} seconds.`);
      await wait(retryMs);
    }
  }
}

function listen(httpServer: HttpServer, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    httpServer.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        reject(new SetupError(`Port ${port} is already in use. Close the other program or change PORT in .env.`));
      } else if (error.code === 'EADDRNOTAVAIL') {
        reject(new SetupError(`This computer doesn't have the address ${host}. Change HOST in .env.`));
      } else {
        reject(error);
      }
    });
    httpServer.listen(port, host, resolve);
  });
}
