// The draft's slots and the lobby's cards in real Chrome, with made-up rooms from a
// stand-in server. These check sizes that the screenshots don't cover.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, test } from 'node:test';
import type { BrowserContext, Page } from 'playwright-core';
import { Server } from 'socket.io';
import type { RoomState } from '@anime-draft/shared';
import { resize, startChrome, startPage } from './browser.ts';
import { makeConfig, makeScreens, makeShowcase, roomCode } from './madeUpRooms.ts';

// --- A stand-in server that shows one room ---------------------------------------

let current: RoomState | null = null;
const http = createServer((_request, response) => response.writeHead(503).end());
const io = new Server(http);
io.on('connection', (socket) => {
  if (current) socket.emit('room_state', current);
});
await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
after(() => io.close());

const home = `http://localhost:${await startPage((http.address() as AddressInfo).port)}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 180_000 };

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

/** Pictures in the size that the link asks for. */
async function prepare(window: BrowserContext, count: number): Promise<void> {
  await window.route('**/api/config', (route) => route.fulfill({ json: makeConfig(count) }));
  await window.route('**/api/showcase**', (route) => route.fulfill({ json: makeShowcase() }));
  await window.route('https://res.cloudinary.com/**', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>' }),
  );
}

/** Opens the room as the player with this ID. */
async function openRoom(screenName: string, count: number): Promise<Page> {
  const screen = makeScreens(count).find(({ name }) => name === screenName);
  assert.ok(screen?.state && screen.myId, screenName);
  current = screen.state;
  const window = await openWindow();
  await prepare(window, count);
  const page = await window.newPage();
  // Cards stand still, so that only the layout is measured, not a card in flight.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const session = JSON.stringify({ roomCode, playerId: screen.myId, token: 'a'.repeat(43) });
  await page.addInitScript((saved) => sessionStorage.setItem('anime-draft-session', saved), session);
  await page.goto(home);
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  return page;
}

// --- The draft's slots -------------------------------------------------------------

/** Every slot whose kanji touches its attribute name or description. Empty when all is well. */
const findOverlaps = (page: Page) =>
  page.evaluate(() => {
    const isShown = (element: Element | null) => {
      if (!element) return false;
      const { width, height } = element.getBoundingClientRect();
      return width > 0 && height > 0 && getComputedStyle(element).visibility !== 'hidden';
    };
    const touch = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const found: string[] = [];
    for (const kanji of document.querySelectorAll('[data-kanji]')) {
      if (!isShown(kanji)) continue;
      const holder = kanji.parentElement;
      const slot = holder?.parentElement;
      const texts = [...(slot?.children ?? [])].filter((child) => child !== holder && !child.hasAttribute('aria-hidden'));
      for (const text of texts) {
        if (isShown(text) && touch(kanji.getBoundingClientRect(), text.getBoundingClientRect())) {
          found.push(`"${kanji.textContent}" covers "${text.textContent?.slice(0, 20)}"`);
        }
      }
    }
    return found;
  });

/**
 * The draft's areas that run into each other. Each area is everything drawn inside it,
 * so text that spills out of its panel counts too.
 */
const findCollisions = (page: Page) =>
  page.evaluate(() => {
    const areaOf = (name: string): DOMRect | null => {
      const parts = [...document.querySelectorAll(`[data-region="${name}"] *`)].filter(
        (element) => !element.closest('.sr-only') && getComputedStyle(element).visibility !== 'hidden',
      );
      const boxes = parts.map((element) => element.getBoundingClientRect()).filter(({ width, height }) => width > 0 && height > 0);
      if (boxes.length === 0) return null;
      const left = Math.min(...boxes.map((box) => box.left));
      const top = Math.min(...boxes.map((box) => box.top));
      return new DOMRect(left, top, Math.max(...boxes.map((box) => box.right)) - left, Math.max(...boxes.map((box) => box.bottom)) - top);
    };
    const pairs = [['turn', 'news'], ['turn', 'hand'], ['news', 'hand'], ['card', 'hand'], ['card', 'turn'], ['friends', 'turn'], ['friends', 'card']];
    const found: string[] = [];
    for (const [first = '', second = ''] of pairs) {
      const [a, b] = [areaOf(first), areaOf(second)];
      // Half a pixel of rounding is not a collision.
      if (a && b && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) {
        found.push(`${first} runs into ${second}`);
      }
    }
    return found;
  });

/**
 * Every width at 690px high, where the kanji used to cover the names, with 10 attributes:
 * the most text. Every 10px with fewer, and every 20px at the other heights.
 */
for (const [screenName, about] of [
  ['draft-your-turn', 'your turn'],
  ['draft-friend', "a friend's turn"],
] as const) {
  for (const count of [10, 9, 8]) {
    test(`on ${about} with ${count} attributes, nothing covers anything else at any width from 640 to 1100`, limit, async () => {
      const page = await openRoom(screenName, count);
      for (const height of [690, 600, 732, 800, 1024]) {
        const step = height !== 690 ? 20 : count === 10 ? 1 : 10;
        for (let width = 640; width <= 1100; width += step) {
          await resize(page, width, height);
          const size = `${count} attributes at ${width} x ${height}`;
          assert.deepEqual(await findOverlaps(page), [], size);
          assert.deepEqual(await findCollisions(page), [], size);
        }
      }
      await page.close();
    });
  }
}

// --- The lobby's cards -------------------------------------------------------------

/** The showcase answers with characters named after the anime they were asked for. */
async function answerByAnime(page: Page, asked: string[]): Promise<void> {
  await page.route('**/api/showcase**', (route) => {
    const keys = new URL(route.request().url()).searchParams.get('categories') ?? '';
    asked.push(keys);
    const characters = keys
      .split(',')
      .filter(Boolean)
      .flatMap((key) => [0, 1, 2, 3].map((index) => ({ characterId: `${key}-${index}`, name: `${key} ${index}`, anime: key, imageUrl: `https://res.cloudinary.com/demo/image/upload/v1/${index}` })));
    return route.fulfill({ json: { characters } });
  });
}

/** How many of the lobby's cards, face up or down, have a background you can't see through. */
const solidCards = (page: Page) =>
  page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-lobby-cards] > *')].map((card) => card.querySelector('.punched') ?? card);
    return cards.filter((card) => getComputedStyle(card).backgroundColor.startsWith('rgb(')).length;
  });

const cardNames = (page: Page) =>
  page.locator('[data-lobby-cards] [data-card]').evaluateAll((cards) => cards.map((card) => card.querySelector('[data-name]')?.textContent ?? ''));

test("the lobby's cards never touch the panel or leave the window", limit, async () => {
  const page = await openRoom('lobby-host', 10);
  await page.locator('[data-lobby-cards] [data-card]').first().waitFor();
  const sizes = [[1528, 732], [1280, 800], [1100, 700], [1024, 768], [1024, 600], [826, 690], [768, 1024], [740, 360], [667, 375], [390, 844], [390, 664], [360, 740]] as const;
  for (const [width, height] of sizes) {
    await resize(page, width, height);
    const found = await page.evaluate(() => {
      const panel = document.querySelector('[data-lobby-panel]')!.getBoundingClientRect();
      const cards = [...document.querySelectorAll('[data-lobby-cards] > *')].map((card) => card.getBoundingClientRect());
      const touch = (a: DOMRect) => a.left < panel.right && panel.left < a.right && a.top < panel.bottom && panel.top < a.bottom;
      const outside = (a: DOMRect) => a.left < 0 || a.top < 0 || a.right > innerWidth || a.bottom > innerHeight;
      const sound = document.querySelector('[aria-label^="Sound"]')!.getBoundingClientRect();
      const meets = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return {
        count: cards.length,
        touching: cards.filter(touch).length,
        outside: cards.filter(outside).length,
        underSound: cards.filter((card) => meets(card, sound)).length + Number(meets(panel, sound)),
      };
    });
    assert.deepEqual(found, { count: 3, touching: 0, outside: 0, underSound: 0 }, `at ${width} x ${height}`);
  }
  assert.equal(await solidCards(page), 3, 'the moon must not show through a card');
});

test("the lobby's cards show only the ticked anime, and change with them", limit, async () => {
  const window = await openWindow();
  await prepare(window, 10);
  const page = await window.newPage();
  const asked: string[] = [];
  await answerByAnime(page, asked);
  const screen = makeScreens(10).find(({ name }) => name === 'lobby-guest');
  assert.ok(screen?.state && screen.myId);
  current = { ...screen.state, settings: { ...screen.state.settings, animeCategories: ['naruto', 'bleach'] } };
  const session = JSON.stringify({ roomCode, playerId: screen.myId, token: 'a'.repeat(43) });
  await page.addInitScript((saved) => sessionStorage.setItem('anime-draft-session', saved), session);
  await page.setViewportSize({ width: 1528, height: 732 });
  await page.goto(home);
  await page.locator('[data-lobby-cards] [data-card]').first().waitFor();

  assert.deepEqual(asked, ['naruto,bleach']);
  for (const name of await cardNames(page)) assert.match(name, /^(naruto|bleach) \d/);

  // The host unticks both and ticks another. The old cards go at once.
  io.emit('room_state', { ...current, version: 2, settings: { ...current.settings, animeCategories: ['one-piece'] } });
  await page.waitForFunction(() => {
    const names = [...document.querySelectorAll('[data-lobby-cards] [data-card] [data-name]')];
    return names.length === 3 && names.every((name) => name.textContent?.startsWith('one-piece'));
  });
  assert.deepEqual(asked, ['naruto,bleach', 'one-piece']);
  assert.equal((await cardNames(page)).length, 3);

  // With nothing ticked, the cards lie face down.
  io.emit('room_state', { ...current, version: 3, settings: { ...current.settings, animeCategories: [] } });
  await page.waitForFunction(() => document.querySelectorAll('[data-lobby-cards] [data-card]').length === 0);
  assert.equal(await page.locator('[data-lobby-cards] > *').count(), 3);
  assert.equal(await solidCards(page), 3, 'the backs must not be see-through');
});

test("one lobby card flips every 4 seconds, and none with reduced motion", limit, async () => {
  for (const isStill of [false, true]) {
    const window = await openWindow();
    await prepare(window, 10);
    const page = await window.newPage();
    if (isStill) await page.emulateMedia({ reducedMotion: 'reduce' });
    const screen = makeScreens(10).find(({ name }) => name === 'lobby-host');
    assert.ok(screen?.state && screen.myId);
    current = screen.state;
    const session = JSON.stringify({ roomCode, playerId: screen.myId, token: 'a'.repeat(43) });
    await page.addInitScript((saved) => sessionStorage.setItem('anime-draft-session', saved), session);
    await page.setViewportSize({ width: 1528, height: 732 });
    await page.goto(home);
    await page.locator('[data-lobby-cards] [data-card]').first().waitFor();
    const before = await cardNames(page);
    await page.waitForTimeout(4_600);
    const after = await cardNames(page);
    const changed = before.filter((name, index) => name !== after[index]).length;
    assert.equal(changed, isStill ? 0 : 1, isStill ? 'with reduced motion' : 'with motion');
    await window.close();
  }
});

test('if the showcase fails, the lobby cards lie face down', limit, async () => {
  const window = await openWindow();
  await prepare(window, 10);
  await window.route('**/api/showcase**', (route) => route.fulfill({ status: 500 }));
  const page = await window.newPage();
  const screen = makeScreens(10).find(({ name }) => name === 'lobby-host');
  assert.ok(screen?.state && screen.myId);
  current = screen.state;
  const session = JSON.stringify({ roomCode, playerId: screen.myId, token: 'a'.repeat(43) });
  await page.addInitScript((saved) => sessionStorage.setItem('anime-draft-session', saved), session);
  await page.goto(home);
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.waitForTimeout(800);
  assert.equal(await page.locator('[data-lobby-cards] > *').count(), 3);
  assert.equal(await page.locator('[data-lobby-cards] [data-card]').count(), 0);
});
