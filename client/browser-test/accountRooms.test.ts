// Accounts and rooms in real Chrome: the name in a room, XP and ranks after a match, two tabs
// of one player, a guest with the same name, and what another website can do with a
// signed-in player's browser.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, test } from 'node:test';
import type { BrowserContext, Page, Request } from 'playwright-core';
import { titles } from '../../server/src/config/game.ts';
import { changeAccount } from '../../server/test/restart/fileAccounts.ts';
import { button, checkNoPrivateKeys, heading, phoneHost, readMessages, recordMessages, sees, startChrome, startGameServer, startPage, until, voteForOwnTeams } from './browser.ts';
import { pick } from './playing.ts';
import { fill, isGuest, openProfile, playsAs, press, signIn, signUp, strongPassword } from './signingIn.ts';

const game = await startGameServer({ hasAccounts: true });
const home = `http://localhost:${await startPage(await game.start())}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 120_000 };

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

async function openTab(window: BrowserContext, address = home): Promise<Page> {
  const page = await window.newPage();
  await page.goto(address);
  await page.getByRole('heading', { level: 1 }).waitFor();
  return page;
}
/** What Chrome tells a tab when the player comes back to it. */
const comeBack = (page: Page) => page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')));
const players = (page: Page) => page.locator('[data-lobby-panel] li');
const isInLobby = async (page: Page, name: string) => {
  await heading(page, 'Lobby').waitFor();
  await until(`${name} in the lobby`, async () => (await players(page).filter({ hasText: name }).count()) === 1);
};

test('the leak check lets only an account’s rank through, and only in the list of players', () => {
  const check = (state: object) => () => checkNoPrivateKeys([`42${JSON.stringify(['room_state', { status: 'voting', results: null, ...state }])}`], 1);
  assert.doesNotThrow(check({ players: [{ username: 'Vivi', rank: 'rookie' }, { username: 'Guest', rank: null }] }));
  const leaks = [{ players: [{ rank: 1 }] }, { players: [{ rank: '1' }] }, { rank: 'rookie' }, { ranking: [{ rank: null }] }, { players: [{ build: { rank: 'rookie' } }] }, { players: [{ score: null }] }];
  for (const leak of leaks) assert.throws(check(leak), /LEAK CHECK/, JSON.stringify(leak));
});

test('a signed-in player and a guest play a whole match, and nothing about the account reaches anyone', limit, async () => {
  const [mine, friends] = [await openWindow(), await openWindow()];
  const [me, friend] = [await openTab(mine), await friends.newPage()];
  const received: string[] = [];
  recordMessages(friend, received);
  await signUp(me, 'Archit');
  await button(me, 'Create room').click();
  await isInLobby(me, 'Archit');

  await friend.goto(me.url());
  await friend.getByLabel('Your name').fill('Guest');
  await button(friend, 'Join room').click();
  await isInLobby(friend, 'Archit');
  await button(me, 'Start match').click();
  for (const page of [me, friend]) await heading(page, 'Draft').waitFor();
  await me.reload(); // the seat comes back with its own secret, not with the account
  await heading(me, 'Draft').waitFor();
  for (let turn = 0; turn < 20; turn += 1) await pick([me, friend]);
  await voteForOwnTeams([me, friend]);
  checkNoPrivateKeys(received, 20);
  const everything = received.join();
  for (const word of ['accountId', 'hasGoogle', 'hasPassword', 'usernameKey', 'signedIn', 'xp_update']) assert.ok(!everything.includes(word), word);

  // The guest sees a rank, but nothing about XP. Against a guest there is none.
  await sees(me.locator('[data-xp]'), 'No XP: it needs a signed-in opponent.');
  assert.equal(await friend.locator('[data-xp]').count(), 0);

  // Out of the room, and still signed in. The match counts on the profile all the same.
  await me.goto(home);
  await button(me, 'Leave').first().click();
  await playsAs(me, 'Archit');
  await openProfile(me, 'Archit');
  await sees(me, 'Level 1');
  await sees(me.locator('[data-record=normal]').getByRole('cell').first(), /^1$/);
});

test('two signed-in players both get XP, and a rank and title show in the next room', limit, async () => {
  const [mine, theirs] = [await openWindow(), await openWindow()];
  const [me, friend] = [await openTab(mine), await openTab(theirs)];
  const received = { me: [] as string[], friend: [] as string[] };
  await signUp(me, 'Vivi');
  await signUp(friend, 'Franky');
  recordMessages(me, received.me);
  recordMessages(friend, received.friend);
  await me.reload(); // so that the new connection is recorded from its start
  await friend.reload();
  await playsAs(me, 'Vivi');
  await button(me, 'Create room').click();
  await isInLobby(me, 'Vivi');
  await friend.goto(me.url());
  await button(friend, 'Join room').click();
  for (const page of [me, friend]) {
    await isInLobby(page, 'Franky');
    await until('both ranks', async () => (await page.locator('[data-rank]').count()) === 2);
    await sees(page.locator('[data-rank]').first(), 'Rookie');
  }
  await button(me, 'Start match').click();
  for (const page of [me, friend]) await heading(page, 'Draft').waitFor();
  for (let turn = 0; turn < 20; turn += 1) await pick([me, friend]);
  await voteForOwnTeams([me, friend]);

  // Everyone gets their own news. The winner has 50 XP and level 2, the other one 20, and a draw gives both 50.
  type News = { gained?: number; level?: { level: number; xp: number } | null; newTitles?: string[] };
  const newsOf = (messages: string[]) =>
    readMessages(messages)
      .filter(({ content }) => content[0] === 'xp_update')
      .map(({ content }) => content[1] as News);
  const state = readMessages(received.me).findLast(({ content }) => content[0] === 'room_state')!.content[1] as { results: { winnerIds: string[] }; players: { playerId: string; username: string }[] };
  const titlesOf: Record<string, string[]> = {};
  for (const [page, name, messages] of [[me, 'Vivi', received.me], [friend, 'Franky', received.friend]] as const) {
    const id = state.players.find(({ username }) => username === name)!.playerId;
    const gained = state.results.winnerIds.includes(id) ? 50 : 20;
    await sees(page.locator('[data-xp]'), `+${gained} XP`);
    await until('one level', async () => (await page.locator('[data-xp]').getByText(`Level ${gained === 50 ? 2 : 1}`, { exact: true }).count()) === 1);
    assert.equal(await page.getByText('Level up!').count(), gained === 50 ? 1 : 0, name);
    const news = newsOf(messages).filter((update) => update.gained);
    assert.equal(news.length, 1, `${name} hears it once`);
    assert.equal(news[0]?.level?.xp, gained, `${name} hears only their own XP`);
    titlesOf[name] = news[0]?.newTitles ?? [];
  }

  // A reload brings the same news again, and adds nothing.
  await me.reload();
  await me.locator('[data-xp]').getByText(/^\+(50|20) XP$/).waitFor();
  const own = newsOf(received.me).filter((update) => update.gained);
  assert.deepEqual(own.at(-1), own[0]);

  // The profile has the XP, the match, and only the titles that the match brought.
  await me.goto(home);
  await button(me, 'Leave').first().click();
  await playsAs(me, 'Vivi');
  await openProfile(me, 'Vivi');
  await sees(me, `${own[0]!.level!.xp} XP`);
  await sees(me.locator('[data-record=normal]').getByRole('cell').first(), /^1$/);
  await me.locator('li[data-title]').first().waitFor();
  assert.equal(await me.locator('li[data-title]').count(), titles.length);
  assert.equal(await me.locator('li[data-title] button').count(), titlesOf.Vivi!.length);
});

test('a title that a player earned can be shown and hidden, and the room sees it', limit, async () => {
  const page = await openTab(await openWindow());
  await signUp(page, 'Zoro');
  changeAccount(game.folder, 'Zoro', { titles: ['no-mercy', 'by-a-hair'] }); // as after some matches
  await page.reload();
  await openProfile(page, 'Zoro');
  const title = (key: string) => page.locator(`li[data-title=${key}]`).getByRole('button');
  assert.equal(await page.locator('li[data-title] button').count(), 2, 'only those that the player has');
  await title('by-a-hair').click();
  await until('it shows', async () => (await title('by-a-hair').getAttribute('aria-pressed')) === 'true');
  await sees(page.locator('[data-badge]'), 'By a Hair');
  await title('no-mercy').click(); // one at a time
  await until('the other one shows', async () => (await title('no-mercy').getAttribute('aria-pressed')) === 'true');
  assert.equal(await title('by-a-hair').getAttribute('aria-pressed'), 'false');

  await page.goto(home);
  await button(page, 'Create room').click();
  await isInLobby(page, 'Zoro');
  await sees(players(page).locator('[data-title]'), 'No Mercy');
  await button(page, 'Leave room').click();
  await playsAs(page, 'Zoro');
  await openProfile(page, 'Zoro');
  await title('no-mercy').click();
  await until('none shows', async () => (await title('no-mercy').getAttribute('aria-pressed')) === 'false');
  await page.goto(home);
  await button(page, 'Create room').click();
  await isInLobby(page, 'Zoro');
  assert.equal(await players(page).locator('[data-title]').count(), 0);
});

test('one account can’t take two seats in a room, but a second tab can play as a guest', limit, async () => {
  const window = await openWindow();
  const first = await openTab(window);
  await signUp(first, 'Kabir');
  await button(first, 'Create room').click();
  await isInLobby(first, 'Kabir');

  const second = await openTab(window, first.url());
  await playsAs(second, 'Kabir');
  await button(second, 'Join room').click();
  await sees(second, 'You’re already in that room, in another tab or on another device.');
  await button(second, 'Play as a guest').click();
  assert.equal(await second.evaluate(() => document.activeElement?.id), 'username');
  await second.getByLabel('Your name').fill('Kabir 2');
  await button(second, 'Join room').click();
  await isInLobby(second, 'Kabir 2');

  // While one is in a room, the account can't be deleted.
  const third = await openTab(window);
  await openProfile(third, 'Kabir');
  await button(third, 'Delete my account').click();
  await fill(third, { 'Your password': strongPassword });
  await press(third, 'Delete my account');
  await sees(third, 'You’re still in a room, maybe in another tab. Leave it first.');
});

test('when a guest in the room has your name, you hear it and can join under another one', limit, async () => {
  const [mine, theirs] = [await openWindow(), await openWindow()];
  const me = await openTab(mine);
  await signUp(me, 'Nami');
  const guest = await openTab(theirs);
  await guest.getByLabel('Your name').fill('nami'); // guests may use an account's name
  await button(guest, 'Create room').click();
  await isInLobby(guest, 'nami');

  await me.goto(guest.url());
  await playsAs(me, 'Nami');
  await button(me, 'Join room').click();
  await sees(me, 'A guest in that room is using your name.');
  await button(me, 'Play as a guest').click();
  await button(me, 'Play as Nami instead').click();
  await playsAs(me, 'Nami');
  await button(me, 'Join room').click();
  await button(me, 'Play as a guest').click();
  assert.equal(await me.getByRole('alert').count(), 0, 'the old problem is gone');
  await me.getByLabel('Your name').fill('Nami the 2nd');
  await button(me, 'Join room').click();
  await isInLobby(me, 'Nami the 2nd');
  await button(me, 'Leave room').click();
  await playsAs(me, 'Nami');
});

test('signing in, a new password and signing out reach the other tabs, and nobody loses a seat', limit, async () => {
  const window = await openWindow();
  const [first, second, third] = [await openTab(window), await openTab(window), await openTab(window)];
  await signUp(first, 'Robin');
  await isGuest(second); // it hasn't heard of it yet
  await comeBack(second);
  await playsAs(second, 'Robin');
  await button(second, 'Create room').click();
  await isInLobby(second, 'Robin');
  // The second tab's own connection knows the account, or the server would take this for a guest.
  await first.goto(second.url());
  await playsAs(first, 'Robin');
  await button(first, 'Join room').click();
  await sees(first, 'You’re already in that room, in another tab or on another device.');

  // A new password gives the browser a new cookie. The third tab's connection still has the old one.
  await comeBack(third);
  await playsAs(third, 'Robin');
  await openProfile(first, 'Robin');
  await button(first, 'Change password').click();
  await fill(first, { 'Current password': strongPassword, 'New password': 'nine quiet lanterns' });
  await press(first, 'Save password');
  await sees(first, 'Your password is changed. Every other device is signed out.');
  await button(third, 'Create room').click();
  await isInLobby(third, 'Robin');

  // Signed out, the seats stay. The start page then belongs to a guest.
  await button(first, 'Sign out').click();
  await isGuest(first);
  await comeBack(second);
  await isInLobby(second, 'Robin');
  await second.reload();
  await isInLobby(second, 'Robin');
  await button(second, 'Leave room').click();
  await isGuest(second);
  await second.getByLabel('Your name').fill('Guest');
  await button(second, 'Create room').click();
  await isInLobby(second, 'Guest');
});

// --- Another website -------------------------------------------------------------------------

test('another website can do nothing with a signed-in player’s browser', limit, async () => {
  // It runs on this computer too, so Chrome lets it call the game. Only the game itself refuses.
  const site = createServer((_request, response) => response.setHeader('content-type', 'text/html').end('<h1>Another website</h1>'));
  await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
  after(() => site.close());
  const address = `http://${phoneHost}:${(site.address() as AddressInfo).port}`;

  const window = await openWindow();
  const me = await openTab(window);
  await signUp(me, 'Jinbe');
  assert.equal((await window.cookies(home)).length, 1);

  const other = await window.newPage();
  const asked: Request[] = [];
  other.on('request', (request) => void (new URL(request.url()).origin === home && asked.push(request)));
  await other.goto(address);
  const got = await other.evaluate(async (game) => {
    const tryTo = async (action: () => Promise<unknown>): Promise<unknown> => action().catch((error: unknown) => (error as Error).name);
    const post = (path: string, body: object) =>
      fetch(`${game}/api/account/${path}`, { method: 'POST', mode: 'no-cors', credentials: 'include', body: JSON.stringify(body) }).then((response) => response.type);
    const socket = (path: string) =>
      new Promise((resolve) => {
        const connection = new WebSocket(`${game.replace('http', 'ws')}${path}`);
        connection.onopen = () => resolve('open');
        connection.onerror = () => resolve('refused');
      });
    return {
      account: await tryTo(() => fetch(`${game}/api/account`, { credentials: 'include' }).then((response) => response.text())),
      signOut: await tryTo(() => post('sign-out-everywhere', {})),
      delete: await tryTo(() => post('delete', { password: 'seven purple kites' })),
      polling: await tryTo(() => fetch(`${game}/socket.io/?EIO=4&transport=polling`, { credentials: 'include' }).then((response) => response.text())),
      socket: await socket('/socket.io/?EIO=4&transport=websocket'),
    };
  }, home);
  // It never sees an answer, and no connection opens.
  assert.deepEqual(got, { account: 'TypeError', signOut: 'opaque', delete: 'opaque', polling: 'TypeError', socket: 'refused' });
  // Chrome says in its console that it kept both answers from the page.
  assert.equal(problems.splice(0).filter((text) => text.includes('blocked by CORS policy')).length, 2);
  for (const path of ['sign-out-everywhere', 'delete']) {
    const request = asked.find((one) => one.url().endsWith(`/api/account/${path}`));
    assert.equal((await request?.response())?.status(), 403, path);
  }
  assert.equal(asked.length, 4, 'every request really left the browser');
  for (const request of asked) assert.equal((await request.allHeaders()).cookie, undefined, 'Chrome keeps the cookie to our own page');

  // A form sends the whole tab there, which is the most a website can do.
  await other.goto(address);
  await other.evaluate((action) => {
    const form = Object.assign(document.createElement('form'), { method: 'post', action });
    document.body.append(form);
    form.submit();
  }, `${home}/api/account/sign-out`);
  await until('the answer to the form', async () => (await other.locator('body').innerText()).includes('WRONG_PAGE'));

  await me.reload();
  await playsAs(me, 'Jinbe');
  await me.locator('[data-player]').waitFor();
  const again = await openTab(await openWindow());
  await signIn(again, 'Jinbe'); // the account is still there
  await playsAs(again, 'Jinbe');
});
