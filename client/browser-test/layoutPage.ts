// For the tests that measure a page: made-up screens with accounts on, in real Chrome with a
// stand-in for the server, and what can be wrong with them at a size.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach } from 'node:test';
import type { Page } from 'playwright-core';
import { Server } from 'socket.io';
import { makeAccountsConfig, refuseRoom, serveAccounts } from './accountScreens.ts';
import { phoneHost, startChrome, startPage } from './browser.ts';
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

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

export async function open(screen: Screen, isTouch = true): Promise<Page> {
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
export const findProblems = (page: Page) =>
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
      // In the Tower a long name may end in "…", where there is little room.
      const isShortened = element.closest('[data-region], [data-fight-round]') !== null && getComputedStyle(element).textOverflow === 'ellipsis';
      if (hasText && !isShortened && element.scrollWidth > element.clientWidth + 2 && getComputedStyle(element).display !== 'inline') found.push(`${nameOf(element)} is cut off`);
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

    // The Tower's four parts: nothing in one part covers another part. The card is turned a little, so it needs some of the gap.
    const regions = [...document.querySelectorAll('[data-region]')];
    for (const region of regions) {
      const others = regions.filter((other) => other !== region).map((other) => ({ name: other.getAttribute('data-region'), box: other.getBoundingClientRect() }));
      for (const element of region.querySelectorAll('*')) {
        if (!isShown(element)) continue;
        // What a list that scrolls has below its edge isn't on the page.
        const clip = element.parentElement?.closest('.overflow-y-auto, .overflow-hidden');
        if (clip && region.contains(clip)) continue;
        const inner = element.getBoundingClientRect();
        for (const { name, box } of others) {
          const isApart = inner.right <= box.left + 0.5 || box.right <= inner.left + 0.5 || inner.bottom <= box.top + 0.5 || box.bottom <= inner.top + 0.5;
          if (!isApart) found.push(`${nameOf(element)} in ${region.getAttribute('data-region')} covers ${name}`);
        }
      }
    }

    // The cards are only decoration, and no phone or tablet is this wide and this low.
    const isLowWindow = innerWidth >= 620 && innerWidth < 1024 && innerHeight >= 500 && innerHeight <= 640;
    const boxOf = (element: Element) => ({ name: nameOf(element), box: element.getBoundingClientRect() });
    const top = [...document.querySelectorAll('[data-account], button[aria-label^="Sound"]')].filter(isShown).map(boxOf);
    const rest = [...document.querySelectorAll(`${isLowWindow ? '' : '[data-card], '}h1:not([data-region] h1, [data-fight-round] h1), form, [data-profile], [data-daily], [data-privacy]`)].filter(isShown).map(boxOf);
    for (const [index, button] of top.entries()) {
      if (button.box.left < 0 || button.box.right > innerWidth) found.push(`${button.name} is outside the screen`);
      for (const other of [...top.slice(index + 1), ...rest]) {
        const isApart = button.box.right <= other.box.left || other.box.right <= button.box.left || button.box.bottom <= other.box.top || other.box.bottom <= button.box.top;
        if (!isApart) found.push(`${button.name} covers ${other.name}`);
      }
    }
    // The sound button lies in the corner of the Tower's pages, so here only the text counts, not its box.
    for (const element of document.querySelectorAll('[data-region] *, [data-fight-round] *')) {
      const text = [...element.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
      if (!text || !isShown(element)) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      for (const button of top) {
        for (const line of range.getClientRects()) {
          const isApart = button.box.right <= line.left || line.right <= button.box.left || button.box.bottom <= line.top || line.bottom <= button.box.top;
          if (!isApart) found.push(`${button.name} covers the text ${nameOf(element)}`);
        }
      }
    }
    return found;
  });

export const sizes = [
  ...[[360, 640], [360, 740], [390, 664], [390, 844], [430, 932], [619, 900]],
  // Phones held sideways.
  ...[[640, 360], [667, 325], [740, 360], [844, 390], [915, 412]],
  ...[[620, 540], [620, 800], [768, 700], [768, 1024], [820, 1180], [1023, 600]],
  ...[[1024, 600], [1024, 768], [1280, 720], [1366, 768], [1528, 732], [1920, 1080]],
] as [number, number][];
