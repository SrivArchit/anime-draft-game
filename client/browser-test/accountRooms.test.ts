// Accounts and rooms in real Chrome: the name in a room, two tabs of one player, a guest with
// the same name, and what another website can do with a signed-in player's browser.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, test } from 'node:test';
import type { BrowserContext, Page, Request } from 'playwright-core';
import { button, checkNoPrivateKeys, heading, phoneHost, recordMessages, sees, startChrome, startGameServer, startPage, until, voteForOwnTeams } from './browser.ts';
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
  for (const word of ['accountId', 'hasGoogle', 'hasPassword', 'usernameKey', 'signedIn']) assert.ok(!everything.includes(word), word);

  // Out of the room, and still signed in.
  await me.goto(home);
  await button(me, 'Leave').first().click();
  await playsAs(me, 'Archit');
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
