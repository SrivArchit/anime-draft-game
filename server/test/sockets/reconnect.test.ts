import type { RoomState, Session } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributes, timing } from '../../src/config/game.ts';
import { hashToken, makeToken, tokenMatches } from '../../src/rooms/identity.ts';
import { buildRoomState } from '../../src/rooms/publicView.ts';
import { codeOf, countMessages, done, enter, firstOf, lastState, makeRoom, since, sync, waitFor, type Player } from './players.ts';
import { socketTest, type Client, type World } from './socketTest.ts';

const { graceMs } = timing;

/** What everyone would see now, read straight from the server so that no message is sent. */
function viewOf(world: World, roomCode: string): RoomState {
  const room = world.server.rooms.findRoom(roomCode);
  assert.ok(room, 'expected the room to be open');
  return buildRoomState(room, [], world.clock.now);
}

const playerIn = (world: World, { roomCode, playerId }: Session) =>
  viewOf(world, roomCode).players.find((player) => player.playerId === playerId);

/** Closes a player's connection and waits until the server has noticed. */
async function drop(world: World, { client, session }: Player): Promise<void> {
  await client.disconnect();
  await waitFor(async () => playerIn(world, session)?.connection !== 'connected');
}

/** Connects with a saved session, as a refreshed page does. */
async function comeBack(world: World, session: Session): Promise<Player> {
  const client = await world.connect(session);
  await client.flush();
  const [state] = client.states();
  assert.ok(state, `expected room_state, but got ${JSON.stringify(client.endings())}`);
  assert.equal(client.messages[0]?.event, 'room_state');
  return { client, session, state };
}

/** Connects with a session that must not work. */
async function failToComeBack(world: World, savedSession: object): Promise<Client> {
  const client = await world.connect(savedSession);
  await client.flush();
  assert.deepEqual(client.states(), []);
  assert.equal(codeOf(await client.ask('request_sync')), 'NOT_IN_ROOM');
  return client;
}

const pickAs = (player: Player, turnId: number, attributeKey: string) =>
  player.client.ask('select_attribute', { turnId, attributeKey });

/** The active player picks their first free attribute, the given number of times. */
async function play(players: Player[], picks: number): Promise<void> {
  for (let pick = 0; pick < picks; pick += 1) {
    const { turn } = await sync(firstOf(players));
    assert.ok(turn);
    const player = players.find(({ session }) => session.playerId === turn.playerId);
    assert.ok(player);
    assert.deepEqual(await pickAs(player, turn.turnId, firstOf(turn.availableAttributes)), done);
  }
}

// --- Tokens -------------------------------------------------------------------

test('a token matches only its own hash', () => {
  const token = makeToken();
  assert.equal(tokenMatches(token, hashToken(token)), true);
  assert.equal(tokenMatches(makeToken(), hashToken(token)), false);
  assert.equal(tokenMatches('', hashToken(token)), false);
});

// --- Refreshing ---------------------------------------------------------------

socketTest('refreshing on your own turn keeps the turn, the character, the picks and the time left', async (world) => {
  const { host, guests, players } = await makeRoom(world, 'Archit', 'Rin');
  await host.client.ask('start_game');
  await play(players, 2); // now it is the host's second turn
  world.clock.advance(4_000);
  const before = await sync(host);
  assert.equal(before.turn?.playerId, host.session.playerId);
  assert.equal(before.turn?.remainingMs, 11_000);

  await drop(world, host);
  world.clock.advance(graceMs - 1); // back at the last moment
  const back = await comeBack(world, host.session);

  assert.deepEqual(back.state.turn, before.turn);
  assert.deepEqual(back.state.selections, before.selections);
  assert.equal(back.state.hostId, before.hostId);
  assert.deepEqual(back.state.players, before.players);

  const guest = firstOf(guests);
  await guest.client.flush();
  assert.deepEqual(guest.client.notices().map(({ type }) => type), ['player_reconnecting', 'player_reconnected']);
  assert.deepEqual(lastState(guest), back.state);
  assert.deepEqual(await pickAs(back, 3, firstOf(back.state.turn?.availableAttributes ?? [])), done);
});

socketTest('refreshing during someone else\'s turn does not stop their clock', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin');
  const guest = firstOf(guests);
  await host.client.ask('start_game');
  const before = await sync(host);

  await drop(world, guest);
  world.clock.advance(3_000);
  const { state } = await comeBack(world, guest.session);
  assert.ok(before.turn && state.turn);
  assert.deepEqual(state.turn, { ...before.turn, remainingMs: before.turn.remainingMs - 3_000 });

  // The countdown is gone: after its 10 seconds, the guest is still playing.
  world.clock.advance(graceMs);
  assert.equal(playerIn(world, guest.session)?.status, 'active');
});

for (const who of ['the active player', 'a waiting player']) {
  socketTest(`${who} who returns after 4 seconds is still playing once the first 10 seconds have passed`, async (world) => {
    const { host, guests, roomCode } = await makeRoom(world, 'Archit', 'Rin');
    const guest = firstOf(guests);
    const [leaver, other] = who === 'the active player' ? [host, guest] : [guest, host];
    await host.client.ask('start_game');

    await drop(world, leaver);
    world.clock.advance(4_000);
    const back = await comeBack(world, leaver.session);
    world.clock.advance(graceMs - 4_000 + 1); // just past the moment they would have forfeited

    assert.equal(viewOf(world, roomCode).status, 'in_progress');
    const player = playerIn(world, leaver.session);
    assert.deepEqual([player?.status, player?.connection, player?.graceRemainingMs], ['active', 'connected', null]);
    await other.client.flush();
    const notices = other.client.notices().map(({ type }) => type);
    assert.deepEqual(notices.filter((type) => type !== 'player_joined'), ['player_reconnecting', 'player_reconnected']);

    // The match goes on as normal, with the same turn.
    assert.deepEqual(await pickAs(leaver === host ? back : host, 1, 'speed'), done);
  });
}

socketTest('refreshing in the lobby keeps the seat, the name and the host role', async (world) => {
  const { host, guests, roomCode } = await makeRoom(world, 'Archit', 'Rin', 'Sora');
  const rin = firstOf(guests);
  const before = viewOf(world, roomCode);

  for (const player of [host, rin]) {
    await drop(world, player);
    world.clock.advance(graceMs - 1);
    const back = await comeBack(world, player.session);
    assert.deepEqual(back.state.players, before.players);
    assert.equal(back.state.hostId, host.session.playerId);

    // The old countdown must not take the seat later.
    world.clock.advance(graceMs);
    assert.deepEqual(viewOf(world, roomCode).players, before.players);
    if (player === host) assert.deepEqual(await back.client.ask('update_lobby_settings', { turnSeconds: 10 }), done);
  }
});

socketTest('refreshing after the match shows the same results', async (world) => {
  const { host, players } = await makeRoom(world, 'Archit', 'Rin');
  await host.client.ask('start_game');
  await play(players, 2 * attributes.length);
  const before = await sync(host);
  assert.equal(before.results?.endReason, 'completed');

  for (const player of players) {
    await drop(world, player);
    world.clock.advance(60_000); // there is no countdown any more
    const { state } = await comeBack(world, player.session);
    assert.deepEqual(state.results, before.results);
    assert.deepEqual(state.selections, before.selections);
    assert.deepEqual(state.players, before.players);
  }
});

socketTest('a returning player gets the state first, and then misses no update', async (world) => {
  const { host, guests, roomCode } = await makeRoom(world, 'Archit', 'Rin');
  const rin = firstOf(guests);
  await drop(world, rin);

  // Nothing here waits, so updates happen right around the return.
  const before = [10, 15].map((turnSeconds) => host.client.ask('update_lobby_settings', { turnSeconds }));
  const returning = world.connect(rin.session);
  const after = [20, 10, 15].map((turnSeconds) => host.client.ask('update_lobby_settings', { turnSeconds }));
  const client = await returning;
  const last = host.client.ask('update_lobby_settings', { turnSeconds: 20 });
  for (const reply of await Promise.all([...before, ...after, last])) assert.deepEqual(reply, done);
  await client.flush();

  assert.equal(client.messages[0]?.event, 'room_state');
  const versions = client.states().map(({ version }) => version);
  const start = firstOf(versions);
  assert.deepEqual(versions, versions.map((_, index) => start + index));
  assert.equal(versions.at(-1), viewOf(world, roomCode).version);
  assert.ok(versions.length >= 2, 'expected an update after returning');
});

socketTest('the stored match follows every pick, drop and return', async (world) => {
  const { host, players, roomCode } = await makeRoom(world, 'Archit', 'Rin');
  const isSaved = async () => world.findSaved(roomCode)?.version === viewOf(world, roomCode).version;
  assert.equal(world.findSaved(roomCode), undefined);

  await host.client.ask('start_game');
  await waitFor(isSaved);
  await play(players, 3);
  await waitFor(isSaved);
  await drop(world, host);
  await waitFor(isSaved);
  const { state } = await comeBack(world, host.session);
  await waitFor(isSaved);

  const saved = world.findSaved(roomCode);
  assert.deepEqual(saved?.selections.map(({ attributeKey }) => attributeKey), state.selections.map((s) => s.attributeKey));
  assert.equal(saved?.turn?.character.characterId, state.turn?.character.characterId);
});

// --- Two tabs -----------------------------------------------------------------

socketTest('the newest tab wins, and closing the old one starts no countdown', async (world) => {
  const { host, guests, roomCode } = await makeRoom(world, 'Archit', 'Rin', 'Sora');
  const guest = firstOf(guests);
  await host.client.ask('start_game');
  await guest.client.flush();
  const before = viewOf(world, roomCode);
  const start = countMessages(guest.client);

  const newTab = await comeBack(world, host.session);
  assert.deepEqual(newTab.state, before);
  await host.client.flush();
  assert.deepEqual(host.client.endings(), [{ reason: 'REPLACED' }]);

  const connections = world.server.io.sockets.sockets;
  const open = connections.size;
  await host.client.disconnect();
  await waitFor(async () => connections.size === open - 1);
  assert.deepEqual(viewOf(world, roomCode), before);
  world.clock.advance(graceMs);
  assert.equal(playerIn(world, host.session)?.status, 'active');

  // Nobody else noticed anything, and the new tab can play.
  await guest.client.flush();
  assert.deepEqual(since(guest.client, start).filter(({ event }) => event !== null), []);
  assert.deepEqual(await pickAs(newTab, 1, 'speed'), done);

  // Closing the new tab does start the countdown.
  await drop(world, newTab);
  assert.equal(playerIn(world, host.session)?.connection, 'reconnecting');
});

socketTest('a replaced tab hears nothing more, and can enter another room', async (world) => {
  const { host } = await makeRoom(world, 'Archit', 'Rin');
  const newTab = await comeBack(world, host.session);
  await host.client.flush();
  assert.equal(codeOf(await host.client.ask('start_game')), 'NOT_IN_ROOM');
  const start = countMessages(host.client);
  assert.deepEqual(await newTab.client.ask('update_lobby_settings', { turnSeconds: 20 }), done);
  await host.client.flush();
  assert.deepEqual(since(host.client, start).filter(({ event }) => event !== null), []);
  await enter(host.client, 'create_room', { username: 'Archit' });
});

// --- Sessions that must not work ----------------------------------------------

socketTest('a wrong token never gets into a seat, and the real player notices nothing', async (world) => {
  const { host, guests, roomCode } = await makeRoom(world, 'Archit', 'Rin');
  const other = await makeRoom(world, 'Kai', 'Sora');
  const guest = firstOf(guests);
  const { session } = host;
  await host.client.flush();
  const before = viewOf(world, roomCode);
  const start = countMessages(host.client);

  const wrongSessions: Record<string, object> = {
    'a made-up token': { ...session, token: makeToken() },
    'one changed letter': { ...session, token: (session.token.startsWith('A') ? 'B' : 'A') + session.token.slice(1) },
    "another player's token": { ...session, token: guest.session.token },
    'a token from another room': { ...session, token: other.host.session.token },
    'a real session with the wrong room': { ...session, roomCode: other.roomCode },
    'the stored hash instead of the token': { ...session, token: hashToken(session.token) },
    'no token': { roomCode, playerId: session.playerId },
    'an extra field': { ...session, admin: true },
    'a query instead of a token': { ...session, token: { $ne: null } },
  };
  for (const [name, savedSession] of Object.entries(wrongSessions)) {
    const client = await failToComeBack(world, savedSession);
    assert.deepEqual(client.endings(), [{ reason: 'INVALID_SESSION' }], name);
  }

  await host.client.flush();
  assert.deepEqual(since(host.client, start).filter(({ event }) => event !== null), []);
  assert.deepEqual(viewOf(world, roomCode), before);
});

socketTest('a wrong token does not stop a countdown', async (world) => {
  const { host, guests, roomCode } = await makeRoom(world, 'Archit', 'Rin');
  const rin = firstOf(guests);
  await drop(world, rin);
  await failToComeBack(world, { ...rin.session, token: host.session.token });
  world.clock.advance(graceMs);
  assert.equal(viewOf(world, roomCode).players.length, 1);

  // The seat is free now, so even the right token is too late.
  const late = await failToComeBack(world, rin.session);
  assert.deepEqual(late.endings(), [{ reason: 'INVALID_SESSION' }]);
  await enter(late, 'join_room', { roomCode, username: 'Rin' });
});

socketTest('a forfeited player cannot return, whether they left or ran out of time', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin', 'Sora', 'Kai');
  const [rin, sora] = guests;
  assert.ok(rin && sora);
  await host.client.ask('start_game');
  assert.deepEqual(await rin.client.ask('leave_room'), done);
  await drop(world, sora);
  world.clock.advance(graceMs);

  for (const { session } of [rin, sora]) {
    const client = await failToComeBack(world, session);
    assert.deepEqual(client.endings(), [{ reason: 'FORFEITED' }]);
    // Without the right token, nobody learns that this player forfeited.
    const stranger = await failToComeBack(world, { ...session, token: makeToken() });
    assert.deepEqual(stranger.endings(), [{ reason: 'INVALID_SESSION' }]);
    await enter(client, 'create_room', { username: 'Again' });
  }
});

socketTest('a closed room and a wrong token get the same answer, so nobody can look for room codes', async (world) => {
  const { host } = await makeRoom(world, 'Archit');
  await host.client.ask('leave_room');
  const client = await failToComeBack(world, host.session);
  assert.deepEqual(client.endings(), [{ reason: 'INVALID_SESSION' }]);

  // An open room, with a real player and a wrong token.
  const open = await makeRoom(world, 'Rin');
  const stranger = await failToComeBack(world, { ...open.host.session, token: makeToken() });
  assert.deepEqual(stranger.messages[0], client.messages[0]);
  await enter(client, 'create_room', { username: 'Archit' });
});

socketTest('a connection without a session gets nothing', async (world) => {
  const newcomer = await failToComeBack(world, {});
  assert.deepEqual(newcomer.messages.filter(({ event }) => event !== null), []);
});

// --- Special returns ----------------------------------------------------------

socketTest('a player with a full profile who clicked Leave can come back', async (world) => {
  const { host, players } = await makeRoom(world, 'Archit', 'Rin');
  await host.client.ask('start_game');
  await play(players, 2 * attributes.length - 1); // the host is full, and Rin has one left
  assert.deepEqual(await host.client.ask('leave_room'), done);
  assert.equal(playerIn(world, host.session)?.connection, 'offline');

  const back = await comeBack(world, host.session);
  assert.equal(playerIn(world, host.session)?.connection, 'connected');
  await play([...players.slice(1), back], 1);
  assert.equal((await sync(back)).results?.endReason, 'completed');
});

socketTest('the last player left wins when they come back', async (world) => {
  const { host, guests } = await makeRoom(world, 'Archit', 'Rin');
  const rin = firstOf(guests);
  await host.client.ask('start_game');
  await drop(world, rin);
  await host.client.ask('leave_room');
  const { state } = await comeBack(world, rin.session);
  assert.equal(state.status, 'finished');
  assert.equal(state.results?.endReason, 'walkover');
  assert.deepEqual(state.results?.winnerIds, [rin.session.playerId]);
});
