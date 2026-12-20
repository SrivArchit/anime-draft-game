// Step 6: the card that arrives each turn, and the one that flies to whoever took it.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { Page } from 'playwright-core';
import { button, findActive, heading, pickSection, startChrome, startGameServer, startPage, until } from './browser.ts';

const game = await startGameServer();
const home = `http://localhost:${await startPage(await game.start())}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 120_000 };

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

/** What the page showed at the moment a card landed. */
type Landing = { name: string; target: string; missBy: number; widthOff: number; news: string };
type Watched = Window & { landings: Landing[]; flights: number; arrivals: number };

/** Runs in the page. It looks at every flight at the moment before the card fades away. */
function watchFlights(): void {
  const page = window as unknown as Watched;
  Object.assign(page, { landings: [], flights: 0, arrivals: 0 });
  const seen = new WeakSet<Element>(); // in development, React runs every effect twice
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...details) {
    const animation = Reflect.apply(animate, this, details) as Animation;
    if (seen.has(this)) return animation;
    seen.add(this);
    const isFlight = this.matches('[data-flight]');
    if (!isFlight && this.querySelector(':scope > * > article')) page.arrivals += 1;
    if (!isFlight) return animation;
    page.flights += 1;

    animation.pause();
    animation.currentTime = 0.85 * Number(animation.effect?.getComputedTiming().duration);
    const card = this.querySelector('article')!;
    const box = card.getBoundingClientRect();
    const middle = [box.x + box.width / 2, box.y + box.height / 2] as const;
    const name = card.querySelector('h3')!.textContent!;
    const distanceTo = (target: Element) => {
      const { x, y, width, height } = target.getBoundingClientRect();
      return Math.hypot(x + width / 2 - middle[0], y + height / 2 - middle[1]);
    };
    const target = [...document.querySelectorAll('[data-landing]')].sort((a, b) => distanceTo(a) - distanceTo(b))[0]!;
    const news = [...document.querySelectorAll('[role=status]')].map((status) => status.textContent).join(' ');
    page.landings.push({
      name,
      target: target.textContent!,
      missBy: distanceTo(target),
      widthOff: Math.abs(box.width - target.getBoundingClientRect().width),
      news,
    });
    animation.currentTime = 0;
    animation.play();
    return animation;
  };
}

async function openMatch(isStill = false): Promise<Page[]> {
  const window = await openWindow();
  await window.addInitScript(watchFlights);
  const pages: Page[] = [];
  for (const name of ['Archit', 'Rin']) {
    const page = await window.newPage();
    if (isStill) await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(pages[0]?.url() ?? home);
    await page.getByLabel('Your name').fill(name);
    await button(page, pages[0] ? 'Join room' : 'Create room').click();
    await heading(page, 'Lobby').waitFor();
    pages.push(page);
  }
  await button(pages[0]!, 'Start match').click();
  for (const page of pages) await heading(page, 'Draft').waitFor();
  return pages;
}

const read = (page: Page) =>
  page.evaluate(() => {
    const { landings, flights, arrivals } = window as unknown as Watched;
    return { landings, flights, arrivals };
  });

/** The active player takes one attribute. Returns its name. */
async function pick(pages: Page[]): Promise<string> {
  const active = await findActive(pages);
  const choice = pickSection(active).getByRole('button').nth(2);
  const name = (await choice.getAttribute('aria-label'))!;
  await active.bringToFront();
  await choice.click();
  await pickSection(active).waitFor({ state: 'detached' });
  return name;
}

test('a taken card flies to the right place on every page, and never holds up the next turn', limit, async () => {
  const pages = await openMatch();
  for (const [turn, [width, height]] of ([[1528, 732], [1280, 800], [768, 1024], [390, 664]] as const).entries()) {
    for (const page of pages) await page.setViewportSize({ width, height });
    const character = await pages[0]!.locator('article h3').first().innerText();
    const attribute = await pick(pages);
    for (const page of pages) {
      await until('the flight', async () => (await read(page)).landings.length === turn + 1);
      const { name, target, missBy, widthOff, news } = (await read(page)).landings[turn]!;
      const size = `at ${width} x ${height}`;
      assert.equal(name, character, size);
      assert.ok(target.includes(`${attribute}: ${character}`), `it landed on "${target}" ${size}`);
      assert.ok(missBy < 2, `it missed by ${missBy}px ${size}`);
      assert.ok(widthOff < 3, `it is ${widthOff}px too wide or narrow ${size}`);
      assert.ok(news.includes(`took ${attribute} from ${character}.`), 'the next turn must already show');
      await page.bringToFront(); // Chrome stops the animations of other tabs
      await until('the end of the flight', async () => (await page.locator('[data-flight]').count()) === 0, 2_000);
    }
  }
  // One card for each turn: the first one, and one after each pick.
  for (const page of pages) assert.equal((await read(page)).arrivals, 5);

  // Someone who comes back never saw the last card in the middle, so nothing flies.
  const [page] = pages as [Page];
  await page.reload();
  await heading(page, 'Draft').waitFor();
  await page.waitForTimeout(300);
  assert.equal((await read(page)).flights, 0);
  await page.context().close();
});

test('two quick picks: the buttons of the next turn work during the flight', limit, async () => {
  const pages = await openMatch();
  for (let turn = 1; turn <= 4; turn += 1) await pick(pages); // without waiting for anything
  for (const page of pages) {
    await until('four flights', async () => (await read(page)).flights === 4);
    await page.bringToFront();
    await until('the end of the last flight', async () => (await page.locator('[data-flight]').count()) === 0, 2_000);
  }
  await pages[0]!.context().close();
});

test('with reduced motion, cards change in place', limit, async () => {
  const pages = await openMatch(true);
  const attribute = await pick(pages);
  for (const page of pages) {
    await page.getByText(new RegExp(`took ${attribute} from`)).first().waitFor();
    await page.waitForTimeout(300);
    const { flights, arrivals } = await read(page);
    assert.deepEqual([flights, arrivals], [0, 0]);
  }
  await pages[0]!.context().close();
});
