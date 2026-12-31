// The page's connection and state, with a stand-in for the server.

import type { PublicConfig, RoomState, Session } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createRoomStore, groupClicksMs, messages, reactionShownMs, wakingMs, type RoomStoreOptions } from '../src/room/roomStore.ts';
import { loadSession, saveSession } from '../src/room/session.ts';

const session: Session = { roomCode: 'K7MPQ2', playerId: 'p_aaaaaaaaaa', token: 'a'.repeat(43) };
const stateOf = (version: number, changes: Partial<RoomState> = {}) =>
  ({ version, roomCode: 'K7MPQ2', players: [], attributes: [], ...changes }) as unknown as RoomState;

function makeStorage(): Storage {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  } as Storage;
}

type Answer = (problem: Error | null, reply?: unknown) => void;

/** The test plays the server: it decides when to connect, what to send and how to answer. */
function makeServer() {
  const handlers = new Map<string, (payload?: unknown) => void>();
  const sent: { event: string; payload: unknown; answer: Answer }[] = [];
  const socket = {
    connected: false,
    on: (event: string, handler: () => void) => void handlers.set(event, handler),
    /** How often the page opened or closed the connection itself. */
    calls: [] as string[],
    connect: () => void socket.calls.push('connect'),
    disconnect: () => void socket.calls.push('disconnect'),
    timeout: () => ({
      emit: (event: string, payload: unknown, answer: Answer) => void sent.push({ event, payload, answer }),
    }),
  };
  const send = (event: string, payload?: unknown) => handlers.get(event)?.(payload);
  return {
    socket: socket as unknown as RoomStoreOptions['socket'],
    sent,
    calls: socket.calls,
    send,
    connect: () => ((socket.connected = true), send('connect')),
    disconnect: () => ((socket.connected = false), send('disconnect')),
    /** Answers the newest request. */
    answer: (reply: unknown, problem: Error | null = null) => sent.at(-1)?.answer(problem, reply),
  };
}

type SetUp = { saved?: boolean; inviteCode?: string } & Pick<RoomStoreOptions, 'isGuest' | 'renewSignIn'>;

function setUp({ saved = false, inviteCode = '', ...accounts }: SetUp = {}) {
  const storage = makeStorage();
  if (saved) saveSession(storage, session);
  const server = makeServer();
  const paths: string[] = [];
  const store = createRoomStore({
    socket: server.socket,
    storage,
    inviteCode,
    loadConfig: async () => ({}) as PublicConfig,
    showPath: (path) => void paths.push(path),
    now: () => 0,
    ...accounts,
  });
  return { storage, server, store, paths };
}

const ok = { ok: true, data: {} };

test('the saved session survives a refresh, and nothing else is accepted as one', () => {
  const storage = makeStorage();
  assert.equal(loadSession(storage), null);
  saveSession(storage, session);
  assert.deepEqual(loadSession(storage), session);
  for (const broken of ['{', '{}', JSON.stringify({ ...session, token: 'short' })]) {
    storage.setItem('anime-draft-session', broken);
    assert.equal(loadSession(storage), null);
  }
});

test('joining saves the session and shows the address of the room', async () => {
  const { storage, server, store, paths } = setUp({ inviteCode: 'K7MPQ2' });
  server.connect();
  const joining = store.actions.joinRoom('K7MPQ2', 'Rin');
  // The next state comes right behind the reply, before any promise has continued.
  server.answer({ ok: true, data: { session, state: stateOf(2) } });
  server.send('room_state', stateOf(3));
  assert.deepEqual(await joining, { ok: true });
  assert.equal(store.read().state?.version, 3);
  assert.deepEqual(loadSession(storage), session);
  assert.deepEqual(paths, ['/room/K7MPQ2']);
});

test('an older state is ignored, except for the first one after connecting', () => {
  const { server, store } = setUp({ saved: true });
  const version = () => store.read().state?.version;
  server.connect();
  server.send('room_state', stateOf(8));
  server.send('room_state', stateOf(7));
  assert.equal(version(), 8);
  server.send('room_state', stateOf(9, { roomCode: 'ZZZZZZ' }));
  assert.equal(version(), 8, 'a state of another room never counts');

  server.disconnect();
  assert.equal(version(), 8, 'the last state stays on the page');
  server.connect(); // the server restarted, and lost the newest change
  server.send('room_state', stateOf(7));
  assert.equal(version(), 7);
  server.send('room_state', stateOf(6));
  assert.equal(version(), 7);
});

test('the session is deleted when the server ends it, and after leaving', async () => {
  for (const reason of ['FORFEITED', 'ROOM_CLOSED', 'INVALID_SESSION', 'REPLACED']) {
    const { storage, server, store } = setUp({ saved: true });
    server.connect();
    server.send('session_ended', { reason });
    assert.deepEqual([store.read().ended, store.read().session, loadSession(storage)], [reason, null, null]);
  }

  // NOT_IN_ROOM means that an earlier Leave worked, but its reply got lost.
  for (const reply of [ok, { ok: false, error: { code: 'NOT_IN_ROOM', message: 'You are not in a room.' } }]) {
    const { storage, server, store, paths } = setUp({ saved: true });
    server.connect();
    const leaving = store.actions.leave();
    server.answer(reply);
    assert.deepEqual(await leaving, { ok: true });
    assert.equal(loadSession(storage), null);
    assert.deepEqual(paths, ['/']);
  }
});

test('a Leave that fails keeps the seat', async () => {
  const { storage, server, store } = setUp({ saved: true });
  server.connect();
  const leaving = store.actions.leave();
  server.answer(undefined, new Error('timeout'));
  assert.deepEqual(await leaving, { ok: false, code: null, message: messages.noReply });
  assert.deepEqual(loadSession(storage), session);
});

test('nothing is sent while disconnected, not even later', async () => {
  const { server, store } = setUp({ saved: true });
  server.connect();
  server.disconnect();
  const results = [await store.actions.leave(), await store.actions.pick(1, 'speed'), await store.actions.startGame()];
  for (const result of results) assert.deepEqual(result, { ok: false, code: null, message: messages.notConnected });
  server.connect();
  assert.deepEqual(server.sent, []);
});

function inLobby(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const all = setUp({ saved: true });
  all.server.connect();
  return { ...all, stopClicking: () => t.mock.timers.tick(groupClicksMs) };
}

test('nine quick clicks on anime are sent once, as one whole list', async (t) => {
  const { server, store, stopClicking } = inLobby(t);
  for (let click = 1; click <= 9; click += 1) {
    store.actions.chooseCategories(Array.from({ length: click }, (_, index) => `anime-${index}`));
    t.mock.timers.tick(groupClicksMs - 1);
  }
  assert.equal(server.sent.length, 0);
  assert.equal(store.read().chosenCategories?.length, 9, 'the ticks show at once');
  stopClicking();
  assert.equal(server.sent.length, 1);
  assert.equal((server.sent[0]?.payload as { animeCategories: string[] }).animeCategories.length, 9);
});

test('Start sends waiting ticks first, and does not start if they are refused', async (t) => {
  const { server, store, stopClicking } = inLobby(t);
  store.actions.chooseCategories(['bleach']);
  const starting = store.actions.startGame();
  assert.deepEqual(server.sent.map(({ event }) => event), ['update_lobby_settings']);
  server.answer(ok);
  await new Promise(setImmediate);
  assert.deepEqual(server.sent.map(({ event }) => event), ['update_lobby_settings', 'start_game']);
  server.answer(ok);
  assert.deepEqual(await starting, { ok: true });
  stopClicking();
  assert.equal(server.sent.length, 2, 'the ticks must not be sent again');

  store.actions.chooseCategories(['naruto']);
  const refused = store.actions.startGame();
  server.answer({ ok: false, error: { code: 'INVALID_SETTINGS', message: 'Those settings are not available.' } });
  assert.equal((await refused).ok, false);
  assert.equal(server.sent.length, 3);
});

test('no ticks at all are never sent', async (t) => {
  const { server, store, stopClicking } = inLobby(t);
  store.actions.chooseCategories([]);
  stopClicking();
  assert.deepEqual(await store.actions.startGame(), { ok: false, code: null, message: messages.noCategory });
  assert.deepEqual(server.sent, []);
});

test('an invite to another room is kept for after this one', () => {
  for (const [inviteCode, kept] of [['ZZZZZZ', 'ZZZZZZ'], ['K7MPQ2', '']] as const) {
    const { server, store } = setUp({ saved: true, inviteCode });
    server.connect();
    server.send('session_ended', { reason: 'ROOM_CLOSED' });
    assert.equal(store.read().inviteCode, kept);
  }
});

test("leaving for another room keeps that room's code in the address", async () => {
  const { server, store, paths } = setUp({ saved: true, inviteCode: 'ZZZZZZ' });
  server.connect();
  const leaving = store.actions.leave();
  server.answer(ok);
  await leaving;
  assert.equal(store.read().inviteCode, 'ZZZZZZ');
  assert.deepEqual(paths, ['/room/ZZZZZZ']);
});

test('a player with a wrong invite link can type another code, even after a refresh', () => {
  const { store, paths } = setUp({ inviteCode: 'K7MPQ2' });
  store.actions.dropInvite();
  assert.equal(store.read().inviteCode, '');
  assert.equal(paths.at(-1), '/');
});

test('a player who stays forgets the invite', () => {
  const { store } = setUp({ saved: true, inviteCode: 'ZZZZZZ' });
  store.actions.ignoreInvite();
  assert.equal(store.read().inviteCode, '');
});

test('an emoji shows for 3 seconds, a new one replaces the same player’s, and leaving clears them', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { server, store } = setUp({ saved: true });
  server.connect();
  const players = [{ playerId: 'p_aaaaaaaaaa', username: 'Archit' }, { playerId: 'p_bbbbbbbbbb', username: 'Rin' }] as RoomState['players'];
  server.send('room_state', stateOf(1, { players }));
  const shown = () => store.read().reactions.map(({ playerId, emoji }) => `${playerId.at(-1)} ${emoji}`);

  server.send('reaction', { playerId: 'p_bbbbbbbbbb', emoji: '😂' });
  server.send('reaction', { playerId: 'p_cccccccccc', emoji: '🔥' }); // nobody on the page
  t.mock.timers.tick(1_000);
  server.send('reaction', { playerId: 'p_aaaaaaaaaa', emoji: '😱' });
  server.send('reaction', { playerId: 'p_bbbbbbbbbb', emoji: '😂' });
  assert.deepEqual(shown(), ['a 😱', 'b 😂']);
  const [, again] = store.read().reactions;
  // The first 😂's timer ends here, but the second one stays its full 3 seconds.
  t.mock.timers.tick(reactionShownMs - 1_000);
  assert.deepEqual(shown(), ['a 😱', 'b 😂']);
  assert.equal(store.read().reactions[1]?.id, again?.id);
  t.mock.timers.tick(1_000);
  assert.deepEqual(shown(), []);

  // The page sends only the emoji. Leaving forgets what was showing.
  void store.actions.sendReaction('👏');
  assert.deepEqual(server.sent.at(-1)?.payload, { emoji: '👏' });
  server.send('reaction', { playerId: 'p_bbbbbbbbbb', emoji: '👏' });
  const leaving = store.actions.leave();
  server.answer(ok);
  await leaving;
  assert.deepEqual(store.read().reactions, []);
});

test('a notice keeps the name of a player who has left, and goes away after the next change', () => {
  const { server, store } = setUp({ saved: true });
  server.connect();
  const players = [{ playerId: 'p_bbbbbbbbbb', username: 'Rin' }] as RoomState['players'];
  server.send('room_state', stateOf(1, { players }));
  server.send('room_notice', { type: 'player_left', playerId: 'p_bbbbbbbbbb' });
  server.send('room_state', stateOf(2));
  assert.equal(store.read().notice?.username, 'Rin');
  server.send('room_state', stateOf(3));
  assert.equal(store.read().notice, null);
});

test('a flag is kept once the server saved it, survives a refresh, and a rematch starts with none', async () => {
  const { storage, server, store } = setUp({ saved: true });
  server.connect();
  server.send('room_state', stateOf(5, { matchNumber: 1 }));
  const flags = () => store.read().choices?.flags;

  const flagging = store.actions.flagPick(7, 'worse');
  assert.deepEqual(server.sent.at(-1)?.payload, { turnId: 7, direction: 'worse' });
  server.answer(ok);
  assert.deepEqual(await flagging, { ok: true });
  const refused = store.actions.flagPick(8, 'better');
  server.answer({ ok: false, error: { code: 'NOT_SAVED', message: 'That wasn’t saved. Try again.' } });
  assert.equal((await refused).ok, false);
  assert.deepEqual(flags(), { 7: 'worse' }, 'only what the server saved');

  // A refresh: a new store with the same tab's storage.
  const again = createRoomStore({ ...optionsWith(storage, server), inviteCode: '' });
  server.send('room_state', stateOf(5, { matchNumber: 1 }));
  assert.deepEqual(again.read().choices?.flags, { 7: 'worse' });

  // Taking it back, then a rematch.
  const takingBack = again.actions.flagPick(7, null);
  server.answer(ok);
  await takingBack;
  assert.deepEqual(again.read().choices?.flags, {});
  void again.actions.flagPick(3, 'better');
  server.send('room_state', stateOf(6, { matchNumber: 2 }));
  server.answer(ok); // the reply came after the rematch started, so it belongs to no match on screen
  await Promise.resolve();
  assert.deepEqual(again.read().choices?.flags, {});
  assert.equal(again.read().choices?.matchNumber, 2);
});

test('my vote is kept once the server saved it, survives a refresh, and the later of two quick votes counts', async () => {
  const { storage, server, store } = setUp({ saved: true });
  server.connect();
  server.send('room_state', stateOf(5, { matchNumber: 1 }));
  const vote = () => store.read().choices?.vote;

  const refused = store.actions.castVote('p_aaaaaaaaaa');
  server.answer({ ok: false, error: { code: 'VOTE_CLOSED', message: 'The vote is over.' } });
  assert.equal((await refused).ok, false);
  assert.equal(vote(), null, 'only what the server saved');

  // Two clicks before the first reply. The server answers in order, so the later one is the vote.
  const first = store.actions.castVote('p_aaaaaaaaaa');
  const second = store.actions.castVote('p_bbbbbbbbbb');
  assert.deepEqual(server.sent.slice(-2).map(({ payload }) => payload), [{ choiceId: 'p_aaaaaaaaaa' }, { choiceId: 'p_bbbbbbbbbb' }]);
  server.sent.at(-2)?.answer(null, ok);
  server.answer(ok);
  await Promise.all([first, second]);
  assert.equal(vote(), 'p_bbbbbbbbbb');

  // A refresh: a new store with the same tab's storage. A rematch starts with no vote.
  const again = createRoomStore({ ...optionsWith(storage, server), inviteCode: '' });
  server.send('room_state', stateOf(5, { matchNumber: 1 }));
  assert.equal(again.read().choices?.vote, 'p_bbbbbbbbbb');
  server.send('room_state', stateOf(6, { matchNumber: 2 }));
  assert.equal(again.read().choices?.vote, null);
});

function optionsWith(storage: Storage, server: ReturnType<typeof makeServer>): RoomStoreOptions {
  return { socket: server.socket, storage, inviteCode: '', loadConfig: async () => ({}) as PublicConfig, showPath: () => {}, now: () => 0 };
}

test("a Bid war: what only this side may see comes from side_state, and goes when the room does", async () => {
  const { server, store } = setUp({ saved: true });
  server.connect();
  server.send('room_state', stateOf(3));
  assert.equal(store.read().sideState, null);
  const side = { roomCode: 'K7MPQ2', matchNumber: 1, stepId: 4, bid: 12, slot: null, suggestion: null };
  server.send('side_state', { ...side, roomCode: 'W4XYZ9' });
  assert.equal(store.read().sideState, null, 'another room’s says nothing');
  server.send('side_state', side);
  assert.deepEqual(store.read().sideState, side);

  void store.actions.setBid(4, 20);
  void store.actions.lockChoice(4, { step: 'bid', amount: 20 });
  void store.actions.suggestChoice(4, null);
  assert.deepEqual(
    server.sent.slice(-3).map(({ event, payload }) => ({ event, payload })),
    [
      { event: 'set_bid', payload: { stepId: 4, amount: 20 } },
      { event: 'lock_choice', payload: { stepId: 4, choice: { step: 'bid', amount: 20 } } },
      { event: 'suggest_choice', payload: { stepId: 4, choice: null } },
    ],
  );

  server.send('session_ended', { reason: 'ROOM_CLOSED' });
  assert.equal(store.read().sideState, null);
});

// --- Accounts ---------------------------------------------------------------------------

test('XP from another room says nothing, and the news goes when the room does', async () => {
  const update = { roomCode: 'K7MPQ2', matchNumber: 1, status: 'later', gained: 0, reason: null, level: null, newTitles: [] };
  const { server, store } = setUp({ saved: true });
  server.connect();
  server.send('room_state', stateOf(3));
  server.send('xp_update', { ...update, roomCode: 'W4XYZ9' });
  assert.equal(store.read().xpUpdate, null);
  server.send('xp_update', update);
  assert.deepEqual(store.read().xpUpdate, update);
  const added = { ...update, status: 'added', gained: 50, level: { level: 2, rank: 'rookie', xp: 70, from: 50, to: 150 } };
  server.send('xp_update', added);
  assert.deepEqual(store.read().xpUpdate, added, 'the newest one counts');

  const leaving = store.actions.leave();
  server.answer(ok);
  await leaving;
  assert.equal(store.read().xpUpdate, null);
});

test('a player left out of a rematch keeps the XP that their results show', () => {
  const update = { roomCode: 'K7MPQ2', matchNumber: 1, status: 'later', gained: 0, reason: null, level: null, newTitles: [] };
  const { server, store } = setUp({ saved: true });
  server.connect();
  const state = stateOf(3, { results: {} as RoomState['results'] });
  server.send('room_state', state);
  server.send('xp_update', update);
  server.send('session_ended', { reason: 'REMATCH_STARTED' });
  assert.deepEqual(store.read().leftOut, { state, myId: session.playerId, xpUpdate: update });
  assert.equal(store.read().xpUpdate, null);
});

test('without accounts, entering a room sends exactly the name and the code', () => {
  const { server, store } = setUp();
  server.connect();
  void store.actions.createRoom('Rin');
  void store.actions.joinRoom('K7MPQ2', 'Rin');
  assert.deepEqual(server.sent.map(({ event, payload }) => [event, payload]), [
    ['create_room', { username: 'Rin' }],
    ['join_room', { roomCode: 'K7MPQ2', username: 'Rin' }],
  ]);
});

test('a page that shows no account enters as a guest, even if the browser has a cookie by now', () => {
  let isGuest = true;
  const { server, store } = setUp({ isGuest: () => isGuest });
  server.connect();
  void store.actions.createRoom('Rin');
  assert.deepEqual(server.sent.at(-1)?.payload, { username: 'Rin', asGuest: true });
  isGuest = false; // signed in, or not known yet
  void store.actions.createRoom('Archit');
  assert.deepEqual(server.sent.at(-1)?.payload, { username: 'Archit' });
  void store.actions.joinRoom('K7MPQ2', 'Rin', true); // signed in, but a guest this time
  assert.deepEqual(server.sent.at(-1)?.payload, { roomCode: 'K7MPQ2', username: 'Rin', asGuest: true });
});

test('with an old cookie, the page connects again and enters once more, but only once', async () => {
  const signedOut = { ok: false, error: { code: 'SIGNED_OUT', message: 'You were signed out.' } };
  const refused = { ok: false, code: 'SIGNED_OUT', message: 'You were signed out.' };
  let renewals = 0;
  const { server, store } = setUp({ renewSignIn: async () => ((renewals += 1), true) });
  server.connect();
  const joining = store.actions.joinRoom('K7MPQ2', 'Rin');
  server.answer(signedOut);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([server.sent.length, renewals], [2, 1]);
  server.answer({ ok: true, data: { session, state: stateOf(1) } });
  assert.deepEqual(await joining, { ok: true });

  const again = setUp({ renewSignIn: async () => ((renewals += 1), true) });
  again.server.connect();
  const creating = again.store.actions.createRoom('Rin');
  again.server.answer(signedOut);
  await new Promise((resolve) => setImmediate(resolve));
  again.server.answer(signedOut);
  assert.deepEqual([await creating, again.server.sent.length, renewals], [refused, 2, 2]);

  // Really signed out: the player decides what to do.
  const { server: last, store: lastStore } = setUp({ renewSignIn: async () => false });
  last.connect();
  const trying = lastStore.actions.createRoom('Rin');
  last.answer(signedOut);
  assert.deepEqual([await trying, last.sent.length], [refused, 1]);
});

// --- Resting and waking -------------------------------------------------------

test('a page that rests closes the connection and looks the same', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { server, store } = setUp();
  store.start();
  server.connect();
  store.rest();
  server.disconnect();
  assert.deepEqual(server.calls, ['connect', 'disconnect']);
  t.mock.timers.tick(60 * 60_000);
  assert.deepEqual([store.read().isConnected, store.read().isWaking], [true, false]);

  store.wake();
  store.wake(); // a second touch
  assert.deepEqual(server.calls, ['connect', 'disconnect', 'connect']);
  assert.equal(store.read().isConnected, true, 'nothing shows for a quick server');
  server.connect();
  t.mock.timers.tick(wakingMs);
  assert.equal(store.read().isWaking, false);
});

test('a tap on a button that wakes the page still counts', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { server, store } = setUp();
  server.connect();
  store.rest();
  server.disconnect();
  const creating = store.actions.createRoom('Archit');
  assert.deepEqual([server.calls.at(-1), server.sent.length], ['connect', 0]);
  server.connect();
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(server.sent.map(({ event }) => event), ['create_room'], 'sent once');
  server.answer({ ok: false, error: { code: 'RATE_LIMITED', message: 'Wait.' } });
  assert.equal((await creating).ok, false);

  // A server that is really asleep: the page says so, and the tap must be made again.
  store.rest();
  server.disconnect();
  const second = store.actions.createRoom('Archit');
  t.mock.timers.tick(wakingMs);
  assert.deepEqual(await second, { ok: false, code: null, message: messages.notConnected });
  server.connect();
  await Promise.resolve();
  assert.equal(server.sent.length, 1, 'nothing is sent later');
});

test('after 4 seconds without a connection the server was asleep', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { server, store } = setUp();
  store.start();
  t.mock.timers.tick(wakingMs - 1);
  assert.equal(store.read().isWaking, false);
  t.mock.timers.tick(1);
  assert.equal(store.read().isWaking, true);
  server.connect();
  assert.equal(store.read().isWaking, false);
  server.disconnect();
  assert.deepEqual([store.read().isConnected, store.read().isWaking], [false, false]);
  t.mock.timers.tick(wakingMs);
  assert.equal(store.read().isWaking, true);
  // Resting ends the tries, and shows nothing.
  store.rest();
  assert.deepEqual([store.read().isConnected, store.read().isWaking], [true, false]);
});
