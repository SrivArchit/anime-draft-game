// XP over real connections: who hears of it and when, what others see, the shown title, and a
// database that is away. The rules themselves are tested in xp/.

import { xpUpdateSchema, type Account, type RoomState, type Session, type TitleKey, type XpUpdate } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { progressOf, type XpEvent } from '../../src/xp/awards.ts';
import { accountTest, deletedName, signUp, strongPassword, type AccountWorld, type Browser, type Player } from './accountTest.ts';

type Seat = { player: Player; session: Session };

const isEvent = (message: unknown, name: string): message is [string, unknown] => Array.isArray(message) && message[0] === name;
const statesOf = ({ messages }: Player) => messages.filter((message) => isEvent(message, 'room_state')).map((message) => (message as [string, RoomState])[1]);
/** Every xp_update that this connection received. */
const xpOf = ({ messages }: Player): XpUpdate[] => messages.filter((message) => isEvent(message, 'xp_update')).map((message) => xpUpdateSchema.parse((message as [string, unknown])[1]));

/** Every field name in a message, and the event's own name. */
function namesIn(value: unknown): string[] {
  if (Array.isArray(value)) return [...(typeof value[0] === 'string' ? [value[0]] : []), ...value.flatMap(namesIn)];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([name, inside]) => [name, ...namesIn(inside)]);
}

async function until(what: string, check: () => boolean): Promise<void> {
  for (let tries = 0; !check(); tries += 1) {
    assert.ok(tries < 600, `waited too long for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function enter(browser: Browser, event: string, payload: object): Promise<Seat> {
  const player = await browser.connect();
  const { data, error } = await player.ask(event, payload);
  assert.ok(data?.session && data.state, `could not enter: ${error?.code}`);
  // The answer has the first state. The others come as room_state.
  player.messages.push(['room_state', data.state]);
  return { player, session: data.session };
}

const newest = (seats: Seat[]): RoomState => seats.flatMap(({ player }) => statesOf(player)).reduce((a, b) => (b.version > a.version ? b : a));
/** Everyone has the newest state, so nothing that came before it is still on its way. */
const settle = (seats: Seat[]) => until('everyone to have the same state', () => seats.every(({ player }) => statesOf(player).at(-1)?.version === newest(seats).version));

/** Opens a room with these players and starts. Null is a guest. */
async function start(browsers: Browser[], names: string[], settings: object = {}): Promise<Seat[]> {
  const seats: Seat[] = [];
  for (const [index, browser] of browsers.entries()) {
    const roomCode = seats[0]?.session.roomCode;
    const username = names[index]!;
    seats.push(await enter(browser, roomCode ? 'join_room' : 'create_room', roomCode ? { roomCode, username } : { username }));
    if (!roomCode) assert.ok((await seats[0]!.player.ask('update_lobby_settings', { maxPlayers: browsers.length, ...settings })).ok);
  }
  assert.ok((await seats[0]!.player.ask('start_game')).ok);
  await settle(seats);
  return seats;
}

/** Everyone takes their first free slot, this many times or until the last pick. */
async function pick(seats: Seat[], times = Infinity): Promise<void> {
  for (let count = 0; count < times; count += 1) {
    const { status, version, turn } = newest(seats);
    if (status !== 'in_progress' || !turn) return;
    const active = seats.find(({ session }) => session.playerId === turn.playerId);
    assert.ok(active);
    assert.ok((await active.player.ask('select_attribute', { turnId: turn.turnId, attributeKey: turn.availableAttributes[0] })).ok);
    await until('the next turn', () => newest(seats).version > version);
  }
}

/** Everyone but the last votes for the first player. */
async function vote(seats: Seat[]): Promise<void> {
  assert.equal(newest(seats).status, 'voting');
  for (const { player } of seats) assert.ok((await player.ask('cast_vote', { choiceId: seats[0]!.session.playerId })).ok);
  await until('the results', () => newest(seats).status === 'finished');
}

/** A Clash has no vote. Everyone skips it. */
async function skip(seats: Seat[]): Promise<void> {
  assert.equal(newest(seats).status, 'clash');
  for (const { player } of seats) assert.ok((await player.ask('skip_clash')).ok);
  await until('the results', () => newest(seats).status === 'finished');
}

const profileOf = async (browser: Browser): Promise<Account> => {
  const { reply } = await browser.get('/api/account');
  assert.ok(reply.ok && reply.data.account);
  return reply.data.account;
};

/** Gives an account something it would need many matches for. */
async function give({ xpStore, data }: AccountWorld, username: string, gift: { xp?: number; titles?: TitleKey[] }): Promise<void> {
  const accountId = data().accounts.find((account) => account.username === username)?._id;
  assert.ok(accountId);
  const event: XpEvent = { _id: `gift:${accountId}`, accountId, day: '2020-01-01', opponentIds: [], xp: 0, reason: null, newTitles: [], expiresAt: new Date(8.64e15) };
  await xpStore.give({ eventId: event._id, accountId, day: event.day }, (progress) => ({ progress: { ...progressOf({ ...progress, ...gift }) }, event }));
}

const quick = { isQuick: true };

accountTest('after the vote, each signed-in player hears only of their own XP, and everyone sees only ranks', async ({ browser, data, matches }) => {
  const [rin, kabir, guest] = [browser(), browser(), browser()];
  await signUp(rin, 'Rin');
  await signUp(kabir, 'Kabir');
  const seats = await start([rin, kabir, guest], ['Rin', 'Kabir', 'Meera']);
  assert.deepEqual(newest(seats).players.map(({ rank, title }) => [rank, title]), [['rookie', null], ['rookie', null], [null, null]]);
  await pick(seats);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(seats.every(({ player }) => xpOf(player).length === 0), 'XP before the vote is over would say who won');
  assert.equal(matches()[0]?.xpDue, true, 'the saved match says that it is due');
  assert.equal(data().accounts[0]?.xp, undefined);

  await vote(seats);
  const [first, second, third] = seats;
  await until('the XP', () => xpOf(first!.player).length > 0 && xpOf(second!.player).length > 0);
  const { results, matchNumber, roomCode } = newest(seats);
  for (const { player, session } of [first!, second!]) {
    const isWinner = results?.winnerIds.includes(session.playerId);
    const [update, ...others] = xpOf(player);
    assert.deepEqual(others, []);
    assert.deepEqual([update?.roomCode, update?.matchNumber, update?.status, update?.gained, update?.level?.xp], [roomCode, matchNumber, 'added', isWinner ? 50 : 20, isWinner ? 50 : 20]);
  }
  assert.deepEqual(xpOf(third!.player), [], 'a guest hears nothing');
  await until('the match to be settled', () => matches()[0]?.xpDue === false);

  // Nobody can tell from a room how much XP someone has.
  for (const { player } of seats) {
    for (const state of statesOf(player)) {
      const text = JSON.stringify(state);
      for (const name of ['xp', 'level', 'gained', 'record', 'titles', 'newTitles']) assert.ok(!text.includes(`"${name}":`), `room_state has "${name}"`);
    }
  }
  const { level, record } = await profileOf(rin);
  assert.equal(level.xp, data().accounts[0]?.xp);
  assert.deepEqual(record[0], { mode: 'normal', matches: 1, wins: results?.winnerIds.includes(first!.session.playerId) ? 1 : 0 });
}, quick);

accountTest('against guests only, a match counts for the profile but gives no XP, and says why', async ({ browser }) => {
  const [rin, guest] = [browser(), browser()];
  await signUp(rin, 'Rin');
  const seats = await start([rin, guest], ['Rin', 'Meera'], { howToWin: 'clash' });
  await pick(seats);
  await skip(seats);
  await until('the news', () => xpOf(seats[0]!.player).length > 0);
  assert.deepEqual(xpOf(seats[0]!.player).map(({ gained, reason }) => [gained, reason]), [[0, 'no-opponent']]);
  const { level, record } = await profileOf(rin);
  assert.deepEqual([level.xp, record[0]?.matches], [0, 1]);
}, quick);

accountTest('a page that comes back, and a second tab, hear it again, and it still counted once', async ({ browser, data }) => {
  const [rin, kabir] = [browser(), browser()];
  await signUp(rin, 'Rin');
  await signUp(kabir, 'Kabir');
  const seats = await start([rin, kabir], ['Rin', 'Kabir'], { howToWin: 'clash' });
  await pick(seats);
  await skip(seats);
  const [mine] = seats;
  await until('the XP', () => xpOf(mine!.player).length > 0);
  const [update] = xpOf(mine!.player);
  for (let tab = 0; tab < 3; tab += 1) {
    const again = await rin.connect(mine!.session);
    await until('the same news', () => xpOf(again).length > 0);
    assert.deepEqual(xpOf(again), [update]);
  }
  // Kabir's session shows Kabir's own, whoever is signed in on that device.
  const other = await rin.connect(seats[1]!.session);
  await until('the news for that seat', () => xpOf(other).length > 0);
  assert.notDeepEqual(xpOf(other)[0]?.gained, update?.gained);
  assert.deepEqual(data().accounts.map(({ xp = 0 }) => xp).sort(), [20, 50]);
}, quick);

accountTest('while the database is away the page says later, and a restart still finds the match', async ({ browser, database, restart, data, matches, logs }) => {
  const [rin, kabir] = [browser(), browser()];
  await signUp(rin, 'Rin');
  await signUp(kabir, 'Kabir');
  const seats = await start([rin, kabir], ['Rin', 'Kabir'], { howToWin: 'clash' });
  await pick(seats);
  database.isConnected = false;
  await skip(seats);
  const [mine] = seats;
  await until('the news', () => xpOf(mine!.player).length > 0);
  assert.deepEqual(xpOf(mine!.player), [{ roomCode: mine!.session.roomCode, matchNumber: 1, status: 'later', gained: 0, reason: null, level: null, newTitles: [] }]);
  assert.equal(newest(seats).status, 'finished', 'the results don’t wait for it');

  await restart();
  database.isConnected = true;
  assert.equal(matches()[0]?.xpDue, true);
  const back = await rin.connect(mine!.session);
  await until('the XP', () => xpOf(back).some(({ status }) => status === 'added'));
  await until('the match to be settled', () => matches()[0]?.xpDue === false);
  assert.deepEqual(data().accounts.map(({ xp = 0 }) => xp).sort(), [20, 50]);

  // After another restart the room still knows it, without giving it again.
  await restart();
  const last = await rin.connect(mine!.session);
  await until('the news again', () => xpOf(last).length > 0);
  assert.deepEqual(xpOf(last).at(-1), xpOf(back).at(-1));
  assert.ok(statesOf(last).at(-1)?.players.every(({ rank }) => rank === 'rookie'));
  assert.deepEqual(data().accounts.map(({ xp = 0 }) => xp).sort(), [20, 50]);
  assert.ok(logs.some((line) => line.includes('could not be saved yet')));
}, quick);

accountTest('only an earned title can be shown, and rooms show it at once', async (world) => {
  const { browser } = world;
  const [rin, kabir] = [browser(), browser()];
  await signUp(rin, 'Rin');
  await signUp(kabir, 'Kabir');
  const host = await enter(rin, 'create_room', { username: 'Rin' });
  const friend = await enter(kabir, 'join_room', { roomCode: host.session.roomCode, username: 'Kabir' });
  const seats = [host, friend];
  const shown = () => statesOf(friend.player).at(-1)?.players[0]?.title;

  assert.equal((await rin.post('title', { title: 'no-mercy' })).code, 'TITLE_NOT_EARNED');
  await give(world, 'Rin', { titles: ['by-a-hair'] });
  assert.equal((await rin.post('title', { title: 'no-mercy' })).code, 'TITLE_NOT_EARNED');
  assert.equal((await kabir.post('title', { title: 'by-a-hair' })).code, 'TITLE_NOT_EARNED', 'someone else’s title');
  assert.equal((await browser().post('title', { title: 'by-a-hair' })).code, 'NOT_SIGNED_IN');
  for (const title of ['king', '__proto__', 5, ['by-a-hair'], { $ne: null }, undefined]) assert.equal((await rin.post('title', { title })).code, 'INVALID_REQUEST');
  assert.equal((await rin.post('title', { title: 'by-a-hair' }, { origin: 'https://evil.example' })).code, 'WRONG_PAGE');
  await settle(seats);
  assert.equal(shown(), null);

  const { reply } = await rin.post('title', { title: 'by-a-hair' });
  assert.ok(reply.ok && reply.data.account?.title === 'by-a-hair');
  await until('the friend to see the title', () => shown() === 'by-a-hair');
  assert.ok((await rin.post('title', { title: null })).reply.ok);
  await until('the title to go', () => shown() === null);
  assert.deepEqual((await profileOf(rin)).titles, ['by-a-hair'], 'it stays earned');
});

accountTest('a new rank shows by the name as soon as the results give it', async (world) => {
  const { browser } = world;
  const [rin, kabir] = [browser(), browser()];
  await signUp(rin, 'Rin');
  await signUp(kabir, 'Kabir');
  await give(world, 'Rin', { xp: 490 });
  const seats = await start([rin, kabir], ['Rin', 'Kabir'], { howToWin: 'clash' });
  await pick(seats);
  await skip(seats);
  await until('the new rank', () => statesOf(seats[1]!.player).at(-1)?.players[0]?.rank === 'challenger');
  assert.equal(xpOf(seats[0]!.player)[0]?.level?.level, 5);
}, quick);

accountTest('deleting an account removes its XP and its ID from everyone else’s', async (world) => {
  const { browser, data } = world;
  const [rin, kabir] = [browser(), browser()];
  await signUp(rin, 'Rin');
  await signUp(kabir, 'Kabir');
  const seats = await start([rin, kabir], ['Rin', 'Kabir'], { howToWin: 'clash' });
  await pick(seats);
  await skip(seats);
  await until('the XP', () => data().xpEvents.length === 2);
  const idOf = (name: string) => data().accounts.find(({ username }) => username === name)?._id ?? '';
  const [gone, kept] = [idOf('Rin'), idOf('Kabir')];
  await until('the news', () => xpOf(seats[0]!.player).length > 0);
  assert.ok((await seats[0]!.player.ask('leave_room')).ok);
  assert.ok((await rin.post('delete', { password: strongPassword })).reply.ok);
  assert.deepEqual(data().xpEvents.map(({ accountId, opponentIds }) => [accountId, opponentIds]), [[kept, []]]);
  assert.ok(!JSON.stringify(data()).includes(gone));
  await until('the name to go', () => {
    const player = statesOf(seats[1]!.player).at(-1)?.players[0];
    return player?.username === deletedName && player.rank === null && player.title === null;
  });
}, quick);

accountTest('with accounts off, no message says that there could be ranks', async ({ browser, matches }) => {
  const seats = await start([browser(), browser()], ['Rin', 'Kabir'], { howToWin: 'clash' });
  await pick(seats);
  await skip(seats);
  await settle(seats);
  for (const { player } of seats) {
    // The names of events and fields, not the whole text: a random token can have any letters in it.
    const names = player.messages.flatMap(namesIn);
    assert.ok(names.includes('room_state') && names.includes('ranking'));
    for (const name of ['xp_update', 'xp', 'gained', 'level', 'newTitles']) assert.ok(!names.includes(name), `a message has ${name}`);
    for (const state of statesOf(player)) for (const seat of state.players) assert.ok(!('rank' in seat) && !('title' in seat));
  }
  assert.ok(!(await browser().get('/api/config')).text.includes('accounts'));
  assert.equal(matches()[0]?.xpDue, false);
}, { ...quick, accounts: false });
