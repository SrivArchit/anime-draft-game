// A page that nobody uses closes its connection and comes back by itself, and a match keeps
// the screen on. In real Chrome, with a stand-in for the game server and Chrome's own clock
// moved forward.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, test } from 'node:test';
import type { Page } from 'playwright-core';
import { Server, type Socket } from 'socket.io';
import type { RoomState } from '@anime-draft/shared';
import { button, startChrome, startPage, until } from './browser.ts';
import { makeConfig, makeScreens, makeShowcase, roomCode } from './madeUpRooms.ts';

/** Everything that reached the server, plain requests and messages. */
const traffic: string[] = [];
let state: RoomState | null = null;
let isDown = false;
const http = createServer((_request, response) => response.writeHead(503).end());
// Chrome's clock jumps ahead of the server's, so without this the page would miss a ping.
const io = new Server(http, { pingInterval: 24 * 60 * 60_000, allowRequest: (_request, answer) => answer(null, !isDown) });
io.on('connection', (socket: Socket) => {
  traffic.push('connect');
  if (socket.handshake.auth.token && state) socket.emit('room_state', state);
  socket.onAny((event, _payload, reply) => {
    traffic.push(event);
    reply(event === 'create_room' ? { ok: false, error: { code: 'RATE_LIMITED', message: 'The server heard you.' } } : { ok: true, data: {} });
  });
});
await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
after(() => io.close());

const home = `http://localhost:${await startPage((http.address() as AddressInfo).port)}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 60_000 };
const minutes = (count: number) => count * 60_000;
/** What the connection's own line says. While it is empty, it isn't on the page at all. */
const status = (page: Page) => page.locator('p[role=status]').first().textContent();
const connections = () => io.engine.clientsCount;

afterEach(() => {
  isDown = false;
  problems.splice(0); // a server that is away gives errors in the console
});

async function openPage(session?: object): Promise<Page> {
  // Without pings, the server never notices a page that closed before its connection became a
  // WebSocket. Such a connection of the test before would be counted here.
  for (const connection of Object.values((io.engine as unknown as { clients: Record<string, { close: (discard: boolean) => void }> }).clients)) connection.close(true);
  await until('a server without connections', async () => connections() === 0);
  const window = await openWindow();
  await window.route('**/api/config', (route) => {
    traffic.push('config');
    return route.fulfill({ json: makeConfig(10) });
  });
  await window.route('**/api/showcase*', (route) => {
    traffic.push('showcase');
    return route.fulfill({ json: makeShowcase(12) });
  });
  await window.route('https://res.cloudinary.com/**', (route) => route.fulfill({ status: 404 }));
  const page = await window.newPage();
  await page.clock.install();
  await page.addInitScript((saved) => {
    if (saved) sessionStorage.setItem('anime-draft-session', saved);
    // Chrome without a window has no screen to keep on, so this only writes down what is asked for.
    const asked: string[] = [];
    Object.assign(window, { asked });
    const request = async () => {
      asked.push('on');
      const lock = { released: false, release: async () => void ((lock.released = true), asked.push('off')) };
      return lock;
    };
    Object.defineProperty(navigator, 'wakeLock', { value: { request } });
  }, session ? JSON.stringify(session) : null);
  await page.goto(home);
  return page;
}

/** As if the tab were behind another one, or in front again. */
const setHidden = (page: Page, isHidden: boolean) =>
  page.evaluate((hidden) => {
    Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, isHidden);

test('an untouched start page sends nothing after 10 minutes, and a tap on its button still counts', limit, async () => {
  const page = await openPage();
  await until('a connection', async () => connections() === 1);
  await page.getByLabel('Your name').fill('Archit');
  await page.clock.fastForward(minutes(9));
  assert.equal(connections(), 1);
  await page.clock.fastForward(minutes(1) + 1_000);
  await until('no connection', async () => connections() === 0);

  traffic.length = 0;
  await page.clock.fastForward(minutes(30));
  await page.waitForTimeout(500);
  assert.deepEqual([traffic, connections()], [[], 0], 'nothing in half an hour');
  assert.equal(await status(page), '', 'and the page shows nothing');
  assert.equal(await button(page, 'Create room').isEnabled(), true);

  // The first tap on a phone is both: it wakes the page, and it means the button.
  await button(page, 'Create room').dispatchEvent('pointerdown');
  await button(page, 'Create room').dispatchEvent('click');
  await page.getByText('The server heard you.').waitFor();
  assert.equal(traffic.filter((event) => event === 'create_room').length, 1);
  assert.equal(connections(), 1);
  await page.context().close();
});

test('a hidden tab rests after 2 minutes, and connects when it shows again', limit, async () => {
  const page = await openPage();
  await until('a connection', async () => connections() === 1);
  await setHidden(page, true);
  await page.clock.fastForward(minutes(2) + 1_000);
  await until('no connection', async () => connections() === 0);
  await setHidden(page, false);
  await until('a connection again', async () => connections() === 1);
  await page.context().close();
});

test('waking a server that sleeps says so after 4 seconds, and the page connects by itself', limit, async () => {
  const page = await openPage();
  await until('a connection', async () => connections() === 1);
  await page.clock.fastForward(minutes(10) + 1_000);
  await until('no connection', async () => connections() === 0);
  isDown = true;
  await page.mouse.move(40, 40);
  assert.equal(await status(page), '');
  await page.clock.runFor(4_100);
  await page.getByText('The server was asleep. Waking it takes about a minute.').waitFor();
  assert.equal(await button(page, 'Create room').isEnabled(), false);
  isDown = false;
  await page.clock.runFor(5_000);
  await until('a connection', async () => connections() === 1);
  await until('no text', async () => (await status(page)) === '');
  await page.context().close();
});

test('a page in a room never rests, and a match keeps the screen on until its results', limit, async () => {
  const screens = makeScreens(10);
  const stateOf = (name: string) => screens.find((screen) => screen.name === name)!;
  const draft = stateOf('draft-your-turn');
  state = draft.state!;
  const page = await openPage({ roomCode, playerId: draft.myId, token: 'a'.repeat(43) });
  await page.getByRole('heading', { level: 1, name: 'Draft' }).waitFor();
  const asked = () => page.evaluate(() => (window as unknown as { asked: string[] }).asked);
  await until('the screen to stay on', async () => (await asked()).join() === 'on');
  await setHidden(page, true);
  await page.clock.fastForward(minutes(15));
  assert.equal(connections(), 1);
  await setHidden(page, false);

  io.emit('room_state', { ...stateOf('results-win').state!, version: state.version + 1 });
  await until('the lock to end', async () => (await asked()).join() === 'on,off');
  await page.context().close();
});
