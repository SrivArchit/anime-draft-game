// Everything about accounts at every size: the start page, the windows, the profile and the daily questions, in
// real Chrome with a stand-in for the server.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, test } from 'node:test';
import type { Page } from 'playwright-core';
import { Server } from 'socket.io';
import { accountScreens, makeAccountsConfig, refuseRoom, serveAccounts } from './accountScreens.ts';
import { dailyMustFit, dailyScreens } from './dailyScreens.ts';
import { phoneHost, resize, startChrome, startPage, until } from './browser.ts';
import { makeConfig, makeShowcase, type Screen } from './madeUpRooms.ts';

let current: Screen | null = null;
const http = createServer((_request, response) => response.writeHead(503).end());
const io = new Server(http);
io.on('connection', (socket) => {
  socket.on('check_connection', (_payload, reply) => reply({ ok: true, data: {} }));
  for (const event of ['create_room', 'join_room']) {
    socket.on(event, (_payload, reply) => void (current?.accounts?.refusesRoom && reply(refuseRoom(current.accounts.refusesRoom))));
  }
});
await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
after(() => io.close());

const home = `http://localhost:${await startPage((http.address() as AddressInfo).port)}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 300_000 };

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

async function open(screen: Screen, isTouch = true): Promise<Page> {
  current = screen;
  const { path = '', isOnWifi = false, steps, hasGoogle } = screen.accounts ?? {};
  const window = await openWindow({ isTouch });
  await window.route('**/api/config', (route) => route.fulfill({ json: { ...makeConfig(10), accounts: makeAccountsConfig(hasGoogle) } }));
  await window.route('**/api/showcase', (route) => route.fulfill({ json: makeShowcase() }));
  await window.route('https://res.cloudinary.com/**', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>' }),
  );
  await serveAccounts(window, () => current?.accounts);
  const page = await window.newPage();
  await page.emulateMedia({ reducedMotion: 'reduce' }); // no card turns while it is measured
  await page.goto((isOnWifi ? home.replace('localhost', phoneHost) : home) + path);
  await page.getByRole('heading', { level: 1 }).waitFor();
  await steps?.(page);
  await page.getByText('Loading today’s questions…').waitFor({ state: 'hidden' });
  await page.evaluate(() => document.fonts.ready);
  return page;
}

/**
 * What is wrong with this page at this size. Empty when all is well: nothing scrolls
 * sideways or is cut off, every text is at least 13px and every tap at least 44px, an open
 * window is inside the screen, and the buttons at the top cover nothing.
 */
const findProblems = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];
    // Only for a screen reader, at every size or only at this one.
    const isOnlyRead = (element: Element) => element.closest('.sr-only') !== null || getComputedStyle(element).clipPath === 'inset(50%)';
    const isShown = (element: Element) => !isOnlyRead(element) && element.checkVisibility() && element.getBoundingClientRect().width > 0;
    const nameOf = (element: Element) => `"${(element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 30)}"`;
    const window = document.querySelector('dialog[open]');
    const place = window ?? document.querySelector('main')!;

    if (document.documentElement.scrollWidth > innerWidth) found.push('the page scrolls sideways');
    if (window) {
      const box = window.getBoundingClientRect();
      if (box.left < 0 || box.top < 0 || box.right > innerWidth + 0.5 || box.bottom > innerHeight + 0.5) found.push('the window is not inside the screen');
      if (window.scrollWidth > window.clientWidth) found.push('the window scrolls sideways');
      if (window.scrollHeight > window.clientHeight + 1 && getComputedStyle(window).overflowY !== 'auto') found.push('the window is cut off');
    }
    for (const element of place.querySelectorAll('*')) {
      if (!isShown(element)) continue;
      const hasText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
      if (hasText && parseFloat(getComputedStyle(element).fontSize) < 13) found.push(`${nameOf(element)} is too small to read`);
      if (hasText && element.scrollWidth > element.clientWidth + 2 && getComputedStyle(element).display !== 'inline') found.push(`${nameOf(element)} is cut off`);
    }
    for (const element of place.querySelectorAll('button, input')) {
      if (!isShown(element) || element.closest('[data-google]')) continue; // Google draws its own
      const { width, height } = element.getBoundingClientRect();
      if (width < 43.5 || height < 43.5) found.push(`${nameOf(element)} is only ${Math.round(width)} x ${Math.round(height)}px`);
    }
    if (window) return found;

    // The lines between the titles, and the one under the last, are all as wide.
    const titles = [...document.querySelectorAll('li[data-title]')];
    const widths = [titles[0]?.parentElement, ...titles.map((title) => title.firstElementChild)].filter((line) => line instanceof Element).map((line) => line.getBoundingClientRect().width);
    if (widths.some((width) => Math.abs(width - widths[0]!) > 0.5)) found.push(`the lines between the titles are ${widths.map(Math.round).join(', ')}px wide`);

    // The cards are only decoration, and no phone or tablet is this wide and this low.
    const isLowWindow = innerWidth >= 620 && innerWidth < 1024 && innerHeight >= 500 && innerHeight <= 640;
    const boxOf = (element: Element) => ({ name: nameOf(element), box: element.getBoundingClientRect() });
    const top = [...document.querySelectorAll('[data-account], button[aria-label^="Sound"]')].filter(isShown).map(boxOf);
    const rest = [...document.querySelectorAll(`${isLowWindow ? '' : '[data-card], '}h1, form, [data-profile], [data-daily], [data-privacy]`)].filter(isShown).map(boxOf);
    for (const [index, button] of top.entries()) {
      if (button.box.left < 0 || button.box.right > innerWidth) found.push(`${button.name} is outside the screen`);
      for (const other of [...top.slice(index + 1), ...rest]) {
        const isApart = button.box.right <= other.box.left || other.box.right <= button.box.left || button.box.bottom <= other.box.top || other.box.bottom <= button.box.top;
        if (!isApart) found.push(`${button.name} covers ${other.name}`);
      }
    }
    return found;
  });

const sizes = [
  ...[[360, 640], [360, 740], [390, 664], [390, 844], [430, 932], [619, 900]],
  // Phones held sideways.
  ...[[640, 360], [667, 325], [740, 360], [844, 390], [915, 412]],
  ...[[620, 540], [620, 800], [768, 700], [768, 1024], [820, 1180], [1023, 600]],
  ...[[1024, 600], [1024, 768], [1280, 720], [1366, 768], [1528, 732], [1920, 1080]],
] as [number, number][];

for (const part of [0, 1, 2]) {
  test(`every account screen fits from the smallest phone to a laptop, part ${part + 1}`, limit, async () => {
    const found: string[] = [];
    for (const screen of [...accountScreens, ...dailyScreens].filter((_, index) => index % 3 === part)) {
      const page = await open(screen);
      for (const [width, height] of sizes) {
        await resize(page, width, height);
        for (const problem of new Set(await findProblems(page))) found.push(`${screen.name} at ${width} x ${height}: ${problem}`);
      }
      await page.context().close();
    }
    assert.deepEqual(found, []);
  });
}

const dailySizes = [[1920, 1080], [1528, 732], [1366, 768], [1280, 720], [820, 1180], [768, 1024], [430, 932], [390, 844], [390, 664], [360, 740], [360, 640]] as [number, number][];
const sidewaysSizes = [[844, 390], [667, 325]] as [number, number][];

test('a daily question and its result need no scrolling, and an answer moves nothing', limit, async () => {
  const found: string[] = [];
  for (const screen of dailyScreens.filter(({ name }) => dailyMustFit(name))) {
    const page = await open(screen);
    // A phone held sideways has room for a question and its result, but not for the rules before the first one.
    const isQuestion = (await page.locator('[data-question]').count()) > 0;
    for (const [width, height] of isQuestion ? [...dailySizes, ...sidewaysSizes] : dailySizes) {
      await resize(page, width, height);
      const tooTall = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
      if (tooTall > 0) found.push(`${screen.name} scrolls by ${tooTall}px at ${width} x ${height}`);
    }
    await page.context().close();
  }
  assert.deepEqual(found, []);

  const page = await open(dailyScreens.find(({ name }) => name === 'daily-last-right')!);
  /** The panel, the question, and both cards with their pictures, at every size. */
  const places = async () => {
    const all: Record<string, object[]> = {};
    for (const [width, height] of [...dailySizes, ...sidewaysSizes]) {
      await resize(page, width, height);
      all[`${width} x ${height}`] = await page
        .locator('[data-daily], [data-question], [data-question] + div > *, [data-question] + div > * > span')
        .evaluateAll((parts) => parts.map((part) => part.getBoundingClientRect().toJSON() as object));
    }
    return all;
  };
  const after = await places();
  assert.ok(Object.values(after).every((parts) => parts.length === 8), 'the panel, the question, two cards and the two parts of each');
  await page.reload(); // back to the question itself
  await page.locator('[data-choice]').first().waitFor();
  assert.deepEqual(await places(), after);
});

test('the profile needs no scrolling on a laptop', limit, async () => {
  for (const name of ['account-profile', 'account-profile-long-name', 'account-profile-google']) {
    const page = await open(accountScreens.find((screen) => screen.name === name)!, false);
    for (const [width, height] of [[1528, 732], [1366, 768], [1280, 800]] as const) {
      await resize(page, width, height);
      assert.equal(await page.evaluate(() => Math.max(0, document.documentElement.scrollHeight - innerHeight)), 0, `${name} at ${width} x ${height}`);
    }
    await page.context().close();
  }
});

test('with accounts on, the start page still needs no scrolling, and signing in moves nothing', limit, async () => {
  const positions: Record<string, unknown[]> = {};
  for (const name of ['account-landing-guest', 'account-landing', 'account-landing-long-name']) {
    const page = await open(accountScreens.find((screen) => screen.name === name)!, false);
    positions[name] = [];
    for (const [width, height] of [[1528, 732], [1280, 800], [768, 1024], [390, 844], [390, 664], [360, 740], [360, 640]] as const) {
      await resize(page, width, height);
      // The horizon moves a moment after the window changed.
      await until(`no scrolling at ${width} x ${height}`, () => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), 5_000);
      const buttons = await page.locator('form button').evaluateAll((all) => all.map((button) => button.getBoundingClientRect().toJSON() as object));
      positions[name].push({ width, height, buttons });
    }
    await page.context().close();
  }
  assert.deepEqual(positions['account-landing'], positions['account-landing-guest']);
  assert.deepEqual(positions['account-landing-long-name'], positions['account-landing-guest']);
});
