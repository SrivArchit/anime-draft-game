// npm run screens. Takes a picture of every page at every size, with made-up rooms.
//
//   npm run screens                  every page
//   npm run screens -- draft         only pages with "draft" in their name
//   npm run screens -- draft,lobby   pages with either word in their name
//   npm run screens -- sky           only the sky, without the page in front of it
//   npm run screens -- draft 826x690 only those pages, and only at that size
//
// The pictures go to client/browser-test/screens, which git ignores. Every run empties
// that folder first. It also says which pages scroll sideways, at these sizes and on a
// 360px phone.

import { mkdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { BrowserContext, Page } from 'playwright-core';
import { Server } from 'socket.io';
import { accountScreens, makeAccountsConfig, refuseRoom, serveAccounts } from './accountScreens.ts';
import { dailyMustFit, dailyScreens } from './dailyScreens.ts';
import { phoneHost, startChrome, startPage, turnOffWebgl } from './browser.ts';
import { makeConfig, makeScreens, makeShowcase, otherCode, roomCode, type Screen } from './madeUpRooms.ts';
import { makeTowerScreens, towerScreens } from './towerScreens.ts';
import { xpScreens } from './xpScreens.ts';

const wanted = (process.argv[2] ?? '').split(',');
const [, onlyWidth, onlyHeight] = /^(\d+)x(\d+)$/.exec(process.argv[3] ?? '') ?? [];
const sizes = onlyWidth
  ? [{ width: Number(onlyWidth), height: Number(onlyHeight) }]
  : [
      { width: 1528, height: 732 },
      { width: 1280, height: 800 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
      { width: 390, height: 664 },
    ];
const smallest = { width: 360, height: 740 };
const folder = fileURLToPath(new URL('./screens/', import.meta.url));

// --- A stand-in for the game server. It shows one screen at a time -------------------

let current: Screen | null = null;
let isDown = false;
const http = createServer((_request, response) => response.writeHead(503).end());
const io = new Server(http);
io.use((_socket, next) => (isDown ? next(new Error('down')) : next()));
io.on('connection', (socket) => {
  // A player left out of a rematch has the results first, then the ending.
  if (current?.state) socket.emit('room_state', current.state);
  if (current?.sideState) socket.emit('side_state', current.sideState);
  if (current?.xpUpdate) socket.emit('xp_update', current.xpUpdate);
  if (current?.ending) socket.emit('session_ended', { reason: current.ending });
  for (const reaction of current?.reactions ?? []) socket.emit('reaction', reaction);
  for (const event of ['create_room', 'join_room']) {
    socket.on(event, (_payload, reply) => void (current?.accounts?.refusesRoom && reply(refuseRoom(current.accounts.refusesRoom))));
  }
  // The page times these. One with no answer makes it say "Slow connection".
  socket.on('check_connection', (_payload, reply) => {
    if (current?.then !== 'slow connection') reply({ ok: true, data: {} });
  });
});
await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));

const pagePort = await startPage((http.address() as AddressInfo).port);
const home = `http://localhost:${pagePort}`;
const { openWindow, problems } = await startChrome();

/** A plain figure in the size that the link asks for, so a wrong crop is easy to see. */
function drawPicture(url: string): string {
  const [, width = '480', height = '640'] = /w_(\d+),h_(\d+)/.exec(url) ?? [];
  const colours = ['#7b4fae', '#8b2635', '#5d5270', '#a96be4', '#4c4259'];
  const colour = colours[Number(url.at(-1)) % colours.length];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 100 ${(100 * Number(height)) / Number(width)}">
    <rect width="100%" height="100%" fill="${colour}"/><circle cx="50" cy="42" r="20" fill="#e6d8ee"/><path d="M8 140c0-50 20-68 42-68s42 18 42 68z" fill="#15121b"/></svg>`;
}

async function prepare(window: BrowserContext, count: number): Promise<void> {
  await window.route('**/api/config', (route) => {
    const accounts = current?.accounts && { accounts: makeAccountsConfig(current.accounts.hasGoogle) };
    return route.fulfill({ json: { ...makeConfig(count), ...accounts } });
  });
  await serveAccounts(window, () => current?.accounts);
  await window.route('**/api/showcase**', (route) => route.fulfill({ json: makeShowcase() })); // the lobby asks with its anime
  await window.route('https://res.cloudinary.com/**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/missing')) return route.fulfill({ status: 404 });
    return route.fulfill({ contentType: 'image/svg+xml', body: drawPicture(url) });
  });
}

async function open(window: BrowserContext, screen: Screen): Promise<Page> {
  current = screen;
  isDown = false;
  const page = await window.newPage();
  if (screen.myId) {
    const session = JSON.stringify({ roomCode, playerId: screen.myId, token: 'a'.repeat(43) });
    await page.addInitScript((saved) => sessionStorage.setItem('anime-draft-session', saved), session);
  }
  if (screen.myVote && screen.state) {
    const choices = JSON.stringify({ roomCode, matchNumber: screen.state.matchNumber, flags: {}, vote: screen.myVote });
    await page.addInitScript((saved) => sessionStorage.setItem('anime-draft-choices', saved), choices);
  }
  if (screen.onlySky === 'plain') await page.addInitScript(turnOffWebgl);
  const { path = '', isOnWifi = false, steps } = screen.accounts ?? {};
  await page.goto(screen.then === 'open another invite' ? `${home}/room/${otherCode}` : `${isOnWifi ? home.replace('localhost', phoneHost) : home}${path}`);
  await page.getByRole('heading', { level: 1 }).waitFor();
  await steps?.(page);
  if (screen.then === 'open how to play') await page.getByRole('button', { name: 'How to play' }).click();
  if (screen.then === 'ask to leave') await page.getByRole('button', { name: 'Leave match' }).click();
  if (screen.then === 'choose a player') await page.getByRole('button', { name: 'Kabir' }).click();
  if (screen.then === 'change the rematch') await page.getByRole('button', { name: 'Change' }).click();
  if (screen.then === 'flag a card') await page.locator('[aria-haspopup=dialog][aria-label*="feel wrong"]').nth(2).click();
  // A free card: large in the middle on a laptop, in a panel elsewhere.
  if (screen.then === 'open a card') await page.locator('section[aria-labelledby="open-cards-title"] button:not([aria-label*="taken by"])').nth(4).click();
  // A laptop shows the rounds beside the cards, so the button is only on smaller screens.
  if (screen.then === 'see the rounds') {
    const button = page.getByRole('button', { name: 'See the rounds' });
    if (await button.isVisible()) await button.click();
  }
  if (screen.then === 'open luck or skill') {
    const button = page.getByRole('button', { name: 'Luck or skill?' });
    if (await button.isVisible()) await button.click();
  }
  // In a Mega draft on a phone the emoji are in the sound panel. Everywhere else they have their own button.
  if (screen.then === 'open reactions') await page.getByRole('button', { name: /^(Reactions|Sound and reactions)/ }).filter({ visible: true }).first().click();
  if (screen.then === 'slow connection') await page.getByText('Slow connection').waitFor();
  if (screen.then === 'lose connection') {
    isDown = true;
    io.disconnectSockets(true);
    await page.getByText('Reconnecting', { exact: true }).waitFor(); // the page's own notice, not a friend's status
  }
  await page.evaluate(() => document.fonts.ready);
  if (screen.onlySky !== 'plain') for (const canvas of await page.locator('canvas').all()) await canvas.waitFor();
  if (screen.onlySky) await page.addStyleTag({ content: '#root > :not([aria-hidden]) { visibility: hidden; }' });
  // A picture of the whole page would show the phone's Start button where the first screen ends.
  await page.addStyleTag({ content: '[class*="sticky"] { position: static !important; }' });
  await page.waitForTimeout(400); // pictures fade in
  return page;
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const overflowDown = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
/** These pages must fit the window from 390 x 664 up, without scrolling. A Mega draft, a Bid war and the Clash fit every size here. */
const mustFit = (full: string, { width, height }: { width: number; height: number }, name = full.replace(/^reactions-/, '')) =>
  name.startsWith('tower') || name.startsWith('mega') || name.startsWith('bid') || name.startsWith('clash') || ((name.startsWith('results') || name.startsWith('vote') || dailyMustFit(name)) && width >= 390 && height >= 664);
/** A Mega draft, a Bid war and the Clash must also fit a phone held sideways, and the smallest phone. */
const moreSizes = (full: string, name = full.replace(/^reactions-/, '')) => ((name.startsWith('tower') || name.startsWith('landing') || name.includes('mega') || name.startsWith('bid') || name.startsWith('clash')) && !onlyWidth ? [{ width: 667, height: 325 }, { width: 360, height: 640 }] : []);

await rm(folder, { recursive: true, force: true });
await mkdir(folder, { recursive: true });

let pictures = 0;
for (const count of [10, 9, 8]) {
  const window = await openWindow({ hasSound: true }); // so the sound button looks as it first does
  await prepare(window, count);
  for (const screen of [...makeScreens(count), ...(count === 10 ? [...accountScreens, ...dailyScreens, ...xpScreens, ...towerScreens] : makeTowerScreens(count))]) {
    if (!wanted.some((word) => screen.name.includes(word)) || (count < 10 && !screen.everyCount && !screen.name.startsWith('tower'))) continue;
    if (screen.onlySky && !wanted.some((word) => word.startsWith('sky'))) continue; // the other pictures show the sky too
    const name = screen.everyCount ? `${screen.name}-${count}` : screen.name;
    for (const size of onlyWidth ? sizes : [...sizes, ...moreSizes(name), smallest]) {
      const page = await open(window, screen); // a new page each time, so every countdown starts again
      await page.setViewportSize(size);
      await page.waitForTimeout(400); // the moon moves to its new place
      const tooWide = await overflow(page);
      if (tooWide > 0) console.log(`${name} is ${tooWide}px too wide at ${size.width}px`);
      const tooTall = mustFit(name, size) ? await overflowDown(page) : 0;
      if (tooTall > 0) console.log(`${name} scrolls by ${tooTall}px at ${size.width} x ${size.height}`);
      if (size !== smallest) {
        await page.screenshot({ path: `${folder}${name}-${size.width}x${size.height}.png`, fullPage: !screen.onlySky });
        pictures += 1;
      }
      await page.close();
    }
  }
  await window.close();
}
for (const problem of new Set(problems)) console.log(`Error in the browser: ${problem}`);
console.log(`Saved ${pictures} pictures in client/browser-test/screens.`);
process.exit(pictures === 0 || problems.length > 0 ? 1 : 0);
