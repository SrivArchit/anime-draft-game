// Runs a test against a real Socket.IO server with real clients, then checks
// everything those clients received for private data.

import type { RoomNotice, RoomState, Session, SessionEnded } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { io as connectClient } from 'socket.io-client';
import { attributes as realAttributes, type Limits } from '../../src/config/game.ts';
import { buildCatalogue } from '../../src/persistence/characterCatalogue.ts';
import type { buildRoomState } from '../../src/rooms/publicView.ts';
import { createMongoMatchStore } from '../../src/persistence/matchStore.ts';
import type { SavedMatch } from '../../src/persistence/savedMatch.ts';
import { createMatchSaver } from '../../src/rooms/matchSaver.ts';
import { readProxyList } from '../../src/sockets/clientAddress.ts';
import { createSocketServer, scheduleWithTimeout } from '../../src/sockets/socketServer.ts';
import { makeFakeClock, type FakeClock } from '../rooms/fakeClock.ts';
import { makeFakeCollection } from '../rooms/fakeStores.ts';

// --- Private numbers that are easy to recognise -------------------------------

// Real ratings go up to 100, which is also a normal count or percentage. These
// can't appear by chance, so finding one in a message means that it leaked.
export const attributes = realAttributes.map((attribute, index) => ({ ...attribute, weight: 40_009 + index * 101 }));

const makeCharacters = (anime: string, count: number, firstRating: number) =>
  Array.from({ length: count }, (_, index) => ({
    slug: `${anime.toLowerCase()}-${index}`,
    name: `${anime} ${index}`,
    anime,
    imageUrl: 'https://example.com/a.png',
    ratings: Object.fromEntries(attributes.map(({ key }, column) => [key, firstRating + index * 1_013 + column * 17])),
    ratingVersion: 700_000_001,
  }));

export const catalogue = buildCatalogue([
  ...makeCharacters('Bleach', 10, 918_273_001),
  ...makeCharacters('Naruto', 10, 827_364_001),
  ...makeCharacters('Monster', 3, 736_455_001),
]);

const privateNumbers = new Set([
  700_000_001,
  ...attributes.map(({ weight }) => weight),
  ...catalogue.characters.flatMap(({ ratings }) => Object.values(ratings)),
]);

const privateNames = [
  ...['rating', 'ratings', 'ratingVersion', 'weight', 'weights', 'tokenHash'],
  ...['pool', 'poolSize', 'poolTotals', 'poolAverages', 'deadlineAt', 'pauseUsed', 'graceEndsAt'],
];

// --- Clients ------------------------------------------------------------------

export type Reply = { ok: boolean; data?: { session?: Session; state?: RoomState }; error?: { code: string; message: string } };

/** One message in the order it arrived. A reply has no event name. */
export type Message = { event: string | null; payload: unknown };

export type Client = {
  /** Sends an event and waits for its reply. */
  ask: (event: string, payload?: unknown) => Promise<Reply>;
  /** Sends exactly these arguments, with no reply expected. */
  sendRaw: (event: string, ...args: unknown[]) => void;
  /** Everything the server sent, replies included. */
  messages: Message[];
  states: () => RoomState[];
  notices: () => RoomNotice[];
  endings: () => SessionEnded[];
  /** Waits until everything the server has already sent to this client has arrived. */
  flush: () => Promise<void>;
  isConnected: () => boolean;
  disconnect: () => Promise<void>;
};

type ClientRecord = { client: Client; rawPackets: string[] };

type Headers = Record<string, string>;

async function openClient(url: string, rawPackets: string[], auth: object, extraHeaders: Headers): Promise<Client> {
  const options = { forceNew: true, reconnection: false, autoConnect: false, auth, extraHeaders };
  const socket = connectClient(url, options);
  const messages: Message[] = [];

  socket.connect();
  // The lowest level that still has text. It sees every message, even one that
  // no test asked for and no listener handles.
  socket.io.engine.on('packet', ({ data }: { data?: unknown }) => {
    if (typeof data !== 'string' || data === '') return;
    rawPackets.push(data);
    const message = readPacket(data);
    if (message) messages.push(message);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });

  const ask = (event: string, payload: unknown = {}): Promise<Reply> =>
    socket.timeout(3_000).emitWithAck(event, payload) as Promise<Reply>;
  const payloadsOf = (event: string) => messages.filter((message) => message.event === event).map(({ payload }) => payload);

  return {
    ask,
    messages,
    sendRaw: (event, ...args) => void socket.emit(event, ...args),
    states: () => payloadsOf('room_state') as RoomState[],
    notices: () => payloadsOf('room_notice') as RoomNotice[],
    endings: () => payloadsOf('session_ended') as SessionEnded[],
    // Messages on one connection arrive in order, so a reply to anything will do.
    // This request is always refused and changes nothing.
    flush: async () => {
      const { error } = await ask('start_game', { flush: true });
      assert.ok(error?.code === 'INVALID_PAYLOAD' || error?.code === 'RATE_LIMITED');
    },
    isConnected: () => socket.connected,
    disconnect: async () => {
      const closed = new Promise<void>((resolve) => socket.once('disconnect', () => resolve()));
      if (!socket.connected) return;
      socket.disconnect();
      await closed;
    },
  };
}

/** Socket.IO sends events as 2["name",payload] inside a "4" message, and replies as 3<id>[payload]. */
function readPacket(data: string): Message | null {
  const [, type, json] = /^(\d)\d*(.*)$/s.exec(data) ?? [];
  if (!json || (type !== '2' && type !== '3')) return null;
  const content = JSON.parse(json) as unknown[];
  return type === '2' ? { event: String(content[0]), payload: content[1] } : { event: null, payload: content[0] };
}

// --- The test itself ----------------------------------------------------------

export type World = {
  server: ReturnType<typeof createSocketServer>;
  clock: FakeClock;
  /** Makes every random number the same from now on. */
  repeatRandomNumbers: () => void;
  /** Makes the next random number fail, to stand in for a bug anywhere in the rules. */
  breakNextRandomNumber: () => void;
  /** Opens a connection. A browser that saved a session sends it here. */
  connect: (savedSession?: object, headers?: Headers) => Promise<Client>;
  /** The stored copy of a room's match. */
  findSaved: (roomCode: string) => SavedMatch | undefined;
  /** What the server logged as an error. A test that expects errors must empty this list. */
  errors: string[];
  warnings: string[];
};

type Options = {
  buildState?: typeof buildRoomState;
  limits?: Limits;
  /** The same text as the TRUSTED_PROXY setting. */
  trustedProxy?: string | undefined;
};

// These tests send events much faster than a person could, on a clock that stands
// still. Only the tests about the limits use the real ones.
const none = { max: Number.MAX_SAFE_INTEGER, perMs: 1 };
const noLimits: Limits = { eventsPerConnection: none, roomsPerAddress: none, joinsPerAddress: none };

export function socketTest(name: string, run: (world: World) => Promise<void>, testOptions: Options = {}): void {
  const { buildState, limits = noLimits, trustedProxy } = testOptions;
  test(name, { timeout: 20_000 }, async (t) => {
    const errors: string[] = [];
    t.mock.method(console, 'error', (...parts: unknown[]) => void errors.push(parts.map(String).join(' ')));

    const warnings: string[] = [];
    t.mock.method(console, 'warn', (text: string) => void warnings.push(text));

    const clock = makeFakeClock();
    let counter = 0;
    let isBroken = false;
    let isRepeating = false;
    const randomInt = (max: number) => {
      if (isBroken) {
        isBroken = false;
        throw new Error('broken on purpose');
      }
      if (!isRepeating) counter += 1;
      return (counter * 7) % max;
    };

    const httpServer = createServer();
    // Every match is really saved, to a stand-in for MongoDB. A record that doesn't
    // fit its schema is logged, and that fails the test.
    const { collection, find } = makeFakeCollection();
    const store = createMongoMatchStore(collection);
    const saver = createMatchSaver({ store, now: () => clock.now, schedule: scheduleWithTimeout });
    const trustedProxies = trustedProxy === undefined ? null : readProxyList(trustedProxy);
    const time = { now: () => clock.now, schedule: clock.schedule };
    const options = { catalogue, saver, attributes, ...time, randomInt, limits, trustedProxies };
    const server = createSocketServer(httpServer, buildState ? { ...options, buildState } : options);
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    const url = `http://localhost:${(httpServer.address() as AddressInfo).port}`;

    const records: ClientRecord[] = [];
    const connect = async (savedSession: object = {}, headers: Headers = {}) => {
      const rawPackets: string[] = [];
      const client = await openClient(url, rawPackets, savedSession, headers);
      records.push({ client, rawPackets });
      return client;
    };

    try {
      await run({
        server,
        clock,
        connect,
        errors,
        warnings,
        findSaved: (roomCode) => find(server.rooms.findRoom(roomCode)?.gameId ?? ''),
        repeatRandomNumbers: () => void (isRepeating = true),
        breakNextRandomNumber: () => void (isBroken = true),
      });
      for (const { client } of records) if (client.isConnected()) await client.flush();
      checkForLeaks(records);
      assert.deepEqual(errors, [], 'the server logged errors that the test did not expect');
    } finally {
      for (const { client } of records) await client.disconnect();
      await server.io.close();
    }
  });
}

// --- The leak check -----------------------------------------------------------

function checkForLeaks(records: ClientRecord[]): void {
  const packets = records.flatMap(({ rawPackets }, owner) => rawPackets.map((text) => ({ text, owner })));
  assert.ok(packets.length > 0, 'LEAK CHECK: no messages were recorded, so it proved nothing');

  for (const { text } of packets) {
    for (const name of privateNames) {
      assert.ok(!text.includes(`"${name}":`), `LEAK CHECK: a message has the private field "${name}"`);
    }
    for (const number of text.match(/\d+/g) ?? []) {
      assert.ok(!privateNumbers.has(Number(number)), 'LEAK CHECK: a message has a private rating or weight');
    }
  }

  for (const { client } of records) {
    for (const { payload } of client.messages) checkBigNumbers(payload);
  }
  checkTokens(records, packets);
}

/** Nothing else in a message comes near a million here, so a big number was made from ratings. */
function checkBigNumbers(value: unknown, name = ''): void {
  if (typeof value === 'number') {
    assert.ok(value < 1_000_000 || name === 'score', `LEAK CHECK: "${name}" holds a number made from ratings`);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) checkBigNumbers(item, key);
  }
}

/** Each token may appear once: in the create or join reply, to its own player. */
function checkTokens(records: ClientRecord[], packets: { text: string; owner: number }[]): void {
  let sessions = 0;
  for (const [owner, { client }] of records.entries()) {
    for (const { event, payload } of client.messages) {
      const token = event === null ? (payload as Reply).data?.session?.token : undefined;
      if (token === undefined) continue;
      sessions += 1;

      const holders = packets.filter(({ text }) => text.includes(token));
      assert.deepEqual(holders.map((packet) => packet.owner), [owner], 'LEAK CHECK: a token was sent more than once');
      const hash = createHash('sha256').update(token).digest('hex');
      assert.ok(!packets.some(({ text }) => text.includes(hash)), 'LEAK CHECK: a token hash was sent');
    }
  }
  const tokenFields = packets.reduce((sum, { text }) => sum + text.split('"token":').length - 1, 0);
  assert.equal(tokenFields, sessions, 'LEAK CHECK: "token" appears outside a create or join reply');
}
