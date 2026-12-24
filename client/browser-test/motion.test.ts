// The card that arrives each turn, the one that flies to whoever took it, and the results being dealt.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { Page } from 'playwright-core';
import { attributes } from '../../server/src/config/game.ts';
import { button, findActive, heading, pickSection, startChrome, startGameServer, startPage, resize, until, voteForOwnTeams } from './browser.ts';

const game = await startGameServer();
const home = `http://localhost:${await startPage(await game.start())}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 120_000 };
const slots = attributes.length;

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

/** What the page showed at the moment a card landed. */
type Landing = { name: string; target: string; missBy: number; widthOff: number; news: string };
type Watched = Window & { landings: Landing[]; flights: number; arrivals: number; deals: number };

/** Runs in the page. It looks at every flight at the moment before the card fades away. */
function watchFlights(): void {
  const page = window as unknown as Watched;
  Object.assign(page, { landings: [], flights: 0, arrivals: 0, deals: 0 });
  const seen = new WeakSet<Element>(); // in development, React runs every effect twice
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...details) {
    const animation = Reflect.apply(animate, this, details) as Animation;
    if (seen.has(this)) return animation;
    seen.add(this);
    const isFlight = this.matches('[data-flight]');
    if (!isFlight && this.querySelector(':scope > * > article')) page.arrivals += 1;
    // A deal comes from far away. Another player's cards only rise a little.
    if (this.matches('[data-dealt]') && String((details[0] as Keyframe[])[0]?.transform).includes('rotate')) page.deals += 1;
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
    const { landings, flights, arrivals, deals } = window as unknown as Watched;
    return { landings, flights, arrivals, deals };
  });

/** The active player takes one attribute. Returns its name. */
async function pick(pages: Page[]): Promise<string> {
  const active = await findActive(pages);
  const free = pickSection(active).getByRole('button');
  const choice = free.nth(Math.min(2, (await free.count()) - 1)); // near the end, fewer are left
  const name = (await choice.getAttribute('aria-label'))!;
  await active.bringToFront();
  await choice.click();
  await pickSection(active).waitFor({ state: 'detached' });
  return name;
}

test('a taken card flies to the right place on every page, and never holds up the next turn', limit, async () => {
  const pages = await openMatch();
  for (const [turn, [width, height]] of ([[1528, 732], [1280, 800], [768, 1024], [390, 664]] as const).entries()) {
    for (const page of pages) await resize(page, width, height);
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

test('the last card flies to its slot, the vote opens, and then the results are dealt', limit, async () => {
  const pages = await openMatch();
  for (let turn = 1; turn < 2 * slots; turn += 1) await pick(pages);
  const character = await pages[0]!.locator('article h3').first().innerText();
  const attribute = await pick(pages);
  for (const page of pages) {
    await page.bringToFront();
    await heading(page, 'Who do you think won?').waitFor();
    const { landings, flights, arrivals, deals } = await read(page);
    const last = landings.at(-1)!;
    assert.equal(flights, 2 * slots);
    assert.equal(arrivals, 2 * slots, 'no card may arrive after the last one');
    assert.ok(last.target.includes(`${attribute}: ${character}`), `it landed on "${last.target}"`);
    assert.ok(last.missBy < 2, `it missed by ${last.missBy}px`);
    assert.ok(last.news.includes('Last card taken'), last.news);
    assert.equal(deals, 0, 'nothing is dealt during the vote');
  }
  await voteForOwnTeams(pages);
  for (const page of pages) {
    await page.bringToFront();
    await until('the deal', async () => (await read(page)).deals === slots);

    // Another player's cards, and the page after a refresh, are not dealt again.
    await page.locator('[aria-pressed=false]').first().click();
    assert.equal((await read(page)).deals, slots);
    await page.reload();
    await heading(page, /^Results: /).waitFor();
    assert.equal((await read(page)).deals, 0);
  }

  const [page] = pages as [Page];
  for (const [width, height] of [[1528, 732], [1280, 800], [1024, 768], [768, 1024], [390, 844], [390, 664]] as const) {
    const size = `at ${width} x ${height}`;
    await resize(page, width, height);
    const found = await page.evaluate(() => {
      const boxOf = (element: Element) => element.getBoundingClientRect();
      const cards = [...document.querySelectorAll('[data-dealt]')].map(boxOf);
      const texts = [...document.querySelectorAll('main *')].filter((element) => element.checkVisibility() && element.textContent);
      return {
        tooWide: document.documentElement.scrollWidth - innerWidth,
        tooTall: document.documentElement.scrollHeight - innerHeight,
        panelEnds: boxOf(document.querySelector('.punched')!).bottom,
        cardsStart: Math.min(...cards.map(({ top }) => top)),
        cardsEnd: Math.max(...cards.map(({ bottom }) => bottom)),
        buttonStarts: boxOf([...document.querySelectorAll('main button')].at(-1)!).top, // Back to start
        smallest: Math.min(...texts.map((element) => parseFloat(getComputedStyle(element).fontSize))),
      };
    });
    assert.ok(found.tooWide <= 0 && found.tooTall <= 0, `it scrolls ${size}: ${JSON.stringify(found)}`);
    assert.ok(found.panelEnds <= found.cardsStart, `a card covers the scores ${size}`);
    assert.ok(found.cardsEnd <= found.buttonStarts, `a card covers the button ${size}`);
    assert.ok(found.smallest >= 13, `a text of ${found.smallest}px ${size}`);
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

  for (let turn = 2; turn <= 2 * slots; turn += 1) await pick(pages);
  await voteForOwnTeams(pages);
  for (const page of pages) {
    const { flights, deals } = await read(page);
    assert.deepEqual([flights, deals], [0, 0]);
  }
  await pages[0]!.context().close();
});
