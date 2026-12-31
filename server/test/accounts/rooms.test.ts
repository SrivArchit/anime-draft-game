// Signed-in players in rooms, over real sockets.

import assert from 'node:assert/strict';
import type { RoomState, Session } from '@anime-draft/shared';
import { accountTest, deletedName, signUp, strongPassword, type Player } from './accountTest.ts';

const enter = async (player: Player, event: string, payload: object) => {
  const reply = await player.ask(event, payload);
  return { code: reply.error?.code ?? null, state: reply.data?.state as RoomState, session: reply.data?.session as Session };
};
const newest = ({ messages }: Player): RoomState =>
  (messages.filter((message) => Array.isArray(message) && message[0] === 'room_state').at(-1) as [string, RoomState])[1];
const until = async (check: () => boolean) => {
  for (let tries = 0; !check(); tries += 1) {
    assert.ok(tries < 300, 'waited too long');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

accountTest('a signed-in player has the account’s name, whatever the message says', async ({ browser }) => {
  const mine = browser();
  await signUp(mine, 'Rin');
  const { state } = await enter(await mine.connect(), 'create_room', { username: 'Somebody' });
  assert.equal(state.players[0]?.username, 'Rin');
  const guest = await enter(await mine.connect(), 'create_room', { username: 'Somebody', asGuest: true });
  assert.equal(guest.state.players[0]?.username, 'Somebody');
});

accountTest('one account can’t take two seats in a room, not even at the same moment', async ({ browser }) => {
  const mine = browser();
  await signUp(mine, 'Rin');
  const { state } = await enter(await mine.connect(), 'create_room', { username: 'Rin' });
  const { roomCode } = state;
  assert.equal((await enter(await mine.connect(), 'join_room', { roomCode, username: 'Other' })).code, 'ACCOUNT_IN_ROOM');
  const friend = browser();
  await signUp(friend, 'Kabir');
  const tabs = await Promise.all([friend.connect(), friend.connect(), friend.connect()]);
  const results = await Promise.all(tabs.map((tab) => enter(tab, 'join_room', { roomCode, username: 'Kabir' })));
  assert.deepEqual(results.map(({ code }) => code).sort(), ['ACCOUNT_IN_ROOM', 'ACCOUNT_IN_ROOM', null].sort());
  // Two requests at once on one connection make one room.
  const twice = await friend.connect();
  const both = await Promise.all([twice.ask('create_room', { username: 'Kabir' }), twice.ask('create_room', { username: 'Kabir' })]);
  assert.deepEqual(both.map(({ ok }) => ok).sort(), [false, true]);
});

accountTest('a guest may use an account’s name, and then its owner is told', async ({ browser }) => {
  const mine = browser();
  await signUp(mine, 'Rin');
  const { state } = await enter(await browser().connect(), 'create_room', { username: 'rin' });
  assert.equal((await enter(await mine.connect(), 'join_room', { roomCode: state.roomCode, username: 'Rin' })).code, 'USERNAME_TAKEN');
});

accountTest('a cookie that has ended is refused, instead of playing as a guest by surprise', async ({ browser }) => {
  const mine = browser();
  await signUp(mine, 'Rin');
  const player = await mine.connect();
  await mine.post('sign-out-everywhere');
  assert.equal((await enter(player, 'create_room', { username: 'Rin' })).code, 'SIGNED_OUT');
  assert.equal((await enter(player, 'create_room', { username: 'Rin', asGuest: true })).code, null);
});

accountTest('nobody gets a seat after closing the page while the account was being checked', async ({ browser, store }) => {
  const mine = browser();
  await signUp(mine, 'Rin');
  const { state } = await enter(await browser().connect(), 'create_room', { username: 'Meera' });
  const find = store.find;
  let answer: (() => void) | null = null;
  store.find = async (id) => {
    await new Promise<void>((resolve) => (answer = resolve));
    return find(id);
  };
  const player = await mine.connect();
  void player.ask('join_room', { roomCode: state.roomCode, username: 'Rin' }).catch(() => {});
  await until(() => answer !== null);
  player.close();
  await new Promise((resolve) => setTimeout(resolve, 100));
  answer!();
  store.find = find;
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal((await enter(await mine.connect(), 'join_room', { roomCode: state.roomCode, username: 'Rin' })).code, null, 'the seat was never taken');
});

accountTest('returning to a match never asks for the account, and the account stays with the seat', async ({ browser, store, matches, restart, data }) => {
  const [mine, friend] = [browser(), browser()];
  await signUp(mine, 'Rin');
  await signUp(friend, 'Kabir');
  const host = await mine.connect();
  const { state, session } = await enter(host, 'create_room', { username: 'Rin' });
  const other = await friend.connect();
  const joined = await enter(other, 'join_room', { roomCode: state.roomCode, username: 'Kabir' });
  assert.ok((await host.ask('start_game')).ok);
  await until(() => matches().length === 1);
  const idOf = (name: string) => data().accounts.find(({ username }) => username === name)?._id;
  assert.deepEqual(matches()[0]?.players.map(({ accountId }) => accountId), [idOf('Rin'), idOf('Kabir')]);
  assert.equal((await mine.post('delete', { password: strongPassword })).code, 'IN_ROOM');

  // The database is gone for accounts, and the server restarts.
  const find = store.findSignIn;
  store.findSignIn = async () => Promise.reject(new Error('down on purpose'));
  await restart();
  const back = await mine.connect(session);
  const friendBack = await friend.connect(joined.session);
  await until(() => friendBack.messages.length > 0 && back.messages.length > 0);
  assert.equal(newest(back).status, 'in_progress');
  store.findSignIn = find;

  // Leaving forfeits, so the account isn't in the room any more, but its name still shows.
  assert.ok((await back.ask('leave_room')).ok);
  await until(() => newest(friendBack).status === 'finished');
  assert.ok(newest(friendBack).players.some(({ username }) => username === 'Rin'));
  assert.ok((await mine.post('delete', { password: strongPassword })).reply.ok);
  await until(() => newest(friendBack).players.some(({ username }) => username === deletedName));
  await until(() => matches()[0]?.players[0]?.username === deletedName);
  assert.deepEqual(matches()[0]?.players.map(({ accountId }) => accountId), [null, idOf('Kabir')]);
  assert.ok(!JSON.stringify(matches()).includes('"Rin"'));
});
