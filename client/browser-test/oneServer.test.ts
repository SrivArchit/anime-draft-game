// The built page from the game server itself, as on the host: one address for everything, and
// a browser that refuses whatever the security headers don't allow.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { Page } from 'playwright-core';
import { buildPage, button, findActive, heading, pickSection, startChrome, startGameServer, waitForPicks } from './browser.ts';
import { fill, isGuest, openProfile, playsAs, press, signUp } from './signingIn.ts';

const { build } = await buildPage();
const game = await startGameServer({ hasAccounts: true, pageFolder: build.outDir });
const port = await game.start(5_470); // one of the addresses where the stand-in for Google has its button
const home = `http://localhost:${port}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 90_000 };

// Chrome says so in the console when it refuses something.
afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

async function open(path = ''): Promise<{ page: Page; asked: Set<string>; sockets: string[] }> {
  const page = await (await openWindow()).newPage();
  const asked = new Set<string>();
  const sockets: string[] = [];
  page.on('request', (request) => void asked.add(new URL(request.url()).host));
  page.on('websocket', (socket) => void sockets.push(new URL(socket.url()).host));
  await page.goto(home + path);
  await page.getByRole('heading', { level: 1 }).waitFor();
  return { page, asked, sockets };
}

test('a match on one address: the invite link, a refresh in the middle, and the sky', limit, async () => {
  const [host, friend] = [await open(), await open()];
  await host.page.getByLabel('Your name').fill('Rin');
  await button(host.page, 'Create room').click();
  await heading(host.page, 'Lobby').waitFor();
  const path = new URL(host.page.url()).pathname;
  assert.match(path, /^\/room\/[A-Z0-9]{6}$/);

  await friend.page.goto(home + path);
  await friend.page.getByLabel('Your name').fill('Kai');
  await button(friend.page, 'Join room').click();
  await heading(friend.page, 'Lobby').waitFor();
  await button(host.page, 'Start match').click();

  const pages = [host.page, friend.page];
  for (const picks of [1, 2, 3]) {
    const active = await findActive(pages);
    await pickSection(active).getByRole('button').last().click();
    await waitForPicks(pages, picks);
    await active.reload(); // the server has to know /room/CODE
    await waitForPicks([active], picks);
  }
  await host.page.locator('[data-sky]').waitFor(); // its code is a file of its own
  for (const { asked, sockets } of [host, friend]) {
    assert.deepEqual([...asked].sort(), ['example.com', `localhost:${port}`], 'only the game and its pictures');
    assert.ok(sockets.length > 0 && sockets.every((socket) => socket === `localhost:${port}`), 'the game runs over a WebSocket');
  }
});

test('signing in with a password and with Google, and a refresh on the profile', limit, async () => {
  const { page } = await open();
  await signUp(page, 'Mei');
  await openProfile(page, 'Mei');
  await page.reload();
  await page.getByRole('heading', { level: 1, name: 'Mei' }).waitFor();
  await button(page, 'Sign out').click();
  await isGuest(page);

  await button(page, 'Sign in').click();
  await press(page, 'Continue with Google');
  await heading(page, 'Choose a username').waitFor();
  await fill(page, { Username: 'Robin' });
  await press(page, 'Create account');
  await playsAs(page, 'Robin');
});

test('the browser runs no script and opens no frame that isn’t the game’s own', limit, async () => {
  const { page } = await open();
  const ran = await page.evaluate(async () => {
    const inline = document.createElement('script');
    inline.textContent = 'window.ran = true';
    document.head.append(inline);
    const strange = document.createElement('script');
    strange.src = 'https://example.com/script.js';
    await new Promise((resolve) => {
      strange.onload = strange.onerror = resolve;
      document.head.append(strange);
    });
    const sent = await fetch('https://example.com/collect').then(() => true, () => false);
    return { inline: 'ran' in window, sent };
  });
  assert.deepEqual(ran, { inline: false, sent: false });
  assert.ok(problems.splice(0).length >= 3, 'Chrome says what it refused');

  const other = await (await openWindow()).newPage();
  await other.route('https://evil.example/', (route) => route.fulfill({ contentType: 'text/html', body: `<iframe src="${home}/"></iframe>` }));
  await other.goto('https://evil.example/');
  await other.waitForTimeout(500);
  const [, frame] = other.frames();
  assert.equal(await frame?.getByRole('heading', { level: 1 }).count().catch(() => 0), 0, 'no other site can show the game');
  problems.splice(0);
});
