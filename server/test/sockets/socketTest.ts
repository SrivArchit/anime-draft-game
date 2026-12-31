// Runs a test against a real Socket.IO server with real clients, then checks
// everything those clients received for private data.

import { reactionSchema, type Reaction, type RoomNotice, type RoomState, type Session, type SessionEnded, type SideState } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { io as connectClient } from 'socket.io-client';
import { attributes as realAttributes, reactions as configuredReactions, type Attribute, type Limits } from '../../src/config/game.ts';
import type { RandomInt } from '../../src/domain/match.ts';
import { createApp } from '../../src/http/app.ts';
import { buildCatalogue, type CharacterCatalogue } from '../../src/persistence/characterCatalogue.ts';
import type { buildRoomState } from '../../src/rooms/publicView.ts';
import { createMongoMatchStore } from '../../src/persistence/matchStore.ts';
import type { SavedMatch } from '../../src/persistence/savedMatch.ts';
import { createLuckTable } from '../../src/rooms/luckTable.ts';
import { createMatchSaver, type MatchStore } from '../../src/rooms/matchSaver.ts';
import { readProxyList } from '../../src/sockets/clientAddress.ts';
import { createSocketServer, scheduleWithTimeout } from '../../src/sockets/socketServer.ts';
import { seededRandom } from '../domain/simulateMatch.ts';
import { makeFakeClock, type FakeClock } from '../rooms/fakeClock.ts';
import { makeFakeCollection, makeFakeFlagStore } from '../rooms/fakeStores.ts';

// --- Private numbers that are easy to recognise -------------------------------

// Real ratings go up to 100, which is also a normal count or percentage. These
// can't appear by chance, so finding one in a message means that it leaked.
//
// The range from 0 to 100 is checked only on the way into and out of the characters
// collection, and the sum of the weights only at start-up. These tests begin after
// that, and fullMatches.test.ts checks that nothing later changes the numbers.
export const attributes = realAttributes.map((attribute, index) => ({ ...attribute, weight: 40_009 + index * 101 }));

export const makeCharacters = (anime: string, count: number, firstRating: number) =>
  Array.from({ length: count }, (_, index) => ({
    slug: `${anime.toLowerCase()}-${index}`,
    name: `${anime} ${index}`,
    title: 'The Tester',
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

const privateNumbersOf = (characters: CharacterCatalogue) => [
  700_000_001,
  ...attributes.map(({ weight }) => weight),
  ...characters.characters.flatMap(({ ratings }) => Object.values(ratings)),
];

const privateNames = [
  ...['rating', 'ratings', 'ratingVersion', 'weight', 'weights', 'tokenHash', 'accountId'],
  ...['isHidden', 'isActive', 'pool', 'poolSize', 'poolTotals', 'poolAverages', 'deadlineAt', 'pauseUsed', 'graceEndsAt'],
  ...['deck', 'recentlyDealt', 'lookEndsAt', 'order'],
  // A Bid war's round, as the server keeps it.
  ...['hint', 'isAutoSlot', 'pause', 'pausedRemainingMs'],
  // "Luck or skill?": how strong the cards were, and the best score they could reach.
  ...['best', 'exact', 'total', 'strength', 'strengths', 'randomStrengths'],
  // Who voted for whom stays on the server, during the vote and after it.
  ...['ballots', 'voterId', 'choiceId', 'endsAt', 'endedAt'],
  // Accounts and XP. accounts/xp.test.ts looks at xp_update.
  ...['badge', 'xpNews', 'isXpDue', 'xpDue', 'broke', 'titleCounts', 'opponentIds'],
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
  /** Bid war: what this player's own side has set. */
  sides: () => SideState[];
  notices: () => RoomNotice[];
  endings: () => SessionEnded[];
  reactions: () => Reaction[];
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
    sides: () => payloadsOf('side_state') as SideState[],
    notices: () => payloadsOf('room_notice') as RoomNotice[],
    endings: () => payloadsOf('session_ended') as SessionEnded[],
    reactions: () => payloadsOf('reaction') as Reaction[],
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
  /** Where the server listens, for a test that talks to it without our client. */
  url: string;
  clock: FakeClock;
  /** Makes every random number the same from now on. */
  repeatRandomNumbers: () => void;
  /** Makes the next random number fail, to stand in for a bug anywhere in the rules. */
  breakNextRandomNumber: (errorText?: string) => void;
  /** Opens a connection. A browser that saved a session sends it here. */
  connect: (savedSession?: object, headers?: Headers) => Promise<Client>;
  /** Opens a page of the HTTP server. The leak check reads the headers and the body. */
  visit: (path: string) => Promise<HttpReply>;
  /** The stored copy of a room's match. */
  findSaved: (roomCode: string) => SavedMatch | undefined;
  /** "This feels wrong", as saved. `failNext` makes the next saves fail. */
  flags: ReturnType<typeof makeFakeFlagStore>;
  /** What the server logged as an error. A test that expects errors must empty this list. */
  errors: string[];
  warnings: string[];
};

export type HttpReply = { path: string; status: number; headers: string; body: string };

type Options = {
  buildState?: typeof buildRoomState;
  limits?: Limits;
  /** The same text as the TRUSTED_PROXY setting. */
  trustedProxy?: string | undefined;
  randomInt?: RandomInt;
  /** Ratings and weights in the real range. The leak check can't search for those. */
  realNumbers?: { catalogue: CharacterCatalogue; attributes: Attribute[] };
  /** Other characters, with ratings as easy to recognise as the usual ones. The leak check searches for them. */
  catalogue?: CharacterCatalogue;
  /** A slow database: each save lands only this long after it was sent, on the test's clock. */
  saveMs?: number;
};

// These tests send events much faster than a person could, on a clock that stands
// still. Only the tests about the limits use the real ones.
const none = { max: Number.MAX_SAFE_INTEGER, perMs: 1 };
const noLimits: Limits = { eventsPerConnection: none, roomsPerAddress: none, joinsPerAddress: none, connectionsPerAddress: none, openPerAddress: Infinity, requestsPerAddress: none, matchesPerAddress: none };

export function socketTest(name: string, run: (world: World) => Promise<void>, testOptions: Options = {}): void {
  const { buildState, limits = noLimits, trustedProxy, realNumbers } = testOptions;
  const numbers = realNumbers ?? { catalogue: testOptions.catalogue ?? catalogue, attributes };
  test(name, { timeout: 20_000 }, async (t) => {
    const errors: string[] = [];
    t.mock.method(console, 'error', (...parts: unknown[]) => void errors.push(parts.map(String).join(' ')));

    const warnings: string[] = [];
    t.mock.method(console, 'warn', (text: string) => void warnings.push(text));

    const clock = makeFakeClock();
    let counter = 0;
    let errorText: string | null = null;
    let isRepeating = false;
    const randomInt = (max: number) => {
      if (errorText !== null) {
        const error = new Error(errorText);
        errorText = null;
        throw error;
      }
      if (testOptions.randomInt) return testOptions.randomInt(max);
      if (!isRepeating) counter += 1;
      return (counter * 7) % max;
    };

    // The showcase has its own random numbers, so that opening it never changes the match.
    const app = createApp({ catalogue: numbers.catalogue, isDatabaseConnected: () => true, randomInt: (max) => 5 % max });
    const httpServer = createServer(app);
    // Every match is really saved, to a stand-in for MongoDB. A record that doesn't
    // fit its schema is logged, and that fails the test.
    const { collection, find, documents } = makeFakeCollection();
    const mongoStore = createMongoMatchStore(collection);
    const { saveMs } = testOptions;
    // A slow database needs the test's clock for the saver too, so that its time limit and retries run on it.
    const store = saveMs === undefined ? mongoStore : slowDown(mongoStore, clock, saveMs);
    const saver = createMatchSaver({ store, now: () => clock.now, schedule: saveMs === undefined ? scheduleWithTimeout : clock.schedule });
    const flags = makeFakeFlagStore();
    const trustedProxies = trustedProxy === undefined ? null : readProxyList(trustedProxy);
    const time = { now: () => clock.now, schedule: clock.schedule };
    // Few random cards, and with a chance of its own, so that it never changes a match.
    const luck = createLuckTable({ randomInt: seededRandom(1), sets: 60, failed: (action, error) => void errors.push(`${action}: ${error}`) });
    const options = { ...numbers, saver, flags: flags.store, ...time, randomInt, luck, limits, trustedProxies };
    const server = createSocketServer(httpServer, buildState ? { ...options, buildState } : options);
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    const url = `http://localhost:${(httpServer.address() as AddressInfo).port}`;

    const pages: HttpReply[] = [];
    const visit = async (path: string) => {
      const response = await fetch(url + path);
      const headers = [...response.headers].map(([name, value]) => `${name}: ${value}`).join('\n');
      const page = { path, status: response.status, headers, body: await response.text() };
      pages.push(page);
      return page;
    };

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
        url,
        clock,
        connect,
        visit,
        errors,
        warnings,
        findSaved: (roomCode) => find(server.rooms.findRoom(roomCode)?.gameId ?? ''),
        flags,
        repeatRandomNumbers: () => void (isRepeating = true),
        breakNextRandomNumber: (text = 'broken on purpose') => void (errorText = text),
      });
      for (const { client } of records) if (client.isConnected()) await client.flush();
      const saved = [...documents.values()] as SavedMatch[];
      checkForLeaks(records, pages, saved, realNumbers ? [] : privateNumbersOf(numbers.catalogue));
      checkNoUpcomingCharacters(records, numbers.catalogue, saved);
      checkVoteKeepsResultsBack(records);
      checkClashShowsOneRoundAtATime(records, saved);
      checkReactions(records);
      assert.deepEqual(errors, [], 'the server logged errors that the test did not expect');
    } finally {
      for (const { client } of records) await client.disconnect();
      await server.io.close();
    }
  });
}

/** Every request to the database lands only after this long on the clock. */
function slowDown(store: MatchStore, clock: FakeClock, delayMs: number): MatchStore {
  const later = (run: () => Promise<void>) =>
    new Promise<void>((resolve, reject) => void clock.schedule(() => void run().then(resolve, reject), delayMs));
  return {
    load: store.load,
    save: (record) => later(() => store.save(record)),
    markAbandoned: (details) => later(() => store.markAbandoned(details)),
  };
}

// --- The leak check -----------------------------------------------------------

type Packet = { text: string; owner: number | null };

function checkForLeaks(records: ClientRecord[], pages: HttpReply[], saved: SavedMatch[], numbers: number[]): void {
  const packets: Packet[] = records.flatMap(({ rawPackets }, owner) => rawPackets.map((text) => ({ text, owner })));
  assert.ok(packets.length > 0, 'LEAK CHECK: no messages were recorded, so it proved nothing');
  packets.push(...pages.map(({ headers, body }) => ({ text: `${headers}\n${body}`, owner: null })));

  const poolTotals = saved.flatMap((match) => Object.values(match.poolTotals));
  const forbidden = new Set(numbers.length > 0 ? [...numbers, ...poolTotals] : []);
  const privateTexts = saved.flatMap(({ _id, players }) => [_id, ...players.map(({ tokenHash }) => tokenHash)]);

  for (const { text } of packets) {
    for (const name of privateNames) {
      assert.ok(!text.includes(`"${name}":`), `LEAK CHECK: a message has the private field "${name}"`);
    }
    for (const number of text.match(/\d+/g) ?? []) {
      assert.ok(!forbidden.has(Number(number)), 'LEAK CHECK: a message has a private rating, weight or pool total');
    }
    for (const privateText of privateTexts) {
      assert.ok(!text.includes(privateText), 'LEAK CHECK: a message has a token hash or the ID of a saved match');
    }
  }

  for (const { client } of records) {
    for (const { payload } of client.messages) checkNumbers(payload);
  }
  for (const { headers, body } of pages) if (headers.includes('application/json')) checkNumbers(JSON.parse(body));
  checkTokens(records, packets);
}

/**
 * The deck is private, so a message may name a character only as the turn's own, as a
 * pick that was made, as one of a Mega draft's open cards, or as a Bid war's open card and
 * its face-down one once it has turned over. Any other Id, in any field
 * or text, would give away what comes next. The open cards must be exactly the ones the
 * server saved for that match, so that they can't carry a card from outside it either.
 */
function checkNoUpcomingCharacters(records: ClientRecord[], characters: CharacterCatalogue, saved: SavedMatch[]): void {
  const ids = characters.characters.map(({ slug }) => slug);
  const savedCards = new Map(saved.map(({ roomCode, matchNumber, openCards }) => [`${roomCode}:${matchNumber}`, openCards]));
  for (const { client } of records) {
    for (const { event, payload } of client.messages) {
      const state = event === null ? (payload as Reply | undefined)?.data?.state : event === 'room_state' ? (payload as RoomState) : undefined;
      const openCards = (state?.openCards ?? []).map(({ characterId }) => characterId);
      if (state?.openCards) {
        const expected = savedCards.get(`${state.roomCode}:${state.matchNumber}`);
        assert.deepEqual(openCards, expected, 'LEAK CHECK: the open cards are not the ones the server laid out');
      }
      const allowed = new Set([
        ...(state?.turn?.character ? [state.turn.character.characterId] : []),
        ...(state?.selections ?? []).map(({ character }) => character.characterId),
        ...openCards,
        ...(state?.round ? [state.round.open.characterId] : []),
        ...(state?.round?.taken && state.round.faceDown.character ? [state.round.faceDown.character.characterId] : []),
      ]);
      const text = JSON.stringify(payload);
      for (const id of ids) {
        const isNamed = text.includes(`"${id}"`);
        assert.ok(!isNamed || allowed.has(id), `LEAK CHECK: a message names ${id}, which is not dealt or picked`);
      }
    }
  }
}

/**
 * While the vote is open, nobody may learn anything about the results: no score, rank,
 * winner, best or weakest pick, and no count of the votes.
 */
function checkVoteKeepsResultsBack(records: ClientRecord[]): void {
  const resultNames = ['results', 'score', 'rank', 'winnerIds', 'bestAttribute', 'weakestAttribute', 'luckOrSkill', 'placing', 'luck', 'counts', 'verdict'];
  for (const { client } of records) {
    for (const { event, payload } of client.messages) {
      const state = event === null ? (payload as Reply | undefined)?.data?.state : event === 'room_state' ? (payload as RoomState) : undefined;
      if (state?.status !== 'voting') continue;
      const { results, ...rest } = state;
      assert.equal(results, null, 'LEAK CHECK: results while the vote is open');
      const text = JSON.stringify(rest);
      for (const name of resultNames) assert.ok(!text.includes(`"${name}":`), `LEAK CHECK: "${name}" while the vote is open`);
    }
  }
}

/**
 * While the Clash runs, nobody may learn the results, and never a round before it is
 * fought: only the rounds before the one on show, exactly as the server fought them, and
 * that round's winner and label only once its look is over. The points count only those.
 */
function checkClashShowsOneRoundAtATime(records: ClientRecord[], saved: SavedMatch[]): void {
  const resultNames = ['results', 'score', 'rank', 'winnerIds', 'bestAttribute', 'weakestAttribute', 'roundsWon', 'rounds', 'luckOrSkill', 'placing', 'luck', 'counts', 'verdict'];
  const savedRounds = new Map(saved.map(({ roomCode, matchNumber, clashRounds }) => [`${roomCode}:${matchNumber}`, clashRounds]));
  for (const { client } of records) {
    for (const { event, payload } of client.messages) {
      const state = event === null ? (payload as Reply | undefined)?.data?.state : event === 'room_state' ? (payload as RoomState) : undefined;
      if (state?.status !== 'clash') continue;
      const { results, clash, ...rest } = state;
      assert.equal(results, null, 'LEAK CHECK: results during the Clash');
      const text = JSON.stringify(rest);
      for (const name of resultNames) assert.ok(!text.includes(`"${name}":`), `LEAK CHECK: "${name}" during the Clash`);
      const rounds = savedRounds.get(`${state.roomCode}:${state.matchNumber}`);
      assert.ok(clash && rounds, 'a Clash needs its saved rounds');
      const current = rounds[clash.round - 1];
      assert.ok(current);
      assert.deepEqual(clash.past, rounds.slice(0, clash.round - 1), 'LEAK CHECK: the past rounds are not the ones fought');
      assert.equal(clash.attributeKey, current.attributeKey);
      const isShown = clash.phase === 'result';
      assert.deepEqual([clash.wonBy, clash.label], isShown ? [current.wonBy, current.label] : [null, null], 'LEAK CHECK: a round’s result before its look is over');
      const shown = rounds.slice(0, isShown ? clash.round : clash.round - 1);
      for (const { playerIds, points } of clash.points) {
        assert.equal(points, shown.filter(({ wonBy }) => wonBy.includes(playerIds[0] ?? '')).length, 'LEAK CHECK: points from a round not yet shown');
      }
    }
  }
}

/** A reaction says who sent which of the configured emoji, and nothing else. */
function checkReactions(records: ClientRecord[]): void {
  for (const { client } of records) {
    for (const { event, payload } of client.messages) {
      if (event !== 'reaction') continue;
      const reaction = reactionSchema.parse(payload);
      assert.deepEqual(Object.keys(payload as object).sort(), ['emoji', 'playerId'], 'LEAK CHECK: a reaction with another field');
      assert.ok(configuredReactions.emoji.includes(reaction.emoji), 'a reaction that is not in the list');
    }
  }
}

/**
 * Nothing in a message comes near a million here or has decimals, so such a number
 * was made from ratings. Only the final scores may be that big: each player's, and in a
 * Team duel each team's.
 */
function checkNumbers(value: unknown, path = ''): void {
  if (typeof value === 'number') {
    const isFinalScore = /^(\.data\.state)?\.results\.(ranking|teams)\.\d+\.score$/.test(path);
    const isNormal = Number.isInteger(value) && value < 1_000_000;
    assert.ok(isNormal || isFinalScore, `LEAK CHECK: "${path}" holds a number made from ratings`);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) checkNumbers(item, `${path}.${key}`);
  }
}

/** Each token may appear once: in the create or join reply, to its own player. */
function checkTokens(records: ClientRecord[], packets: Packet[]): void {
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
