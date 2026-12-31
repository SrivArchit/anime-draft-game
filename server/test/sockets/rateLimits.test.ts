// The real limits, with real clients and a clock that only the test moves.

import assert from 'node:assert/strict';
import { limits, timing } from '../../src/config/game.ts';
import { addressLimitMessage, matchLimitMessage } from '../../src/sockets/outgoing.ts';
import { codeOf, countMessages, done, enter, firstOf, makeRoom, playAllPicks, since, waitFor, type Player } from './players.ts';
import { socketTest, type Client, type World } from './socketTest.ts';

const { eventsPerConnection, roomsPerAddress, joinsPerAddress, connectionsPerAddress, openPerAddress, matchesPerAddress } = limits;
const loopback = '127.0.0.1, ::1'; // where the tests connect from

/** Waits a second, so that every connection may send 10 events again. */
const rest = (world: World) => world.clock.advance(eventsPerConnection.perMs);

/** Uses up the events that this connection may send in this second. */
async function useUpEvents(world: World, client: Client): Promise<void> {
  rest(world);
  for (let sent = 0; sent < eventsPerConnection.max; sent += 1) {
    assert.equal(codeOf(await client.ask('start_game', { wrong: true })), 'INVALID_PAYLOAD');
  }
}

/** Tries to join a room that does not exist, slowly enough for the limit on events. */
async function tryToJoin(world: World, client: Client, times: number): Promise<void> {
  for (let tries = 0; tries < times; tries += 1) {
    if (tries % 5 === 0) rest(world);
    assert.equal(codeOf(await client.ask('join_room', { roomCode: 'ZZZZZZ', username: 'Guest' })), 'ROOM_NOT_FOUND');
  }
}

const versionOf = (world: World, { session }: Player) => world.server.rooms.findRoom(session.roomCode)?.version;

// --- Events per connection ----------------------------------------------------

socketTest('a connection may send 10 events a second', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin');
  rest(world);
  for (let sent = 0; sent < 10; sent += 1) assert.deepEqual(await host.client.ask('request_sync'), done);
  assert.equal(codeOf(await host.client.ask('request_sync')), 'RATE_LIMITED');
  assert.deepEqual(await firstOf(guests).client.ask('request_sync'), done, 'every connection has its own count');

  world.clock.advance(999);
  assert.equal(codeOf(await host.client.ask('request_sync')), 'RATE_LIMITED');
  world.clock.advance(1);
  assert.deepEqual(await host.client.ask('request_sync'), done);
}, { limits });

socketTest('a blocked pick and a blocked Leave change nothing', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin');
  const guest = firstOf(guests);
  await host.client.ask('start_game');
  await useUpEvents(world, host.client);
  await guest.client.flush();
  const version = versionOf(world, host);
  const start = countMessages(guest.client);

  const pick = { turnId: 1, attributeKey: 'speed' };
  assert.equal(codeOf(await host.client.ask('select_attribute', pick)), 'RATE_LIMITED');
  assert.equal(codeOf(await host.client.ask('leave_room')), 'RATE_LIMITED');

  // No disconnect, no countdown, no forfeit, and the turn keeps its clock.
  assert.equal(host.client.isConnected(), true);
  assert.equal(versionOf(world, host), version);
  const match = world.server.rooms.findRoom(host.session.roomCode)?.match;
  assert.deepEqual([match?.turn?.turnId, match?.selections.length], [1, 0]);
  for (const player of match?.players ?? []) {
    assert.deepEqual([player.status, player.connection, player.graceEndsAt], ['active', 'connected', null]);
  }
  assert.equal(world.clock.pending().length, 1, 'only the timer of the turn');
  await guest.client.flush();
  assert.deepEqual(since(guest.client, start).filter(({ event }) => event !== null), []);

  // A second later, the same pick counts.
  rest(world);
  assert.deepEqual(await host.client.ask('select_attribute', pick), done);
}, { limits });

socketTest('Play again and Start rematch count towards the same limit, and a blocked one changes nothing', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin');
  const guest = firstOf(guests);
  await host.client.ask('start_game');
  // Rin leaves, so Archit wins by walkover and the results page opens.
  assert.deepEqual(await guest.client.ask('leave_room'), done);
  const room = world.server.rooms.findRoom(host.session.roomCode);
  assert.equal(room?.match?.status, 'finished');

  await useUpEvents(world, host.client);
  const version = versionOf(world, host);
  assert.equal(codeOf(await host.client.ask('set_rematch_ready', { ready: true })), 'RATE_LIMITED');
  assert.equal(codeOf(await host.client.ask('start_rematch')), 'RATE_LIMITED');
  assert.equal(versionOf(world, host), version);
  assert.deepEqual(room?.rematch?.readyIds, []);

  rest(world);
  assert.deepEqual(await host.client.ask('set_rematch_ready', { ready: true }), done);
  assert.deepEqual(room?.rematch?.readyIds, [host.session.playerId]);
}, { limits });

socketTest('a vote counts towards the same limit, and a blocked one changes nothing', async (world) => {
  const { host, players } = await makeRoom(world, 'Archit', 'Rin');
  await host.client.ask('start_game');
  await playAllPicks(world, players, { beforeEach: () => rest(world) });
  const room = world.server.rooms.findRoom(host.session.roomCode);
  assert.equal(room?.vote?.endedAt, null);

  await useUpEvents(world, host.client);
  const version = versionOf(world, host);
  const vote = () => host.client.ask('cast_vote', { choiceId: host.session.playerId });
  assert.equal(codeOf(await vote()), 'RATE_LIMITED');
  assert.equal(versionOf(world, host), version);
  assert.deepEqual(room?.vote?.ballots, []);

  rest(world);
  assert.deepEqual(await vote(), done);
  assert.deepEqual(room?.vote?.ballots, [{ voterId: host.session.playerId, choiceId: host.session.playerId }]);
}, { limits });

socketTest('a player who keeps sending too much stays connected, and their turn ends as usual', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin');
  await host.client.ask('start_game');
  for (let second = 0; second < 12; second += 1) {
    await useUpEvents(world, host.client);
    assert.equal(codeOf(await host.client.ask('leave_room')), 'RATE_LIMITED');
  }
  world.clock.advance(15_000 + timing.turnBufferMs - 12_000);
  const match = world.server.rooms.findRoom(host.session.roomCode)?.match;
  assert.deepEqual(match?.selections.map(({ source }) => source), ['auto']);
  assert.ok(match?.players.every(({ status, connection }) => status === 'active' && connection === 'connected'));
  assert.equal(guests.length, 1);
}, { limits });

// --- Rooms and joins per address ----------------------------------------------

socketTest('an address may open 20 rooms in 10 minutes', async (world) => {
  const client = await world.connect();
  const startedAt = world.clock.now + eventsPerConnection.perMs;
  for (let rooms = 0; rooms < roomsPerAddress.max; rooms += 1) {
    if (rooms % 4 === 0) rest(world);
    await enter(client, 'create_room', { username: 'Archit' });
    assert.deepEqual(await client.ask('leave_room'), done);
  }

  // Another connection from the same address is blocked too.
  const other = await world.connect();
  const reply = await other.ask('create_room', { username: 'Rin' });
  assert.deepEqual(reply.error, { code: 'RATE_LIMITED', message: addressLimitMessage });
  world.clock.now = startedAt + roomsPerAddress.perMs - 1;
  assert.equal(codeOf(await other.ask('create_room', { username: 'Rin' })), 'RATE_LIMITED');
  world.clock.now += 1;
  await enter(other, 'create_room', { username: 'Rin' });
}, { limits });

socketTest('an address may try to join 30 times a minute', async (world) => {
  const { host, roomCode } = await makeRoom(world, 'Archit');
  const client = await world.connect();
  await tryToJoin(world, client, joinsPerAddress.max);

  // Now even the right code is refused, and nobody takes a seat.
  const late = await world.connect();
  const reply = await late.ask('join_room', { roomCode, username: 'Rin' });
  assert.deepEqual(reply.error, { code: 'RATE_LIMITED', message: addressLimitMessage });
  assert.equal(world.server.rooms.findRoom(roomCode)?.players.length, 1);
  assert.equal(host.client.isConnected(), true);

  world.clock.advance(joinsPerAddress.perMs);
  await enter(late, 'join_room', { roomCode, username: 'Rin' });
}, { limits });

socketTest('a typing mistake or a join from inside a room uses up no join attempt', async (world) => {
  const { host, roomCode } = await makeRoom(world, 'Archit');
  const client = await world.connect();
  for (let tries = 0; tries < 2 * joinsPerAddress.max; tries += 1) {
    if (tries % 10 === 0) rest(world);
    assert.equal(codeOf(await client.ask('join_room', { roomCode: 'no', username: 'Rin' })), 'INVALID_PAYLOAD');
    assert.equal(codeOf(await host.client.ask('join_room', { roomCode, username: 'Rin' })), 'ALREADY_IN_ROOM');
  }
  await tryToJoin(world, client, joinsPerAddress.max);
}, { limits });

socketTest('reconnecting never uses up a join attempt, whether it works or not', async (world) => {
  const { host } = await makeRoom(world, 'Archit');
  const connectAll = (session: object) =>
    Promise.all(Array.from({ length: joinsPerAddress.max + 1 }, () => world.connect(session)));

  for (const back of await connectAll(host.session)) {
    await back.flush();
    assert.equal(back.states().length, 1);
  }
  for (const stranger of await connectAll({ ...host.session, roomCode: 'ZZZZZZ' })) {
    await stranger.flush();
    assert.deepEqual(stranger.endings(), [{ reason: 'INVALID_SESSION' }]);
  }
  await tryToJoin(world, await world.connect(), joinsPerAddress.max);
}, { limits });

// --- Connections and matches per address --------------------------------------

socketTest('an address may have 100 connections open, and a closed one makes room', async (world) => {
  // In groups, because this computer refuses a hundred at the same instant.
  const clients: Client[] = [];
  while (clients.length < openPerAddress) clients.push(...(await Promise.all(Array.from({ length: 20 }, () => world.connect()))));
  await assert.rejects(world.connect(), 'the next one is refused');
  assert.ok(clients.every((client) => client.isConnected()), 'the others stay');

  await firstOf(clients).disconnect();
  await waitFor(async () => world.server.io.engine.clientsCount < openPerAddress);
  await world.connect();
  await assert.rejects(world.connect());
}, { limits });

socketTest('an address may open 200 connections a minute', async (world) => {
  for (let opened = 0; opened < connectionsPerAddress.max; opened += 1) await (await world.connect()).disconnect();
  await assert.rejects(world.connect());
  world.clock.now += connectionsPerAddress.perMs;
  await world.connect();
}, { limits });

socketTest('an address may start 200 matches an hour, rematches included, and a refused start doesn’t count', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin');
  const guest = firstOf(guests);
  rest(world);
  // Only the host may start, so these never start and never count.
  for (let tries = 0; tries < 5; tries += 1) assert.equal(codeOf(await guest.client.ask('start_game')), 'NOT_HOST');

  assert.deepEqual(await host.client.ask('start_game'), done);
  await playAllPicks(world, [host, guest], { beforeEach: () => rest(world) });
  world.clock.advance(timing.voteMs);
  rest(world);
  for (const { client } of [host, guest]) assert.deepEqual(await client.ask('set_rematch_ready', { ready: true }), done);
  assert.deepEqual(await host.client.ask('start_rematch'), done);

  // This test has a limit of 3, so one more may start.
  const other = await makeRoom(world, 'Sora', 'Mio');
  assert.deepEqual(await other.host.client.ask('start_game'), done);
  const last = await makeRoom(world, 'Kai', 'Yui');
  const reply = await last.host.client.ask('start_game');
  assert.deepEqual(reply.error, { code: 'RATE_LIMITED', message: matchLimitMessage });
  assert.equal(world.server.rooms.findRoom(last.host.session.roomCode)?.match ?? null, null);

  world.clock.now += matchesPerAddress.perMs;
  assert.deepEqual(await last.host.client.ask('start_game'), done);
}, { limits: { ...limits, matchesPerAddress: { max: 3, perMs: 3_600_000 } } });

// --- Behind a proxy -----------------------------------------------------------

/** Uses up every join attempt of one address. */
async function useUpJoins(world: World, forwardedFor: string): Promise<void> {
  const client = await world.connect({}, { 'x-forwarded-for': forwardedFor });
  await tryToJoin(world, client, joinsPerAddress.max);
  assert.equal(codeOf(await client.ask('join_room', { roomCode: 'ZZZZZZ', username: 'Guest' })), 'RATE_LIMITED');
}

/** Says what a first join attempt from this address gets. */
async function joinFrom(world: World, forwardedFor: string) {
  const client = await world.connect({}, { 'x-forwarded-for': forwardedFor });
  return codeOf(await client.ask('join_room', { roomCode: 'ZZZZZZ', username: 'Guest' }));
}

socketTest('players behind the trusted proxy get separate counters', async (world) => {
  await useUpJoins(world, '203.0.113.5');
  assert.equal(await joinFrom(world, '203.0.113.5'), 'RATE_LIMITED');
  assert.equal(await joinFrom(world, '203.0.113.6'), 'ROOM_NOT_FOUND');
  // Writing another address in front of the real one doesn't help.
  assert.equal(await joinFrom(world, '198.51.100.9, 203.0.113.5'), 'RATE_LIMITED');
}, { limits, trustedProxy: loopback });

socketTest('two players in the ::ffff: form behind the proxy get separate counters', async (world) => {
  await useUpJoins(world, '::ffff:203.0.113.5');
  assert.equal(await joinFrom(world, '::ffff:203.0.113.6'), 'ROOM_NOT_FOUND');
  assert.equal(await joinFrom(world, '203.0.113.5'), 'RATE_LIMITED', 'the plain form is the same player');
}, { limits, trustedProxy: loopback });

for (const { name, trustedProxy } of [
  { name: 'without the setting', trustedProxy: undefined },
  { name: 'from a connection that is not the proxy', trustedProxy: '10.0.0.0/8' },
]) {
  socketTest(`a forged address is ignored ${name}`, async (world) => {
    await useUpJoins(world, '203.0.113.5');
    assert.equal(await joinFrom(world, '203.0.113.6'), 'RATE_LIMITED');

    // Without the setting, one warning says why, and it holds no address.
    assert.equal(world.warnings.length, trustedProxy ? 0 : 1);
    assert.ok(world.warnings.every((text) => text.includes('TRUSTED_PROXY') && !text.includes('203.0.113')));
  }, { limits, trustedProxy });
}

socketTest('an unreadable address from the proxy gives one warning, without the address', async (world) => {
  assert.equal(await joinFrom(world, '203.0.113.5'), 'ROOM_NOT_FOUND');
  assert.deepEqual(world.warnings, []);
  for (const header of ['203.0.113.5:8080', '203.0.113.6:8081', 'nonsense']) {
    assert.equal(await joinFrom(world, header), 'ROOM_NOT_FOUND');
  }
  assert.equal(world.warnings.length, 1);
  assert.match(firstOf(world.warnings), /can't be read/);
  assert.doesNotMatch(firstOf(world.warnings), /\d|nonsense/);
}, { limits, trustedProxy: loopback });

// --- Memory -------------------------------------------------------------------

socketTest('the counters of every address are deleted when they end', async (world) => {
  const count = 12;
  const clients: Client[] = [];
  for (let index = 0; index < count; index += 1) {
    const client = await world.connect({}, { 'x-forwarded-for': `203.0.113.${index}` });
    assert.equal(codeOf(await client.ask('join_room', { roomCode: 'ZZZZZZ', username: 'Guest' })), 'ROOM_NOT_FOUND');
    await enter(client, 'create_room', { username: 'Host' });
    clients.push(client);
  }
  // Joins, new rooms, new connections and open ones.
  assert.equal(world.server.countAddresses(), 4 * count);
  for (const client of clients) await client.disconnect();
  await waitFor(async () => world.server.io.engine.clientsCount === 0);
  assert.equal(world.server.countAddresses(), 3 * count, 'nobody has a connection open');
  world.clock.now += joinsPerAddress.perMs;
  world.server.cleanUp();
  assert.equal(world.server.countAddresses(), count, 'the counters for new rooms run for 10 minutes');
  world.clock.now += roomsPerAddress.perMs;
  world.server.cleanUp();
  assert.equal(world.server.countAddresses(), 0);
}, { limits, trustedProxy: loopback });
