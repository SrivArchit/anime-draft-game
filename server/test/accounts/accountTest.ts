// Runs the real start-up code with accounts on, and a stand-in for the database in memory.
// Every answer and every log line is kept, and searched at the end for anything private.

import type { Account, AccountReply } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { io as connectClient } from 'socket.io-client';
import { accountLimits, accountSettings, limits, type AccountLimits } from '../../src/config/game.ts';
import type { CheckGoogle } from '../../src/accounts/googleCheck.ts';
import { createPasswords, type Passwords } from '../../src/accounts/passwords.ts';
import { readProxyList } from '../../src/sockets/clientAddress.ts';
import { startServer } from '../../src/startServer.ts';
import type { AccountStore } from '../../src/persistence/accountStore.ts';
import type { XpStore } from '../../src/persistence/xpStore.ts';
import { deletedName } from '../../src/persistence/savedMatch.ts';
import { makeFileDatabase, readMatches } from '../restart/fileDatabase.ts';
import { changeRuns, readAccounts } from '../restart/fileAccounts.ts';
import type { Reply } from '../sockets/socketTest.ts';
import { withFloors } from '../tower/towerTest.ts';

export const strongPassword = 'seven purple kites';
/** Every server in these tests has this one. The real name is only in .env. */
export const testSecretTitle = 'The Test Crown';

/** A page in a browser, with its address and its cookies. */
export type Browser = {
  get: (path: string, headers?: Record<string, string>) => Promise<Answer>;
  post: (path: string, body?: unknown, headers?: Record<string, string>) => Promise<Answer>;
  /** The cookie as it goes back to the server, or an empty text. */
  cookie: string;
  /** Opens the game's own connection, as the page does. */
  connect: (session?: object, headers?: Record<string, string>) => Promise<Player>;
};
export type Answer = { status: number; reply: AccountReply; code: string | null; text: string; setCookie: string | null };
export type Player = { ask: (event: string, payload?: object) => Promise<Reply>; messages: unknown[]; close: () => void };

export type AccountWorld = {
  port: number;
  /** `address` is the page's own, as in the address bar. */
  browser: (address?: string) => Browser;
  data: () => ReturnType<typeof readAccounts>;
  changeRuns: (change: Parameters<typeof changeRuns>[1]) => void;
  matches: () => ReturnType<typeof readMatches>;
  /** What the next uses of these stores do instead. */
  store: AccountStore;
  xpStore: XpStore;
  database: { isConnected: boolean };
  logs: string[];
  restart: () => Promise<void>;
};

type Options = { accounts?: boolean; limits?: Partial<AccountLimits>; passwords?: Passwords; google?: CheckGoogle; trustedProxy?: string; /** For a test that plays faster than people do. */ isQuick?: boolean; /** The Tower needs 55. */ characterCount?: number; /** Three made-up bosses above floor 10. */ hasBosses?: boolean; /** Only for a server without the secret title. */ secretTitle?: null };

/** The real rules with a weaker setting, so that a test takes milliseconds. passwords.test.ts tests the real one. */
export const quickPasswords = () => createPasswords({ ...accountSettings, scrypt: { N: 2 ** 10, r: 8, p: 1 }, passwordsWaiting: 200 });

/** Reads "good:123" as Google's account 123, and nothing else. */
const fakeGoogle: CheckGoogle = async (credential) => /^good:(\w+)$/.exec(credential)?.[1] ?? null;

export function accountTest(name: string, run: (world: AccountWorld) => Promise<void>, options: Options = {}): void {
  test(name, { timeout: 30_000 }, async (t) => {
    const logs: string[] = [];
    for (const kind of ['log', 'warn', 'error'] as const) {
      t.mock.method(console, kind, (...parts: unknown[]) => void logs.push(parts.map(String).join(' ')));
    }
    const folder = mkdtempSync(join(tmpdir(), 'anime-draft-accounts-'));
    const files = makeFileDatabase(folder, { characterCount: options.characterCount });
    const store = { ...files.accounts };
    const xpStore = { ...files.xp };
    const state = { isConnected: true };
    const answers: string[] = [];
    const secrets = new Set<string>();
    /** Each was shown once, in the answer it was made for. It must still never be logged. */
    const codes = new Set<string>();
    const players: Player[] = [];

    const start = (port: number) =>
      startServer({
        ...{ host: '127.0.0.1', port, trustedProxies: options.trustedProxy ? readProxyList(options.trustedProxy) : null },
        database: {
          ...{ ...files, accounts: store, xp: xpStore, isConnected: () => state.isConnected },
          async loadCatalogue() {
            const catalogue = await files.loadCatalogue();
            return options.hasBosses ? { ...catalogue, characters: withFloors(catalogue.characters, { 'naruto-3': null, 'naruto-5': [20, 80], 'naruto-7': [0, 100] }) } : catalogue;
          },
        },
        secretTitle: options.secretTitle === null ? null : testSecretTitle,
        limits: options.isQuick ? { ...limits, eventsPerConnection: { max: 1_000, perMs: 1_000 } } : limits,
        accounts:
          options.accounts === false
            ? null
            : {
                google: { clientId: 'made-up.apps.googleusercontent.com', addresses: ['http://localhost:5173'], check: options.google ?? fakeGoogle },
                limits: { ...accountLimits, ...options.limits },
                passwords: options.passwords ?? quickPasswords(),
              },
      });
    let server = await start(0);
    const { port } = server;

    function browser(address = 'http://localhost:5173'): Browser {
      const { host, origin } = new URL(address);
      const send = (method: string, path: string, body: string | null, extra: Record<string, string>) =>
        new Promise<Answer>((resolve, reject) => {
          const headers = { host, ...(self.cookie ? { cookie: self.cookie } : {}), ...(body === null ? {} : { origin, 'content-type': 'application/json' }), ...extra };
          for (const [header, value] of Object.entries(headers)) if (value === '') delete (headers as Record<string, string>)[header];
          const sent = request({ host: '127.0.0.1', port, path, method, headers }, (response) => {
            const parts: Buffer[] = [];
            response.on('data', (part: Buffer) => parts.push(part));
            response.on('end', () => {
              const text = Buffer.concat(parts).toString();
              const [setCookie = null] = response.headers['set-cookie'] ?? [];
              if (setCookie) {
                const [pair = ''] = setCookie.split(';');
                self.cookie = pair.endsWith('=') ? '' : pair;
                const token = pair.split('=')[1];
                if (token) secrets.add(token);
              }
              answers.push(text);
              const isJson = response.headers['content-type']?.includes('json');
              const reply = (isJson ? JSON.parse(text) : null) as AccountReply;
              const code = isJson && 'error' in reply ? reply.error.code : null;
              resolve({ status: response.statusCode ?? 0, reply, code, text, setCookie });
            });
          });
          sent.on('error', reject);
          if (body !== null) sent.write(body);
          sent.end();
        });
      const self: Browser = {
        cookie: '',
        get: (path, extra = {}) => send('GET', path, null, extra),
        post: (path, body = {}, extra = {}) => {
          // Everything secret that a player types. None of it may come back or be logged.
          const { password, current, code, credential } = (typeof body === 'object' ? body : {}) as Record<string, string>;
          for (const secret of [password, current, credential]) if (typeof secret === 'string' && secret.length > 6) secrets.add(secret);
          if (typeof code === 'string') codes.add(code);
          return send('POST', path.startsWith('/') ? path : `/api/account/${path}`, typeof body === 'string' ? body : JSON.stringify(body), extra);
        },
        connect: (session = {}, extra = {}) =>
          new Promise((resolve, reject) => {
            const extraHeaders = { host, origin, ...(self.cookie ? { cookie: self.cookie } : {}), ...extra };
            // Outside a browser, only a WebSocket can say which address was called.
            const socket = connectClient(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true, reconnection: false, auth: session, extraHeaders });
            const messages: unknown[] = [];
            socket.onAny((event, payload) => void messages.push([event, payload]));
            const player: Player = {
              messages,
              ask: async (event, payload = {}) => {
                const reply = (await socket.timeout(8_000).emitWithAck(event, payload)) as Reply;
                messages.push(reply);
                return reply;
              },
              close: () => void socket.disconnect(),
            };
            players.push(player);
            socket.once('connect', () => resolve(player));
            socket.once('connect_error', reject);
          }),
      };
      return self;
    }

    try {
      await run({
        ...{ port, browser, store, xpStore, logs, database: state },
        data: () => readAccounts(folder),
        changeRuns: (change) => changeRuns(folder, change),
        matches: () => readMatches(folder),
        restart: async () => {
          await server.shutDown();
          server = await start(port);
        },
      });
      checkNothingPrivate({ answers, players, logs, secrets, codes, data: readAccounts(folder) });
    } finally {
      for (const player of players) player.close();
      await server.shutDown();
      rmSync(folder, { recursive: true, force: true });
    }
  });
}

type Seen = { answers: string[]; players: Player[]; logs: string[]; secrets: Set<string>; codes: Set<string>; data: ReturnType<typeof readAccounts> };

function checkNothingPrivate({ answers, players, logs, secrets, codes, data: { accounts, signIns } }: Seen): void {
  const hidden = [
    ...accounts.flatMap(({ _id, password, recoveryHash, googleId }) => [_id, password?.hash, password?.salt, recoveryHash, googleId && `"${googleId}"`]),
    ...signIns.map(({ _id }) => _id),
  ].filter((text): text is string => typeof text === 'string');
  const names = [
    ...['usernameKey', 'googleId', 'recoveryHash', 'accountId', 'pictureId', 'salt', 'hash', 'ratings', 'isHidden', 'endsAt'],
    ...['titleCounts', 'opponentIds', 'xpDue', 'isXpDue', 'xpNews', 'broke', 'day', 'expiresAt', 'badge'],
    ...['drawn', 'weight', 'paidDay', 'paidFloor', 'towerFloor', 'lastFloor'],
    ...['answerId', 'kind', 'openedAt', 'closedAt', 'questionStats'],
  ];
  const texts = [...answers, ...players.flatMap(({ messages }) => messages.map((message) => JSON.stringify(message)))];
  for (const text of texts) {
    if (text.includes(testSecretTitle)) assert.ok(text.includes('"secret"'), 'the name of the secret title comes only with the title');
    for (const name of names) assert.ok(!text.includes(`"${name}":`), `an answer has the private field "${name}"`);
    for (const value of hidden) assert.ok(!text.includes(value), 'an answer has a private value');
    for (const secret of secrets) assert.ok(!text.includes(secret), 'an answer repeats a password, a code or a token');
  }
  for (const line of logs) {
    for (const value of [...hidden, ...secrets, ...codes, testSecretTitle]) assert.ok(!line.includes(value), 'the log has something private');
  }
}

/** What an account that hasn't finished a match yet shows on its profile. */
export const nothingYet: Pick<Account, 'level' | 'title' | 'titles' | 'record' | 'tower'> = {
  level: { level: 1, rank: 'rookie', xp: 0, from: 0, to: 50 },
  title: null,
  titles: [],
  record: (['normal', 'team-duel', 'mega-draft', 'bid-war'] as const).map((mode) => ({ mode, matches: 0, wins: 0 })),
  tower: { bestFloor: 0, runs: 0 },
};

/** Makes an account and stays signed in. */
export async function signUp(browser: Browser, username: string, password = strongPassword): Promise<string> {
  const { reply } = await browser.post('sign-up', { username, password });
  assert.ok(reply.ok, 'signing up works');
  assert.ok(reply.data.recoveryCode);
  return reply.data.recoveryCode;
}

export const nameOf = ({ reply }: Answer): string | null => (reply.ok ? (reply.data.account?.username ?? null) : null);
export { deletedName };
