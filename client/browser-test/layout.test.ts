// The draft's slots, the build rows' small cells, the lobby's cards and modes, the vote,
// "Luck or skill?" on the results, and ranks and XP in real Chrome, with made-up rooms from a
// stand-in server.
// These check sizes that the screenshots don't cover.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, test } from 'node:test';
import type { BrowserContext, Page } from 'playwright-core';
import { Server } from 'socket.io';
import type { RoomState, SideState, XpUpdate } from '@anime-draft/shared';
import { makeAccountsConfig, serveAccounts, testSecretTitle } from './accountScreens.ts';
import { button, resize, startChrome, startPage, until } from './browser.ts';
import { makeConfig, makeScreens, makeShowcase, roomCode, type Screen } from './madeUpRooms.ts';
import { xpScreens } from './xpScreens.ts';
import { modes } from '../../server/src/domain/modes/index.ts';
import { winRules } from '../../server/src/domain/winRules/index.ts';

// --- A stand-in server that shows one room ---------------------------------------

let current: RoomState | null = null;
/** Bid war: what only the player's own side may see. */
let currentSide: SideState | null = null;
/** What the match gave the signed-in player. */
let currentXp: XpUpdate | null = null;
const http = createServer((_request, response) => response.writeHead(503).end());
const io = new Server(http);
io.on('connection', (socket) => {
  if (current) socket.emit('room_state', current);
  if (currentSide) socket.emit('side_state', currentSide);
  if (currentXp) socket.emit('xp_update', currentXp);
  // A quick answer, so the page never says "Slow connection".
  socket.on('check_connection', (_payload, reply) => reply({ ok: true, data: {} }));
});
await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
after(() => io.close());

const home = `http://localhost:${await startPage((http.address() as AddressInfo).port)}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 180_000 };
/** For the tests that measure many screens at many sizes. A busy computer needs three times as long. */
const longLimit = { timeout: 600_000 };

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

/** Pictures in the size that the link asks for. With accounts, somebody can be signed in. */
async function prepare(window: BrowserContext, count: number, accounts?: Screen['accounts']): Promise<void> {
  await window.route('**/api/config', (route) => route.fulfill({ json: { ...makeConfig(count), ...(accounts && { accounts: makeAccountsConfig() }) } }));
  if (accounts) await serveAccounts(window, () => accounts);
  await window.route('**/api/showcase**', (route) => route.fulfill({ json: makeShowcase() }));
  await window.route('https://res.cloudinary.com/**', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>' }),
  );
}

/** Opens the room as the player with this ID. */
async function openRoom(screenName: string, count: number): Promise<Page> {
  const screen = [...makeScreens(count), ...xpScreens].find(({ name }) => name === screenName);
  assert.ok(screen?.state && screen.myId, screenName);
  current = screen.state;
  currentSide = screen.sideState ?? null;
  currentXp = screen.xpUpdate ?? null;
  const window = await openWindow();
  await prepare(window, count, screen.accounts);
  const page = await window.newPage();
  // Cards stand still, so that only the layout is measured, not a card in flight.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const session = JSON.stringify({ roomCode, playerId: screen.myId, token: 'a'.repeat(43) });
  await page.addInitScript((saved) => sessionStorage.setItem('anime-draft-session', saved), session);
  await page.goto(home);
  // "Returning to your seat…" shows until the room arrives, so wait for the room's own page.
  const draft = { 'mega-draft': 'Mega draft', 'bid-war': 'Bid war', normal: 'Draft', 'team-duel': 'Draft' }[screen.state.settings.mode];
  const headings: Partial<Record<string, string>> = { lobby: 'Lobby', in_progress: draft, voting: 'Who do you think won?' };
  const heading = headings[screen.state.status];
  const pageHeading = page.getByRole('heading', { level: 1 });
  await (heading ? page.getByRole('heading', { level: 1, name: heading, exact: true }) : pageHeading.filter({ hasNotText: 'Returning to your seat' })).waitFor();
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

/**
 * The turn panel's content that spills out of it, and the reactions button at the end of
 * the news line if it touches anything. Empty when all is well.
 */
const findTurnProblems = (page: Page) =>
  page.evaluate(() => {
    const problems: string[] = [];
    const panel = document.querySelector('[data-region="turn"] section');
    if (!panel) return ['no turn panel'];
    const box = panel.getBoundingClientRect();
    const parts = [...panel.querySelectorAll('*')].filter((element) => !element.closest('.sr-only')).map((element) => element.getBoundingClientRect());
    const bottom = Math.max(...parts.filter(({ height }) => height > 0).map((part) => part.bottom));
    if (bottom > box.bottom + 0.5) problems.push(`the turn panel spills ${Math.round(bottom - box.bottom)}px`);
    const button = [...document.querySelectorAll('[data-region="news"] button[aria-label="Reactions"]')].map((element) => element.getBoundingClientRect()).find(({ width }) => width > 0);
    if (innerWidth < 1024 && !button) problems.push('no reactions button in the news line');
    if (button && (button.right > innerWidth + 0.5 || button.bottom > innerHeight + 0.5)) problems.push('the reactions button is outside the window');
    const news = document.querySelector('[data-region="news"] > div')?.getBoundingClientRect();
    if (button && news && news.width > 0 && news.right > button.left + 0.5) problems.push('the reactions button covers the news');
    return problems;
  });

/** Every draft that deals a card, with the most text: long names, suggestions, notices, a pause. */
const draftScreens = makeScreens(10).filter(({ state }) => state?.status === 'in_progress' && state.turn?.character && state.settings.mode !== 'mega-draft');

test('every draft fits its turn panel, and the reactions button touches nothing, on phones, tablets and phones held sideways', longLimit, async () => {
  const sizes = [
    // 759 and 760: where the panel changes between its small and its full size.
    ...[[360, 640], [360, 720], [360, 740], [360, 759], [360, 760], [390, 664], [390, 844], [430, 932]],
    ...[620, 640, 700, 768, 820, 1023].flatMap((width) => [500, 550, 600, 650, 690, 732, 768, 800, 900, 1024].map((height) => [width, height])),
    ...[[667, 325], [740, 360], [844, 390], [915, 412], [1000, 480]],
  ] as [number, number][];
  assert.ok(draftScreens.length >= 10, 'expected many draft screens');
  for (const { name } of draftScreens) {
    const page = await openRoom(name, 10);
    for (const [width, height] of sizes) {
      await resize(page, width, height);
      const size = `${name} at ${width} x ${height}`;
      assert.deepEqual(await findTurnProblems(page), [], size);
      assert.deepEqual(await findCollisions(page), [], size);
      // A phone never scrolls either.
      if (width < 620) assert.equal(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight), 0, `${size} scrolls`);
    }
    await page.context().close();
  }
});

// --- Bid war --------------------------------------------------------------------------

/**
 * What is wrong with a Bid war's page at this size. Its areas must stay apart and inside the
 * window, and nothing may spill out of the status line, the bids or a card. Every button is
 * at least 44px where a finger taps it, text is at least 13px, and the title isn't cut off.
 */
const findBidProblems = (page: Page) =>
  page.evaluate(() => {
    const problems: string[] = [];
    const isShown = (element: Element) => !element.closest('.sr-only') && element.checkVisibility() && element.getBoundingClientRect().width > 0;
    const areas = ['status', 'other', 'cards', 'bids', 'mine'].map((name) => {
      const parts = [...document.querySelectorAll(`[data-region="${name}"] *`)].filter(isShown).map((element) => element.getBoundingClientRect());
      return { name, left: Math.min(...parts.map((box) => box.left)), top: Math.min(...parts.map((box) => box.top)), right: Math.max(...parts.map((box) => box.right)), bottom: Math.max(...parts.map((box) => box.bottom)) };
    });
    for (const [index, a] of areas.entries()) {
      if (a.left < -0.5 || a.right > innerWidth + 0.5 || a.bottom > document.documentElement.scrollHeight + 0.5) problems.push(`${a.name} is outside the window`);
      for (const b of areas.slice(index + 1)) {
        if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) problems.push(`${a.name} runs into ${b.name}`);
      }
    }
    for (const box of document.querySelectorAll('[data-region="status"] section, [data-region="bids"] section, [data-region="cards"] article, [data-region="cards"] button')) {
      const edge = box.getBoundingClientRect();
      for (const part of box.querySelectorAll('*')) {
        // Text that is cut with an ellipsis on purpose, and the tall box of the large seconds, aren't spilling.
        if (!isShown(part) || part.closest('[class*="truncate"], [class*="line-clamp"], [role="timer"]')) continue;
        const { bottom, right } = part.getBoundingClientRect();
        if (bottom > edge.bottom + 0.5 || right > edge.right + 0.5) problems.push(`"${part.textContent?.slice(0, 20)}" spills out of its panel`);
      }
    }
    const title = document.querySelector('[data-region="status"] h2');
    if (title && title.scrollHeight > title.clientHeight * 1.5) problems.push(`the title "${title.textContent}" is cut off`);
    if (innerWidth < 1024) {
      for (const button of document.querySelectorAll('[data-region="cards"] button, [data-region="bids"] button, [data-region="bids"] input, [data-region="mine"] button')) {
        const { width, height } = button.getBoundingClientRect();
        if (width < 43.5 || height < 43.5) problems.push(`"${button.getAttribute('aria-label') ?? button.textContent}" is ${Math.round(width)} x ${Math.round(height)}px`);
      }
    }
    for (const element of document.querySelectorAll('[data-region] *')) {
      const hasText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
      if (hasText && isShown(element) && parseFloat(getComputedStyle(element).fontSize) < 13) problems.push(`"${element.textContent?.slice(0, 20)}" is too small`);
    }
    const picture = document.querySelector('[data-round-card]')?.getBoundingClientRect();
    if (picture && picture.height < 50) problems.push(`a card's picture is only ${Math.round(picture.height)}px tall`);
    if (document.documentElement.scrollWidth > innerWidth) problems.push('scrolls sideways');
    if (document.documentElement.scrollHeight > innerHeight) problems.push(`scrolls by ${document.documentElement.scrollHeight - innerHeight}px`);
    return [...new Set(problems)];
  });

const bidScreens = makeScreens(10).filter(({ state, name }) => state?.round && name.startsWith('bid'));
for (const half of [0, 1]) {
  test(`every step of a Bid war fits from the smallest phone to a laptop, part ${half + 1}`, longLimit, async () => {
    const sizes = [
      ...[[360, 640], [360, 740], [390, 664], [390, 844], [430, 932], [619, 900]],
      ...[[667, 325], [740, 360], [844, 390], [915, 412], [1000, 480]],
      ...[[620, 540], [620, 799], [620, 800], [768, 700], [768, 1024], [820, 1180], [1023, 600], [1023, 768]],
      ...[[1024, 600], [1024, 768], [1280, 720], [1280, 800], [1366, 768], [1528, 732], [1920, 1080]],
    ] as [number, number][];
    assert.ok(bidScreens.length > 20, 'expected many Bid war screens');
    const found: string[] = [];
    for (const { name } of bidScreens.filter((_, index) => index % 2 === half)) {
      const page = await openRoom(name, 10);
      for (const [width, height] of sizes) {
        await resize(page, width, height);
        for (const problem of await findBidProblems(page)) found.push(`${name} at ${width} x ${height}: ${problem}`);
      }
      await page.context().close();
    }
    assert.deepEqual(found, []);
  });
}

// --- The build rows' small cells ----------------------------------------------------

/**
 * What is wrong with the small cells of the build rows at this size, and how many show the
 * kanji. Empty when all is well. An empty cell shows its short label, inside the cell. Only a
 * cell under 25px, too narrow for three letters in 13px, shows the kanji in its place.
 */
const findCellProblems = (page: Page) =>
  page.evaluate(() => {
    const problems: string[] = [];
    const isShown = (element: Element | null) => element !== null && element.checkVisibility() && element.getBoundingClientRect().width > 0;
    const labels = [...document.querySelectorAll('[data-short]')];
    let kanji = 0;
    for (const label of labels) {
      const name = label.textContent ?? '';
      const cell = label.parentElement!.getBoundingClientRect();
      if (name === '') problems.push('an empty cell without its short label');
      if (isShown(label) === isShown(label.nextElementSibling)) problems.push(`"${name}" and its kanji both ${isShown(label) ? 'show' : 'hide'}`);
      if (!isShown(label)) {
        kanji += 1;
        if (cell.width >= 25) problems.push(`a kanji in place of "${name}" in a ${cell.width.toFixed(1)}px cell`);
        continue;
      }
      // The letters themselves: a range measures the text, not the box around it.
      const range = document.createRange();
      range.selectNodeContents(label);
      const letters = range.getBoundingClientRect();
      if (letters.left < cell.left - 0.5 || letters.right > cell.right + 0.5) problems.push(`"${name}" is ${letters.width.toFixed(1)}px wide in a ${cell.width.toFixed(1)}px cell`);
      const size = parseFloat(getComputedStyle(label).fontSize);
      if (size < 13) problems.push(`"${name}" is ${size}px`);
    }
    return { problems: [...new Set(problems)], kanji, cells: labels.length };
  });

test('the build rows name every empty attribute with its short label, from phones to laptops, in every mode', limit, async () => {
  const sizes = [
    ...[[360, 640], [390, 664], [390, 844], [430, 932], [620, 1000], [768, 1024], [820, 1180]],
    ...[[1024, 768], [1024, 600], [1100, 800], [1280, 720], [1280, 800], [1366, 768], [1528, 732], [1920, 1080]],
    // Phones held sideways.
    ...[[740, 360], [812, 375], [844, 390], [915, 412]],
  ] as const;
  // The smallest phones held sideways have no room for three letters in a Normal draft's or a
  // Team duel's rows, so the kanji may stay there. A Mega draft's rows are wider.
  const smallest = [[667, 325], [640, 360]] as const;
  for (const count of [10, 9, 8]) {
    for (const screen of ['draft-friend', 'draft-team-other', 'mega-friend', 'mega-team-other', 'bid-set', 'bid-team-set']) {
      const page = await openRoom(screen, count);
      for (const [width, height] of [...sizes, ...smallest]) {
        await resize(page, width, height);
        const where = `${screen} with ${count} attributes at ${width} x ${height}`;
        const { problems, kanji, cells } = await findCellProblems(page);
        assert.deepEqual(problems, [], where);
        assert.ok(cells > 0, `no empty cells in ${where}`);
        const mayKeepKanji = !screen.startsWith('mega') && !screen.startsWith('bid') && smallest.some((size) => size[0] === width && size[1] === height);
        if (!mayKeepKanji) assert.equal(kanji, 0, `kanji in place of short labels in ${where}`);
      }
      await page.context().close();
    }
  }
});

// --- The lobby's modes -------------------------------------------------------------

test("the modes and the ways to win are lists on a phone and in the Next match window, and one row each in a larger lobby", limit, async () => {
  // The lobby, and the results page's Next match window, where all 4 players are still here,
  // so it has three modes too. The window is narrow on every screen.
  for (const [screen, group, count] of [
    ['lobby-mega-host', 'Mode', modes.length],
    ['results-team-rematch-settings', 'Mode', 3],
    ['lobby-mega-host', 'How to win', winRules.length],
    ['results-team-rematch-settings', 'How to win', winRules.length],
  ] as const) {
    const page = await openRoom(screen, 10);
    const choices = page.getByRole('radiogroup', { name: group }).locator('label');
    const isWindow = screen.startsWith('results');
    // Opened once. It must stay open as the page crosses a laptop's width both ways, as when
    // an iPad turns: the results page moves the rematch's lines there, but not the window.
    if (isWindow) {
      await resize(page, 360, 640);
      await page.getByRole('button', { name: 'Change' }).click();
      await choices.first().waitFor();
    }
    for (const [width, height] of [[360, 640], [390, 844], [619, 900], [620, 900], [768, 1024], [1024, 768], [1528, 732], [1023, 768]] as const) {
      await resize(page, width, height);
      const where = `${group} in ${screen} at ${width} x ${height}`;
      if (isWindow) assert.equal(await page.locator('dialog[open]').count(), 1, `the Next match window closed at ${where}`);
      const boxes = await choices.evaluateAll((labels) =>
        labels.map((label) => {
          // The name's lines, not the radio button's box.
          const range = document.createRange();
          range.selectNodeContents([...label.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)!);
          const { left, top, width, height, bottom } = label.getBoundingClientRect();
          return { left, top, width, height, bottom, lines: range.getClientRects().length };
        }),
      );
      assert.equal(boxes.length, count, where);
      const [first] = boxes;
      const isList = width < 620 || isWindow;
      for (const [index, box] of boxes.entries()) {
        assert.equal(box.lines, 1, `a mode's name on ${box.lines} lines in ${where}`);
        if (!isList) {
          assert.ok(Math.abs(box.top - first!.top) < 0.5, `the modes aren't one row in ${where}`);
          continue;
        }
        // A finger needs 44px. A mouse on a laptop gets the same 36px as the other choices.
        assert.ok(box.height >= (width < 620 ? 44 : 36), `a mode ${box.height}px tall in ${where}`);
        assert.ok(Math.abs(box.left - first!.left) < 0.5 && Math.abs(box.width - first!.width) < 0.5, `the modes don't line up in ${where}`);
        if (index > 0) assert.ok(box.top >= boxes[index - 1]!.bottom - 2, `a mode beside another in ${where}`);
      }
      // Nothing in the window, such as the mode's description, sticks out of it.
      const outside = await page.evaluate(() => {
        const window = document.querySelector('dialog[open]');
        if (!window) return [];
        const edge = window.getBoundingClientRect();
        return [...window.querySelectorAll('*')]
          .filter((element) => {
            const box = element.getBoundingClientRect();
            return box.width > 0 && (box.left < edge.left - 0.5 || box.right > edge.right + 0.5);
          })
          .map((element) => element.textContent?.slice(0, 30) ?? element.tagName);
      });
      assert.deepEqual(outside, [], `sticks out of the window in ${where}`);
    }
    await page.context().close();
  }
});

test('the players, the seats and the turn time stay on one line inside their buttons, also on a 360px phone', limit, async () => {
  for (const [screen, group] of [
    ['lobby-mega-host', 'Players'],
    ['lobby-bid-host', 'Players'],
    ['results-mega-win', 'Players'],
    ['lobby-host', 'Seats'],
    ['lobby-host', 'Turn time'],
    ['results-mega-win', 'Turn time'],
  ] as const) {
    const page = await openRoom(screen, 10);
    await resize(page, 360, 740);
    if (screen.startsWith('results')) await page.getByRole('button', { name: 'Change' }).click();
    for (const width of [360, 375, 390, 430, 619, 620, 1528]) {
      await resize(page, width, 740);
      const wrong = await page.getByRole('radiogroup', { name: group }).evaluate((choice) => {
        const panel = choice.closest('dialog, .punched')!.getBoundingClientRect();
        return [...choice.querySelectorAll('label')].flatMap((label) => {
          // The text after the radio button, which fills the whole label.
          const text = document.createRange();
          text.setStartAfter(label.querySelector('input')!);
          text.setEndAfter(label.lastChild!);
          const lines = new Set([...text.getClientRects()].map(({ top }) => Math.round(top))).size;
          const [inner, outer] = [text.getBoundingClientRect(), label.getBoundingClientRect()];
          const isInside = inner.left >= outer.left + 4 && inner.right <= outer.right - 4 && outer.right <= panel.right - 16;
          return lines === 1 && isInside ? [] : [`"${label.textContent}" on ${lines} lines, ${Math.round(inner.width)}px in a button of ${Math.round(outer.width)}px`];
        });
      });
      assert.deepEqual(wrong, [], `${group} in ${screen} at ${width}px`);
    }
    await page.context().close();
  }
});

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

for (const screen of ['lobby-host', 'lobby-ranks']) test(`the lobby's cards never touch the panel or leave the window, in ${screen}`, limit, async () => {
  const page = await openRoom(screen, 10);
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
    if (isStill) {
      // Nothing will happen, so there is nothing to wait for but time: longer than one flip takes to come.
      await page.waitForTimeout(4_600);
    } else {
      // The flip itself, however late a busy computer makes it. The next one is 4 seconds away.
      await page.waitForFunction(
        (names) => [...document.querySelectorAll('[data-lobby-cards] [data-card]')].some((card, index) => card.querySelector('[data-name]')?.textContent !== names[index]),
        before,
        { timeout: 20_000, polling: 50 },
      );
    }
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

// --- The vote's names ----------------------------------------------------------------

/**
 * What is wrong with the vote page's names at this size. Empty when all is well. On a phone,
 * one row of short labels stands above the teams, each over its own pictures. From tablets
 * up, each picture has its full name under it.
 */
const findVoteProblems = (page: Page) =>
  page.evaluate(async () => {
    // The pictures take the room left one frame after the page notices it.
    for (let frame = 0; frame < 2; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
    const problems: string[] = [];
    const isShown = (element: Element) => element.checkVisibility() && element.getBoundingClientRect().width > 0;
    if (document.documentElement.scrollHeight > innerHeight) problems.push(`scrolls by ${document.documentElement.scrollHeight - innerHeight}px`);
    if (document.documentElement.scrollWidth > innerWidth) problems.push('scrolls sideways');
    for (const element of document.querySelectorAll('main *')) {
      const hasText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
      const size = parseFloat(getComputedStyle(element).fontSize);
      if (hasText && isShown(element) && size < 13) problems.push(`"${element.textContent}" is ${size}px`);
    }

    const section = document.querySelector('section[aria-labelledby=teams]')!;
    const labels = [...section.querySelector(':scope > div[aria-hidden]')!.children];
    // Each team's pictures, each with its name under it.
    const teams = [...section.querySelectorAll('li')].map((team) => [...team.querySelectorAll('[title]')]);
    const isPhone = innerWidth < 620;
    if (labels.some(isShown) !== isPhone) problems.push(isPhone ? 'no short labels' : 'short labels on a large screen');
    for (const [index, label] of labels.entries()) {
      if (!isPhone) break;
      const box = label.getBoundingClientRect();
      if (label.scrollWidth > Math.ceil(box.width)) problems.push(`"${label.textContent}" is cut off`);
      for (const pictures of teams) {
        const picture = pictures[index]!.getBoundingClientRect();
        const offBy = Math.abs(picture.left + picture.width / 2 - (box.left + box.width / 2));
        if (offBy > 1) problems.push(`"${label.textContent}" is ${offBy.toFixed(1)}px off its pictures`);
      }
    }
    for (const pictures of teams) {
      for (const cell of pictures) {
        const name = cell.querySelector('[data-name]')!;
        if (isShown(name) === isPhone) problems.push(isPhone ? `a name under a picture on a phone` : `no name under ${cell.getAttribute('title')}`);
        if (isPhone) continue;
        const face = cell.firstElementChild!.getBoundingClientRect();
        const text = name.getBoundingClientRect();
        // Every word fits: a word wider than its picture would stick out.
        if (name.scrollWidth > Math.ceil(text.width) || text.width > face.width + 0.5) problems.push(`"${name.textContent}" is cut off`);
        if (text.top < face.bottom - 0.5) problems.push(`"${name.textContent}" covers its picture`);
      }
    }
    // On a laptop the pictures grow into the room left at the bottom, but not past square.
    if (innerWidth >= 1024) {
      const faces = [...section.querySelectorAll('[data-face]')];
      const { width, height } = faces[0]!.getBoundingClientRect();
      const rows = new Set(faces.map((face) => Math.round(face.getBoundingClientRect().top))).size;
      const left = document.querySelector('[data-room]')!.getBoundingClientRect().height;
      const fill = parseFloat((section as HTMLElement).style.getPropertyValue('--fill')) || 0;
      if (height < width - 1 && left >= rows) problems.push(`${Math.round(left)}px left under ${width.toFixed(0)} x ${height.toFixed(0)}px pictures`);
      if (fill > 0 && height > width + 1) problems.push(`pictures grew past square: ${width.toFixed(0)} x ${height.toFixed(0)}px`);
    }
    return [...new Set(problems)];
  });

test("the vote names every attribute: short labels above the pictures on a phone, names under them on larger screens", limit, async () => {
  const sizes = [[360, 640], [390, 664], [390, 844], [620, 1000], [700, 1000], [768, 1024], [1024, 768], [1280, 720], [1280, 800], [1528, 732], [1600, 900]] as const;
  for (const count of [10, 9, 8]) {
    for (const screen of ['vote-open', 'vote-someone-away']) {
      const page = await openRoom(screen, count);
      for (const [width, height] of sizes) {
        await resize(page, width, height);
        assert.deepEqual(await findVoteProblems(page), [], `${screen} with ${count} attributes at ${width} x ${height}`);
      }
      await page.context().close();
    }
  }
});

// --- "Luck or skill?" on the results --------------------------------------------------

/**
 * What is wrong with "Luck or skill?" at this size. Empty when all is well. From 1024px it
 * stands beside the scores. In a smaller window a link opens it, and this opens and closes it.
 */
const findLuckProblems = (page: Page, sideCount: number) =>
  page.evaluate(async (sideCount) => {
    for (let frame = 0; frame < 2; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
    const problems: string[] = [];
    const isLaptop = innerWidth >= 1024;
    const panel = document.querySelector('aside[aria-labelledby="luck-title"]');
    const linkCalled = (name: string) => [...document.querySelectorAll('button')].find(({ textContent }) => textContent === name);
    const link = linkCalled('Luck or skill?');
    if (Boolean(panel) !== isLaptop || Boolean(link) === isLaptop) return [`panel: ${Boolean(panel)}, link: ${Boolean(link)}`];

    if (panel) {
      const box = panel.getBoundingClientRect();
      const scores = panel.previousElementSibling!.getBoundingClientRect();
      if (box.left < scores.right || box.right > innerWidth) problems.push('it covers the scores or leaves the window');
      if (Math.abs(box.height - scores.height) > 1) problems.push(`${box.height}px tall beside ${scores.height}px`);
      for (const corner of document.querySelectorAll('button[aria-label^="Sound"], button[aria-label="Reactions"]')) {
        const { left, top, width } = corner.getBoundingClientRect();
        if (width > 0 && left < box.right && top < box.bottom) problems.push('it is under a button at the top right');
      }
    }
    // A finger hits a link inside a line of text in all of its 44px, though the line is only as
    // tall as its text. Nothing may cover a part of that.
    for (const inline of ['Luck or skill?', 'See the rounds', 'Change'].map(linkCalled)) {
      if (!inline) continue;
      inline.scrollIntoView({ block: 'center' }); // in a low window it can be at the lower edge
      const { left, right, top, bottom } = inline.getBoundingClientRect();
      let tall = 0;
      for (let y = top - 44; y < bottom + 44; y += 1) if (document.elementFromPoint((left + right) / 2, y) === inline) tall += 1;
      if (tall < 43) problems.push(`"${inline.textContent}" takes a tap in only ${tall}px`);
    }
    scrollTo(0, 0);
    link?.click();

    const place = panel ?? document.querySelector('dialog[open]');
    if (!place) return [...problems, 'the link opened nothing'];
    const { left, right, top, bottom } = place.getBoundingClientRect();
    if (left < 0 || top < 0 || right > innerWidth || bottom > innerHeight) problems.push('it leaves the window');
    const scroller = panel?.querySelector(':scope > div') ?? place;
    if (scroller.scrollHeight > scroller.clientHeight + 1) problems.push(`it scrolls inside by ${scroller.scrollHeight - scroller.clientHeight}px`);
    if (place.querySelectorAll('[data-explained]').length !== sideCount) problems.push('not one row for each side');
    for (const element of place.querySelectorAll('*')) {
      const hasText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
      const size = parseFloat(getComputedStyle(element).fontSize);
      if (hasText && size < 13) problems.push(`"${element.textContent}" is ${size}px`);
      // Only a name of 16 wide letters may be cut short. Its title has all of it.
      const isLongName = element.textContent?.startsWith('WWWW') ?? false;
      if (hasText && !element.closest('.sr-only') && !isLongName && element.scrollWidth > Math.ceil(element.getBoundingClientRect().width)) problems.push(`"${element.textContent}" is cut off`);
    }
    if (link) (place as HTMLDialogElement).close();
    return [...new Set(problems)];
  }, sideCount);

/**
 * The results fit phones from 390 x 664, tablets from 620 x 860 and laptops from 1024 x 730.
 * A smaller window may scroll down. None scrolls sideways.
 */
async function checkScroll(page: Page, where: string): Promise<void> {
  const { width, height, down, sideways } = await page.evaluate(() => {
    const { scrollHeight, scrollWidth } = document.documentElement;
    return { width: innerWidth, height: innerHeight, down: scrollHeight - innerHeight, sideways: scrollWidth - innerWidth };
  });
  const lowest = width < 620 ? 664 : width < 1024 ? 860 : 730;
  if (width >= 390 && height >= lowest) assert.equal(down, 0, `${where} scrolls down`);
  assert.equal(sideways, 0, `${where} scrolls sideways`);
}

test('"Luck or skill?" fits beside the scores or in its window, and the results only scroll in a low window, also when it comes a moment late', longLimit, async () => {
  const sizes = [
    ...[[360, 640], [390, 664], [390, 720], [412, 732], [430, 740], [390, 786], [390, 844], [430, 932]],
    ...[[620, 860], [768, 954], [768, 1024], [820, 1180], [1023, 768]],
    ...[[1024, 768], [1280, 730], [1280, 800], [1366, 650], [1528, 732], [1920, 1080]],
  ] as [number, number][];
  const screens = [
    ...['results-luck', 'results-luck-long-name', 'results-luck-lowest', 'results-luck-all-ready', 'results-luck-left', 'results-draw', 'results-two-players'],
    ...['results-luck-team', 'results-team-draw', 'results-team-switch', 'results-luck-mega', 'results-luck-bid'],
    ...['results-clash', 'results-clash-team', 'results-luck-rounds'],
  ];
  for (const screen of screens) {
    const page = await openRoom(screen, 10);
    const state = current;
    assert.ok(state?.results?.luckOrSkill, screen);
    const { results } = state;
    const explained = state.results.luckOrSkill;
    const places = page.locator('[data-explained]');

    // The server can send the results a moment before it knows how lucky the cards were.
    io.emit('room_state', { ...state, version: state.version + 1, results: { ...results, luckOrSkill: null } });
    await until('the results without it', async () => (await places.count()) === 0);
    for (const [width, height] of sizes) {
      await resize(page, width, height);
      assert.equal(await button(page, 'Luck or skill?').count(), 0);
      await checkScroll(page, `${screen} at ${width} x ${height}, before it comes,`);
    }

    io.emit('room_state', { ...state, version: state.version + 2 });
    await until('the explanation', async () => (await places.count()) === explained.sides.length);
    for (const [width, height] of sizes) {
      await resize(page, width, height);
      const where = `${screen} at ${width} x ${height}`;
      assert.deepEqual(await findLuckProblems(page, explained.sides.length), [], where);
      await checkScroll(page, where);
    }
    await page.context().close();
  }
});

// --- Ranks, titles and XP --------------------------------------------------------------

/**
 * What is wrong with the ranks, the titles and the XP line at this size. Empty when all is
 * well: every text is at least 13px and whole, inside its own box and inside the window.
 */
const findXpProblems = (page: Page) =>
  page.evaluate(async () => {
    for (let frame = 0; frame < 2; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
    const problems: string[] = [];
    for (const place of document.querySelectorAll('[data-rank], [data-title], [data-badges], [data-xp]')) {
      const box = place.closest('li, .punched')!.getBoundingClientRect();
      for (const element of [place, ...place.querySelectorAll('*')]) {
        const text = element.textContent?.trim() ?? '';
        const { left, right, top, bottom, width } = element.getBoundingClientRect();
        if (!element.checkVisibility() || width === 0) continue;
        if (left < box.left || right > box.right + 0.5 || top < box.top || bottom > box.bottom + 0.5) problems.push(`"${text}" leaves its box`);
        if (element.scrollWidth > Math.ceil(width) && getComputedStyle(element).display !== 'inline') problems.push(`"${text}" is cut off`);
        if (text && parseFloat(getComputedStyle(element).fontSize) < 13) problems.push(`"${text}" is too small to read`);
      }
    }
    const bar = document.querySelector('[data-xp] [role=progressbar]')?.getBoundingClientRect();
    if (bar && bar.width < 60) problems.push(`the level bar is only ${Math.round(bar.width)}px wide`);
    if (document.documentElement.scrollWidth > innerWidth) problems.push('the page scrolls sideways');
    return [...new Set(problems)];
  });

const xpSizes = [
  ...[[360, 640], [390, 664], [390, 720], [430, 740], [390, 844], [430, 932], [619, 900]],
  ...[[620, 860], [768, 954], [768, 1024], [820, 1180], [1023, 768]],
  ...[[1024, 768], [1280, 730], [1366, 650], [1528, 732], [1920, 1080]],
] as [number, number][];

/** The laptop window that the game is designed for. */
const laptop = [1528, 732] as const;
const scrollsBy = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight - innerHeight);

test('every lobby fits a laptop window of 1528 x 732 without scrolling, also with the most text in every seat', limit, async () => {
  const lobbies = makeScreens(10).filter(({ state }) => state?.status === 'lobby').map(({ name }) => name);
  assert.ok(lobbies.length >= 15, 'expected many lobbies');
  const found: string[] = [];
  for (const name of [...lobbies, 'lobby-ranks-away', 'lobby-ranks-team']) {
    const page = await openRoom(name, 10);
    await resize(page, ...laptop);
    if (await scrollsBy(page)) found.push(`${name} scrolls by ${await scrollsBy(page)}px`);
    if (name.startsWith('lobby-ranks')) {
      // Worse than any real room: everyone has the longest name and title, and is just coming back.
      const isTeam = name === 'lobby-ranks-team';
      const players = current!.players.map((player, seat) => ({
        ...player,
        ...{ username: 'W'.repeat(16), rank: 'challenger' as const, title: 'secret' as const, secretTitle: testSecretTitle, connection: 'reconnecting' as const, graceRemainingMs: 20_000 },
        wantsToSwitch: isTeam && seat < 2,
      }));
      io.emit('room_state', { ...current, version: current!.version + 1, players });
      await until('the longest names', async () => (await page.getByText('W'.repeat(16), { exact: true }).count()) >= 4);
      if (await scrollsBy(page)) found.push(`${name} with the most text scrolls by ${await scrollsBy(page)}px`);
      assert.deepEqual(await findXpProblems(page), [], name);
    }
    await page.context().close();
  }
  assert.deepEqual(found, []);
});

test('ranks and titles fit their seats in the lobby, and a rank under "Host (you)" starts at the left', limit, async () => {
  for (const { name, state } of xpScreens.filter(({ name }) => name.startsWith('lobby'))) {
    const page = await openRoom(name, 10);
    const signedIn = state!.players.filter(({ rank, connection }) => rank && connection === 'connected');
    assert.equal(await page.locator('[data-rank]').count(), signedIn.length, `${name}: a rank for everyone signed in, and none for a guest`);
    assert.equal(await page.locator('[data-title]').count(), state!.players.filter(({ title }) => title).length, name);
    for (const [width, height] of xpSizes) {
      await resize(page, width, height);
      assert.deepEqual(await findXpProblems(page), [], `${name} at ${width} x ${height}`);
      const offBy = await page.locator('[data-rank]').evaluateAll((ranks) =>
        ranks.map((rank) => {
          const [line, before] = [rank.parentElement!.getBoundingClientRect(), rank.previousElementSibling!.getBoundingClientRect()];
          const { left, top } = rank.getBoundingClientRect();
          return top >= before.bottom - 1 ? Math.abs(left - line.left) : 0;
        }),
      );
      assert.ok(offBy.every((px) => px < 0.5), `${name} at ${width} x ${height}: a rank on its own line is ${Math.max(...offBy)}px off`);
    }
    await resize(page, ...laptop);
    assert.equal(await scrollsBy(page), 0, `${name} scrolls down on a laptop`);
    await page.context().close();
  }
});

for (const half of [0, 1]) {
  test(`the results with ranks and XP only scroll in a low window, part ${half + 1}`, longLimit, async () => {
    const screens = xpScreens.filter(({ name }) => name.startsWith('results')).filter((_, index) => index % 2 === half);
    for (const { name, state, xpUpdate } of screens) {
      const page = await openRoom(name, 10);
      const isSignedIn = name !== 'results-xp-guest';
      assert.equal(await page.locator('[data-xp]').count(), isSignedIn ? 1 : 0, name);
      if (xpUpdate?.gained) await page.getByText(`+${xpUpdate.gained} XP`, { exact: true }).waitFor();
      const luck = state!.results!.luckOrSkill;
      for (const [width, height] of xpSizes) {
        await resize(page, width, height);
        const where = `${name} at ${width} x ${height}`;
        assert.deepEqual(await findXpProblems(page), [], where);
        if (luck) assert.deepEqual(await findLuckProblems(page, luck.sides.length), [], where);
        await checkScroll(page, where);
      }
      await page.context().close();
    }
  });
}

test('when the XP arrives a moment after the results, nothing on the page moves', limit, async () => {
  const page = await openRoom('results-xp-waiting', 10);
  const update = xpScreens.find(({ name }) => name === 'results-xp')!.xpUpdate!;
  const read = () => page.locator('[data-name]').evaluateAll((all) => all.map((element) => element.getBoundingClientRect().toJSON() as object));
  for (const [width, height] of [[390, 664], [390, 844], [768, 1024], [1280, 800], [1528, 732]] as const) {
    await resize(page, width, height);
    io.emit('xp_update', { ...update, status: 'later', gained: 0, level: null });
    await page.getByText('Your XP can’t be saved yet. It comes later.').waitFor();
    const before = await read();
    assert.ok(before.length >= 4);
    io.emit('xp_update', update);
    await page.getByText('+50 XP', { exact: true }).waitFor();
    assert.deepEqual(await read(), before, `at ${width} x ${height}`);
  }
  await page.context().close();
});

// --- Reactions on small screens ------------------------------------------------------

/**
 * The open panel: what it is, whether all six emoji show inside the window, and whether it had
 * to scroll. A panel too tall for the room beside its button moves once it shows, so this waits
 * two frames for that.
 */
const readOpenPanel = (page: Page) =>
  page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const panel = document.querySelector<HTMLElement>('[popover]:popover-open');
    if (!panel) return null;
    const box = panel.getBoundingClientRect();
    const shown = (button: Element) => {
      const { top, bottom, left, right } = button.getBoundingClientRect();
      return top >= Math.max(box.top, 0) - 0.5 && bottom <= Math.min(box.bottom, innerHeight) + 0.5 && left >= 0 && right <= innerWidth + 0.5;
    };
    const emoji = [...panel.querySelectorAll('button[aria-label^="Send "]')];
    return {
      name: panel.getAttribute('aria-label'),
      emoji: emoji.length,
      allShown: emoji.every(shown),
      scrolled: panel.scrollTop,
      hasSound: panel.textContent?.includes('Music') ?? false,
    };
  });

const reactionsIn = (page: Page, region: string) => page.locator(`[data-region="${region}"]`).getByRole('button', { name: 'Reactions', exact: true });

test("reactions have their own button in the draft, and only a Mega draft's phone puts all six emoji in the sound panel", limit, async () => {
  const draft = await openRoom('reactions-draft', 10);
  for (const [width, height] of [[360, 640], [390, 664], [390, 844], [620, 500], [768, 1024], [826, 690], [667, 325], [1000, 480]] as const) {
    const size = `the draft at ${width} x ${height}`;
    await resize(draft, width, height);
    // Below a laptop's width, at the end of the news line. The turn panel has none.
    assert.equal(await reactionsIn(draft, 'turn').count(), 0, size);
    await reactionsIn(draft, 'news').click();
    assert.deepEqual(await readOpenPanel(draft), { name: 'Reactions', emoji: 6, allShown: true, scrolled: 0, hasSound: false }, size);
    await draft.keyboard.press('Escape');
    // The sound panel holds only sound.
    await draft.getByRole('button', { name: /^Sound/ }).filter({ visible: true }).click();
    assert.deepEqual(await readOpenPanel(draft), { name: 'Sound', emoji: 0, allShown: true, scrolled: 0, hasSound: true }, size);
    await draft.keyboard.press('Escape');
  }
  await resize(draft, 1280, 800);
  assert.equal(await reactionsIn(draft, 'news').count(), 0, 'a laptop has it beside Leave');
  await reactionsIn(draft, 'turn').click();
  assert.deepEqual(await readOpenPanel(draft), { name: 'Reactions', emoji: 6, allShown: true, scrolled: 0, hasSound: false });
  await draft.context().close();

  const mega = await openRoom('reactions-mega-open', 10);
  for (const [width, height] of [[360, 568], [360, 640], [390, 664], [430, 932]] as const) {
    await resize(mega, width, height);
    assert.equal(await mega.getByRole('button', { name: 'Reactions', exact: true }).count(), 0, `a Mega draft at ${width} x ${height}`);
    await mega.getByRole('button', { name: /^Sound and reactions/ }).click();
    const panel = await readOpenPanel(mega);
    assert.deepEqual(panel && { ...panel, scrolled: 0 }, { name: 'Sound and reactions', emoji: 6, allShown: true, scrolled: 0, hasSound: true }, `a Mega draft at ${width} x ${height}`);
    assert.equal(panel?.scrolled, 0, 'the emoji show without scrolling');
    await mega.keyboard.press('Escape');
  }
  for (const [width, height] of [[667, 325], [768, 1024], [1280, 800]] as const) {
    await resize(mega, width, height);
    await mega.getByRole('button', { name: 'Reactions', exact: true }).click();
    assert.deepEqual(await readOpenPanel(mega), { name: 'Reactions', emoji: 6, allShown: true, scrolled: 0, hasSound: false }, `a Mega draft at ${width} x ${height}`);
    await mega.keyboard.press('Escape');
  }
  await mega.context().close();
});
