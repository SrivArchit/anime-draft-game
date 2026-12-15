import type { RoomState, Session } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { roomTimes, timing } from '../../src/config/game.ts';
import { buildRoomState } from '../../src/rooms/publicView.ts';
import { attributes, catalogue, socketTest, type Client, type Reply, type World } from './socketTest.ts';

// --- Helpers ------------------------------------------------------------------

const done = { ok: true, data: {} };
const codeOf = (reply: Reply) => reply.error?.code;

type Player = { client: Client; session: Session; state: RoomState };

async function enter(client: Client, event: string, payload: object): Promise<Player> {
  const reply = await client.ask(event, payload);
  const { session, state } = reply.data ?? {};
  assert.ok(session && state, `expected to get into the room, but got ${codeOf(reply)}`);
  return { client, session, state };
}

async function makeRoom({ connect }: World, hostName: string, ...guestNames: string[]) {
  const host = await enter(await connect(), 'create_room', { username: hostName });
  const { roomCode } = host.session;
  const guests: Player[] = [];
  for (const username of guestNames) {
    guests.push(await enter(await connect(), 'join_room', { roomCode, username }));
  }
  return { host, guests, roomCode, players: [host, ...guests] };
}

function firstOf<T>(items: T[]): T {
  const [item] = items;
  assert.ok(item !== undefined);
  return item;
}

function lastState({ client }: Player): RoomState {
  const state = client.states().at(-1);
  assert.ok(state, 'expected a room_state');
  return state;
}

/** For looking only at the messages that arrive after a certain moment. */
const countMessages = (client: Client) => client.messages.length;
const since = (client: Client, start: number) => client.messages.slice(start);

// --- A whole match ------------------------------------------------------------

socketTest('a match can be played to the end, and the results contain no private numbers', async (world) => {
  const { host, players, roomCode } = await makeRoom(world, 'Archit', 'Rin', 'Sora');
  assert.deepEqual(await host.client.ask('update_lobby_settings', { turnSeconds: 20 }), done);
  assert.deepEqual(await host.client.ask('start_game'), done);
  await host.client.flush();

  const picks: { playerId: string; slug: string; key: string }[] = [];
  while (lastState(host).turn) {
    const { turn } = lastState(host);
    assert.ok(turn);
    assert.equal(turn.remainingMs, 20_000); // the clock stands still, and the buffer is hidden
    const player = players.find(({ session }) => session.playerId === turn.playerId);
    const key = firstOf(turn.availableAttributes);
    const reply = await player?.client.ask('select_attribute', { turnId: turn.turnId, attributeKey: key });
    assert.deepEqual(reply, done);
    picks.push({ playerId: turn.playerId, slug: turn.character.characterId, key });
    await host.client.flush();
  }

  assert.equal(picks.length, 3 * attributes.length);
  const state = lastState(host);
  assert.equal(state.status, 'finished');
  assert.equal(state.roomCode, roomCode);
  assert.equal(state.results?.endReason, 'completed');

  // The scores are made from the unusual ratings and weights. The leak check
  // then proves that score is the only number made from them.
  for (const { playerId, score } of state.results?.ranking ?? []) {
    let expected = 0;
    for (const pick of picks.filter((candidate) => candidate.playerId === playerId)) {
      const rating = catalogue.characters.find(({ slug }) => slug === pick.slug)?.ratings[pick.key] ?? NaN;
      expected += rating * (attributes.find(({ key }) => key === pick.key)?.weight ?? NaN);
    }
    assert.equal(score, expected);
    assert.ok(expected > 1_000_000);
  }

  for (const player of players) {
    await player.client.flush();
    assert.deepEqual(lastState(player), state);
  }
});

// --- Requests at the same moment ----------------------------------------------

socketTest('two fast clicks on Start make one match', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin');
  const guest = firstOf(guests);
  const start = countMessages(guest.client);
  const replies = await Promise.all([host.client.ask('start_game'), host.client.ask('start_game')]);
  assert.deepEqual(replies[0], done);
  assert.equal(codeOf(replies[1] as Reply), 'GAME_ALREADY_STARTED');

  await guest.client.flush();
  const states = since(guest.client, start).filter(({ event }) => event === 'room_state');
  assert.equal(states.length, 1);
  assert.equal(lastState(guest).turn?.turnId, 1);
});

socketTest('two players cannot take the last seat together', async (world) => {
  const { host, roomCode } = await makeRoom(world, 'Archit');
  await host.client.ask('update_lobby_settings', { maxPlayers: 2 });
  const [rin, sora] = [await world.connect(), await world.connect()];
  const replies = await Promise.all([
    rin.ask('join_room', { roomCode, username: 'Rin' }),
    sora.ask('join_room', { roomCode, username: 'Sora' }),
  ]);
  assert.deepEqual(replies.map(({ ok }) => ok).sort(), [false, true]);
  assert.equal(codeOf(replies.find(({ ok }) => !ok) as Reply), 'ROOM_FULL');
  await host.client.flush();
  assert.equal(lastState(host).players.length, 2);
});

socketTest('the same username cannot join twice, even at the same moment', async (world) => {
  const { host, roomCode } = await makeRoom(world, 'Archit');
  const copy = await world.connect();
  for (const username of ['Archit', 'ARCHIT', `Archit${String.fromCodePoint(0x200b)}`]) {
    assert.equal(codeOf(await copy.ask('join_room', { roomCode, username })), 'USERNAME_TAKEN');
  }

  const clients = [await world.connect(), await world.connect()];
  const replies = await Promise.all(clients.map((client) => client.ask('join_room', { roomCode, username: 'Rin' })));
  assert.deepEqual(replies.map(({ ok }) => ok).sort(), [false, true]);
  assert.equal(codeOf(replies.find(({ ok }) => !ok) as Reply), 'USERNAME_TAKEN');
  await host.client.flush();
  assert.deepEqual(lastState(host).players.map(({ username }) => username), ['Archit', 'Rin']);
});

socketTest('a player who is not the host cannot change settings or start', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin');
  const guest = firstOf(guests);
  await host.client.flush();
  const start = countMessages(host.client);
  assert.equal(codeOf(await guest.client.ask('update_lobby_settings', { turnSeconds: 10 })), 'NOT_HOST');
  assert.equal(codeOf(await guest.client.ask('start_game')), 'NOT_HOST');

  await host.client.flush();
  const events = since(host.client, start).filter(({ event }) => event !== null);
  assert.deepEqual(events, []);
});

socketTest('the reply comes before any room_state, and a new player misses no update after joining', async (world) => {
  const { host, roomCode } = await makeRoom(world, 'Archit');
  const rin = await world.connect();

  // Everything is sent without waiting, so that updates happen right around the join.
  const changes = [10, 15, 20, 10, 15, 20].map((turnSeconds) => ({ turnSeconds }));
  const before = changes.slice(0, 2).map((change) => host.client.ask('update_lobby_settings', change));
  const joining = enter(rin, 'join_room', { roomCode, username: 'Rin' });
  const after = changes.slice(2).map((change) => host.client.ask('update_lobby_settings', change));
  const joined = await joining;
  const last = host.client.ask('update_lobby_settings', { turnSeconds: 10 });
  for (const reply of await Promise.all([...before, ...after, last])) assert.deepEqual(reply, done);
  await rin.flush();
  await host.client.flush();

  assert.equal(rin.messages[0]?.event, null, 'the first message must be the reply');
  const versions = [joined.state.version, ...rin.states().map(({ version }) => version)];
  const finalVersion = lastState(host).version;
  const expected = Array.from({ length: finalVersion - joined.state.version + 1 }, (_, i) => joined.state.version + i);
  assert.deepEqual(versions, expected, 'a version was missed, repeated or out of order');
  assert.ok(versions.length >= 2, 'expected at least one update after joining');
  assert.equal(joined.state.players.length, 2);
});

// --- Keeping rooms apart ------------------------------------------------------

socketTest('one room never receives another room\'s messages', async (world) => {
  const one = await makeRoom(world, 'Archit', 'Rin');
  const two = await makeRoom(world, 'Kai', 'Sora');
  for (const { client } of two.players) await client.flush();
  const starts = two.players.map(({ client }) => countMessages(client));

  // Every kind of announcement happens in the first room.
  await one.host.client.ask('update_lobby_settings', { turnSeconds: 10 });
  const guest = await enter(await world.connect(), 'join_room', { roomCode: one.roomCode, username: 'Yui' });
  await one.host.client.ask('start_game');
  await one.host.client.ask('select_attribute', { turnId: 1, attributeKey: 'speed' });
  await guest.client.ask('leave_room');
  await one.host.client.ask('leave_room');

  for (const [index, { client }] of two.players.entries()) {
    await client.flush();
    const events = since(client, starts[index] ?? 0).filter(({ event }) => event !== null);
    assert.deepEqual(events, [], 'the second room heard something from the first');
  }
  for (const state of two.players.flatMap(({ client }) => client.states())) assert.equal(state.roomCode, two.roomCode);
});

for (const event of ['create_room', 'join_room']) {
  socketTest(`after leaving room A, ${event} for room B brings nothing more from A`, async (world) => {
    const roomA = await makeRoom(world, 'Archit', 'Rin', 'Sora');
    const roomB = await makeRoom(world, 'Kai');
    const { client } = firstOf(roomA.guests);

    await client.flush();
    const start = countMessages(client);
    assert.deepEqual(await client.ask('leave_room'), done);
    const payload = event === 'join_room' ? { roomCode: roomB.roomCode, username: 'Rin' } : { username: 'Rin' };
    const moved = await enter(client, event, payload);
    assert.notEqual(moved.session.roomCode, roomA.roomCode);

    await roomA.host.client.ask('update_lobby_settings', { turnSeconds: 10 });
    await roomA.host.client.ask('start_game');
    await roomA.host.client.ask('select_attribute', { turnId: 1, attributeKey: 'speed' });
    await roomA.host.client.ask('leave_room');
    await client.flush();

    // Not even the news of their own leaving.
    const fromRooms = since(client, start).filter(({ event: name }) => name !== null);
    assert.deepEqual(fromRooms, []);

    // The connection is really in room B: it hears what happens there.
    const actor = event === 'join_room' ? roomB.host.client : client;
    assert.deepEqual(await actor.ask('update_lobby_settings', { turnSeconds: 20 }), done);
    await client.flush();
    assert.equal(lastState(moved).roomCode, moved.session.roomCode);
  });
}

// --- Leaving, dropping and closing --------------------------------------------

socketTest('a dropped connection has 10 seconds before it costs a seat or a match', async (world) => {
  const { host, guests, roomCode } = await makeRoom(world, 'Archit', 'Rin', 'Sora');
  const [rin, sora] = guests;
  assert.ok(rin && sora);
  const connectionOf = async (player: Player, seat: number) => (await sync(player)).players[seat]?.connection;

  // In the lobby, the seat and the name are kept for 10 seconds.
  await rin.client.disconnect();
  await waitFor(async () => (await connectionOf(host, 1)) === 'reconnecting');
  const tooSoon = await (await world.connect()).ask('join_room', { roomCode, username: 'Rin' });
  assert.equal(codeOf(tooSoon), 'USERNAME_TAKEN');
  world.clock.advance(timing.graceMs);
  assert.deepEqual((await sync(host)).players.map(({ username }) => username), ['Archit', 'Sora']);
  const back = await enter(await world.connect(), 'join_room', { roomCode, username: 'Rin' });

  // In a match, the turn waits for 10 seconds. Then they forfeit.
  await host.client.ask('start_game');
  await host.client.disconnect();
  await waitFor(async () => (await connectionOf(sora, 0)) === 'reconnecting');
  assert.equal(lastState(sora).turn?.paused, true);
  world.clock.advance(timing.graceMs);
  const state = await sync(sora);
  assert.equal(state.players[0]?.status, 'forfeited');
  assert.equal(state.hostId, sora.session.playerId);
  assert.equal(state.turn?.playerId, sora.session.playerId);

  // The last player left wins.
  await back.client.disconnect();
  await waitFor(async () => (await connectionOf(sora, 2)) === 'reconnecting');
  world.clock.advance(timing.graceMs);
  assert.equal((await sync(sora)).results?.endReason, 'walkover');
  assert.deepEqual(lastState(sora).results?.winnerIds, [sora.session.playerId]);
});

socketTest('when a turn times out, everyone sees the pick the server made', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin');
  const guest = firstOf(guests);
  await host.client.ask('start_game');
  world.clock.advance(15_000 + timing.turnBufferMs);
  await guest.client.flush();
  const pick = firstOf(lastState(guest).selections);
  assert.equal(pick.source, 'auto');
  assert.deepEqual(guest.client.notices().at(-1), {
    type: 'auto_picked',
    playerId: host.session.playerId,
    attributeKey: pick.attributeKey,
  });
});

socketTest('an idle lobby closes, and its players can enter another room', async (world) => {
  const { host, guests, roomCode } = await makeRoom(world, 'Archit', 'Rin');
  const guest = firstOf(guests);
  world.clock.now += roomTimes.idleLobbyMs;
  world.server.rooms.closeExpiredRooms();
  for (const { client } of [host, guest]) {
    await client.flush();
    assert.deepEqual(client.endings(), [{ reason: 'ROOM_CLOSED' }]);
    assert.equal(codeOf(await client.ask('request_sync')), 'NOT_IN_ROOM');
  }
  assert.equal(codeOf(await guest.client.ask('join_room', { roomCode, username: 'Rin' })), 'ROOM_NOT_FOUND');
  await enter(guest.client, 'create_room', { username: 'Rin' });
});

socketTest('request_sync answers only the player who asked', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin');
  const guest = firstOf(guests);
  await host.client.flush();
  const start = countMessages(host.client);
  assert.deepEqual(await guest.client.ask('request_sync'), done);
  assert.equal(lastState(guest).version, guest.state.version);
  await host.client.flush();
  assert.deepEqual(since(host.client, start).filter(({ event }) => event !== null), []);
});

socketTest('a connection can be in one room, and needs one for the other events', async (world) => {
  const { host, roomCode } = await makeRoom(world, 'Archit');
  assert.equal(codeOf(await host.client.ask('create_room', { username: 'Rin' })), 'ALREADY_IN_ROOM');
  assert.equal(codeOf(await host.client.ask('join_room', { roomCode, username: 'Rin' })), 'ALREADY_IN_ROOM');

  const stranger = await world.connect();
  for (const event of ['start_game', 'leave_room', 'request_sync']) {
    assert.equal(codeOf(await stranger.ask(event)), 'NOT_IN_ROOM');
  }
});

// --- When something goes wrong ------------------------------------------------

socketTest('broken requests are refused, and the server keeps running', async (world) => {
  const { host } = await makeRoom(world, 'Archit');
  const stranger = await world.connect();
  for (const payload of [null, 'text', 42, [], { username: { $ne: null } }, { username: 'Rin', extra: 1 }]) {
    assert.equal(codeOf(await stranger.ask('create_room', payload)), 'INVALID_PAYLOAD', JSON.stringify(payload));
  }
  stranger.sendRaw('create_room');
  stranger.sendRaw('create_room', { username: 'Rin' }); // no way to reply
  stranger.sendRaw('create_room', null, null, null);
  stranger.sendRaw('no_such_event', { username: 'Rin' });

  assert.equal(codeOf(await stranger.ask('request_sync')), 'NOT_IN_ROOM');
  assert.deepEqual(await host.client.ask('request_sync'), done);
});

socketTest('an error inside a handler gives SERVER_ERROR, and the server keeps running', async (world) => {
  const { host } = await makeRoom(world, 'Archit', 'Rin', 'Yui');
  world.breakNextRandomNumber(); // choosing the first character now fails
  assert.equal(codeOf(await host.client.ask('start_game')), 'SERVER_ERROR');
  assert.equal(world.errors.length, 1);
  assert.match(world.errors.splice(0)[0] ?? '', /^start_game failed\..*broken on purpose/s);

  // The match never began, so the lobby is still fine.
  assert.deepEqual(await host.client.ask('start_game'), done);
});

socketTest('if no free room code is found, create_room gives SERVER_ERROR', async (world) => {
  world.repeatRandomNumbers();
  const { host } = await makeRoom(world, 'Archit');
  const rin = await world.connect();
  assert.equal(codeOf(await rin.ask('create_room', { username: 'Rin' })), 'SERVER_ERROR');
  assert.match(world.errors.splice(0)[0] ?? '', /^create_room failed\..*No free room code/s);
  assert.deepEqual(await host.client.ask('request_sync'), done);
});

socketTest('an error in the middle of a match closes that room, and other rooms play on', async (world) => {
  const { host, players } = await makeRoom(world, 'Archit', 'Rin', 'Yui');
  const other = await makeRoom(world, 'Kai', 'Sora');
  await host.client.ask('start_game');
  await other.host.client.ask('start_game');

  world.breakNextRandomNumber(); // the pick is recorded, but the next turn can't begin
  const reply = await host.client.ask('select_attribute', { turnId: 1, attributeKey: 'speed' });
  assert.equal(codeOf(reply), 'SERVER_ERROR');
  assert.equal(world.errors.length, 1);
  assert.match(world.errors.splice(0)[0] ?? '', /^A pick failed\..*broken on purpose/s);
  for (const { client } of players) {
    await client.flush();
    assert.deepEqual(client.endings(), [{ reason: 'ROOM_CLOSED' }]);
  }
  await enter(host.client, 'create_room', { username: 'Archit' });

  const pick = { turnId: 1, attributeKey: 'speed' };
  assert.deepEqual(await other.host.client.ask('select_attribute', pick), done);
  for (const { client } of other.players) assert.deepEqual(client.endings(), []);
});

// A view with a bug: it copies a rating into the rooms of players called "Leaky".
const secretRating = 918_273_001;
const leakyView: typeof buildRoomState = (room, ...rest) => {
  const state = buildRoomState(room, ...rest);
  const isLeaky = room.players.some(({ username }) => username.startsWith('Leaky'));
  const [player] = state.players;
  if (isLeaky && player) Object.assign(player, { rating: secretRating });
  return state;
};

socketTest(
  'a room_state with a private field is not sent, and other rooms play on',
  async (world) => {
    const { host, guests, roomCode } = await makeRoom(world, 'Archit', 'Rin');
    const other = await makeRoom(world, 'Kai', 'Sora');
    await host.client.flush();
    const start = countMessages(host.client);

    // Joining turns the bug on. The joiner gets an error and is removed, so it turns off again.
    const leaky = await world.connect();
    assert.equal(codeOf(await leaky.ask('join_room', { roomCode, username: 'Leaky' })), 'SERVER_ERROR');
    const problem = 'was not sent. Problem at:';
    assert.deepEqual(world.errors.splice(0), [
      `room_state ${problem} players.0.rating`,
      `The reply with a new session ${problem} data.state.players.0.rating`,
    ]);

    // The name and seat are free. The room got the next good state, and never the bad one.
    await host.client.flush();
    const states = since(host.client, start).filter(({ event }) => event === 'room_state');
    assert.equal(states.length, 1);
    assert.deepEqual(lastState(host).players.map(({ username }) => username), ['Archit', 'Rin']);
    await enter(await world.connect(), 'join_room', { roomCode, username: 'Sora' });

    // Creating a room fails in the same way, and leaves no room behind.
    assert.equal(codeOf(await leaky.ask('create_room', { username: 'Leaky' })), 'SERVER_ERROR');
    assert.equal(world.errors.splice(0).length, 1);
    await enter(leaky, 'create_room', { username: 'Fixed' });

    assert.deepEqual(await other.host.client.ask('start_game'), done);
    assert.deepEqual(await firstOf(guests).client.ask('request_sync'), done);
  },
  { buildState: leakyView },
);

// --- Waiting ------------------------------------------------------------------

async function sync(player: Player): Promise<RoomState> {
  assert.deepEqual(await player.client.ask('request_sync'), done);
  return lastState(player);
}

/** The server notices a closed connection a moment later, so this asks again until it has. */
async function waitFor(isReady: () => Promise<boolean>): Promise<void> {
  const giveUpAt = Date.now() + 3_000;
  while (!(await isReady())) {
    assert.ok(Date.now() < giveUpAt, 'waited too long');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
