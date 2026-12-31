// Starts and stops the server. The order of the steps matters.

import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo, BlockList } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { createAccountService, type AccountService } from './accounts/accountService.ts';
import { SetupError } from './config/env.ts';
import { limits as configuredLimits, startup, type AccountLimits, type Attribute, type Limits } from './config/game.ts';
import { createDailyService } from './daily/dailyService.ts';
import type { Passwords } from './accounts/passwords.ts';
import type { CheckGoogle } from './accounts/googleCheck.ts';
import { createApp, type GoogleButton } from './http/app.ts';
import type { AccountStore } from './persistence/accountStore.ts';
import type { CharacterCatalogue } from './persistence/characterCatalogue.ts';
import type { DailyStore } from './persistence/dailyStore.ts';
import type { FlagStore } from './persistence/flagStore.ts';
import { describeError, type SavedMatch } from './persistence/savedMatch.ts';
import type { XpStore } from './persistence/xpStore.ts';
import { loadRooms } from './rooms/loadRooms.ts';
import { createMatchSaver, type MatchStore } from './rooms/matchSaver.ts';
import type { Room } from './rooms/room.ts';
import { createAddressLimiter } from './sockets/rateLimiter.ts';
import { createSocketServer, scheduleWithTimeout } from './sockets/socketServer.ts';
import { startStatusLine } from './statusLine.ts';
import { addBadges, loadDueMatches } from './xp/loadXp.ts';
import { createXpService } from './xp/xpService.ts';

/** Everything the server needs from the database. Only a test may pass something other than MongoDB. */
export type Database = {
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  isConnected: () => boolean;
  loadCatalogue: () => Promise<CharacterCatalogue>;
  store: MatchStore;
  /** "This feels wrong" about a pick. Kept apart from the matches. */
  flags: FlagStore;
  /** These three are used only when accounts are on. */
  accounts: AccountStore;
  xp: XpStore;
  daily: DailyStore;
};

/** Only when .env says ACCOUNTS=on. */
export type AccountOptions = {
  /** Null without a Google client ID. */
  google: (GoogleButton & { check: CheckGoogle }) | null;
  // Only tests pass these.
  limits?: AccountLimits;
  passwords?: Passwords;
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
  /** Null or missing: off, and then nothing in the game shows that there could be any. */
  accounts?: AccountOptions | null;
  /** One line a minute about connections, delays, saves and memory. Only npm run dev:phone asks for it. */
  hasStatusLine?: boolean;
  /** The folder with the built page, client/dist. Without a build, players get the page from Vite. */
  pageFolder?: string | null;
  // Only tests pass these two.
  retryMs?: number;
  limits?: Limits;
};

export async function startServer({ host, port, database, attributes, trustedProxies, accounts = null, hasStatusLine = false, pageFolder = null, retryMs = startup.retryMs, limits = configuredLimits }: Options) {
  // The port stays closed until the matches are loaded. Until then pages can't
  // connect, so they keep trying. If they could, the server would not know their
  // room, and the session_ended it sends would make them delete their session.
  const { catalogue, savedRooms, dueMatches } = await loadUntilReady(database, retryMs, accounts !== null);

  const { isConnected } = database;
  // These two and the rooms call each other. They do so only later, when all of them exist.
  const xp =
    accounts &&
    createXpService({
      ...{ store: database.xp, isDatabaseConnected: isConnected, now: Date.now, schedule: scheduleWithTimeout },
      isDeleted: (id) => service?.isDeleted(id) ?? false,
      rooms: {
        tellXp: (gameId, playerId, news) => rooms.tellXp(gameId, playerId, news),
        updateBadge: (id, badge) => rooms.updateBadge(id, badge),
        settleXp: (gameId) => rooms.settleXp(gameId),
      },
    });
  const service: AccountService | null =
    accounts &&
    createAccountService({
      ...{ store: database.accounts, catalogue, isDatabaseConnected: isConnected, checkGoogle: accounts.google?.check ?? null, limits: accounts.limits, passwords: accounts.passwords },
      rooms: {
        isAccountSeated: (id) => rooms.isAccountSeated(id),
        forgetAccount: (id) => rooms.forgetAccount(id),
        updateBadge: (id, badge) => rooms.updateBadge(id, badge),
      },
    });
  const daily =
    service &&
    createDailyService({
      ...{ store: database.daily, accounts: service, catalogue, isDatabaseConnected: isConnected, schedule: scheduleWithTimeout },
      updateBadge: (id, badge) => rooms.updateBadge(id, badge),
    });
  const onPage = service && daily && accounts && { service, daily, trustedProxies, google: accounts.google };
  const limiter = createAddressLimiter(limits.requestsPerAddress, Date.now);
  const httpServer = createServer(createApp({ catalogue, isDatabaseConnected: isConnected, accounts: onPage, pageFolder, requests: { limiter, trustedProxies } }));
  const saver = createMatchSaver({ store: database.store, now: Date.now, schedule: scheduleWithTimeout });
  const { io, rooms } = createSocketServer(httpServer, { catalogue, saver, flags: database.flags, accounts: service, xp, attributes, trustedProxies, requests: limiter, limits });
  rooms.restore(savedRooms);
  // A match whose vote or Clash goes on gives its XP when that is over.
  for (const match of dueMatches) if (!rooms.hidesResults(match._id)) xp?.start(match);
  await listen(httpServer, port, host);
  const stopStatusLine = hasStatusLine ? startStatusLine({ io, saver }) : () => {};

  /** Saves every match before it returns. Pages then keep trying until the server is back. */
  async function shutDown(): Promise<void> {
    // From here on, no timer and no lost connection can change a match.
    rooms.stop();
    stopStatusLine();
    const closing = io.close(); // takes no more requests, and closes the HTTP server too
    const stoppingXp = xp?.stop(); // changes no room from here on
    await saver.saveAll();
    await stoppingXp;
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
  hasAccounts: boolean,
): Promise<{ catalogue: CharacterCatalogue; savedRooms: Room[]; dueMatches: SavedMatch[] }> {
  for (;;) {
    try {
      await database.connect();
      const catalogue = await database.loadCatalogue();
      const savedRooms = await loadRooms({ store: database.store, catalogue, now: Date.now() });
      if (hasAccounts) await addBadges(database.xp, savedRooms);
      const dueMatches = hasAccounts ? await loadDueMatches(database.xp) : [];
      return { catalogue, savedRooms, dueMatches };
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
