// The landing page in real Chrome, with a stand-in for the game server.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, test } from 'node:test';
import type { Page } from 'playwright-core';
import { Server } from 'socket.io';
import { button, noSidewaysScroll, sees, startChrome, startPage, turnOffWebgl, resize, until } from './browser.ts';
import { makeConfig, makeShowcase, roomCode } from './madeUpRooms.ts';

/** Every request that the page sent. The answer is always no. */
const sent: unknown[] = [];
const http = createServer((_request, response) => response.writeHead(503).end());
const io = new Server(http);
io.on('connection', (socket) =>
  socket.onAny((event, payload, reply) => {
    // The page times the connection every few seconds. That isn't a request.
    if (event === 'check_connection') return reply({ ok: true, data: {} });
    sent.push([event, payload]);
    reply({ ok: false, error: { code: 'ROOM_NOT_FOUND', message: 'There is no room with that code.' } });
  }),
);
await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
after(() => io.close());

const home = `http://localhost:${await startPage((http.address() as AddressInfo).port)}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 60_000 };
const sizes = [[1528, 732], [1280, 800], [768, 1024], [390, 844], [390, 664], [360, 740], [360, 640]] as const;

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

type Options = { path?: string; characters?: number; attributes?: number; isStill?: boolean; before?: (page: Page) => Promise<void> };

/** With 0 characters, the showcase request fails. */
async function openPage({ path = '/', characters = 12, attributes = 10, isStill = false, before }: Options = {}): Promise<Page> {
  const window = await openWindow();
  await window.route('**/api/config', (route) => route.fulfill({ json: makeConfig(attributes) }));
  await window.route('**/api/showcase', (route) =>
    characters === 0 ? route.fulfill({ status: 500 }) : route.fulfill({ json: makeShowcase(characters) }),
  );
  await window.route('https://res.cloudinary.com/**', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>' }),
  );
  const page = await window.newPage();
  if (isStill) await page.emulateMedia({ reducedMotion: 'reduce' });
  await before?.(page);
  await page.goto(home + path);
  await cards(page).first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  return page;
}

const cards = (page: Page) => page.locator('[data-card]');
const texts = (page: Page) => cards(page).allInnerTexts();
const boxOf = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;

for (const [layout, path] of [['without', '/'], ['with', `/room/${roomCode}`]] as const) {
  test(`${layout} an invite, everything fits the first screen at every size`, limit, async () => {
    const page = await openPage({ path });
    for (const [width, height] of sizes) {
      const size = `at ${width} x ${height}`;
      const isPhone = width < 620;
      await resize(page, width, height);
      await until(`the right number of cards ${size}`, async () => (await cards(page).count()) === (width < 1024 ? 5 : 7));
      await noSidewaysScroll(page);
      // The horizon moves a moment after the window changed.
      await until(`a page without scrolling ${size}`, () =>
        page.evaluate(() => document.documentElement.scrollHeight <= innerHeight),
      );

      const form = await boxOf(page, 'form');
      assert.equal(form.width, Math.min(560, width - 32), size);
      assert.ok(Math.abs(form.x * 2 + form.width - width) <= 1, `not in the middle ${size}`);

      // The first row is the name with the main button. Below the divider is the other choice.
      const name = await boxOf(page, '#username');
      const main = (await button(page, path === '/' ? 'Create room' : 'Join room').boundingBox())!;
      const other = (await button(page, path === '/' ? 'Join room' : 'Create a new room').boundingBox())!;
      assert.deepEqual([name.height, main.height, other.height], [48, 48, 48], size);
      assert.equal(main.y, name.y, size);
      assert.ok(other.y > main.y + 48, size);
      assert.equal(other.x + other.width, main.x + main.width, size);

      const title = await page.locator('h1').evaluate((element) => {
        const style = getComputedStyle(element);
        return { lines: Math.round(element.clientHeight / parseFloat(style.lineHeight)), top: element.getBoundingClientRect().top };
      });
      assert.equal(title.lines, isPhone ? 2 : 1, size);
      for (const box of await Promise.all((await cards(page).all()).map((card) => card.boundingBox()))) {
        assert.ok(box && box.y > 0 && box.y + box.height <= title.top, `a card covers the title ${size}`);
        assert.ok(box.x >= -4 && box.x + box.width <= width + 4, `a card is outside the window ${size}`);
      }
    }
    await page.context().close();
  });
}

test('"Climb the Tower" is on the start page for everyone, but not in an invitation', limit, async () => {
  const page = await openPage();
  for (const [width, height] of [[360, 640], [768, 1024], [1280, 800]] as const) {
    await resize(page, width, height);
    const isPhone = width < 620;
    // On a phone the field itself says what it is for. A screen reader hears the same everywhere.
    const label = page.getByText('Have a room code?');
    assert.equal(await label.evaluate((element) => getComputedStyle(element.closest('.max-tablet\\:sr-only')!).clipPath === 'inset(50%)'), isPhone);
    const code = page.getByRole('textbox', { name: 'Room code' });
    assert.equal(await code.getAttribute('placeholder'), 'Room code');
    assert.equal(await code.evaluate((field) => getComputedStyle(field, '::placeholder').color !== 'rgba(0, 0, 0, 0)'), isPhone);
    const [join, climb] = [(await button(page, 'Join room').boundingBox())!, (await button(page, 'Climb the Tower').boundingBox())!];
    assert.ok(climb.y > join.y && climb.height === 48 && Math.abs(climb.x - join.x) < 1 && Math.abs(climb.width - join.width) < 1, `the same column at ${width} x ${height}`);
  }
  await button(page, 'Climb the Tower').click();
  await page.getByRole('heading', { level: 1, name: 'The Tower' }).waitFor();
  await page.context().close();
  const invited = await openPage({ path: `/room/${roomCode}` });
  assert.equal(await button(invited, 'Climb the Tower').count(), 0);
  await invited.context().close();
});

test('each card shows a character and an attribute, and no text is cut off', limit, async () => {
  const page = await openPage({ isStill: true });
  const names = makeConfig(10).attributes.map(({ name }) => name);
  for (const [width, height] of sizes) {
    await resize(page, width, height);
    const isPhone = width < 620;
    await until('the cards', async () => (await cards(page).count()) === (width < 1024 ? 5 : 7));
    const smallest = await page.evaluate(() => {
      const visible = [...document.querySelectorAll('main *')].filter((element) => element.checkVisibility() && element.textContent);
      return Math.min(...visible.map((element) => parseFloat(getComputedStyle(element).fontSize)));
    });
    assert.ok(smallest >= 13, `a text of ${smallest}px at ${width} x ${height}`);
    const found = await texts(page);
    const shown = found.map((text) => names.find((name) => name === text.split('\n').at(-1)));
    assert.ok(!shown.includes(undefined));
    assert.equal(new Set(shown).size, found.length, 'every card has its own attribute');
    assert.equal(found.some((text) => text.includes('Nico Robin')), !isPhone, 'phones show only the attribute');
    // Now with the longest attribute name on every card.
    const cut = await cards(page).evaluateAll((all) =>
      all.map((card) => {
        const attribute = card.firstElementChild!.lastElementChild!;
        const text = attribute.textContent;
        attribute.textContent = 'Combat Skills';
        const overflow = [attribute.scrollWidth - attribute.clientWidth, attribute.scrollHeight - attribute.clientHeight];
        attribute.textContent = text;
        return Math.max(...overflow) > 2; // the font's own space around a letter may stick out by a pixel
      }),
    );
    assert.deepEqual(cut, found.map(() => false), `"Combat Skills" is cut off at ${width} x ${height}`);
  }
  await page.context().close();
});

test('one card at a time changes, and none with reduced motion', limit, async () => {
  for (const isStill of [false, true]) {
    const page = await openPage({ isStill, before: (opening) => resize(opening, 1280, 800) });
    const first = await texts(page);
    await page.waitForTimeout(5_500);
    const second = await texts(page);
    assert.equal(second.filter((text, place) => text !== first[place]).length, isStill ? 0 : 1);
    await page.context().close();
  }
});

test('without enough characters, the cards show attributes', limit, async () => {
  for (const characters of [0, 4]) {
    const page = await openPage({ characters });
    await resize(page, 1280, 800);
    await until('7 cards', async () => (await cards(page).count()) === 7);
    const expected = makeConfig(10).attributes.slice(0, 7).map(({ name, kanji }) => `${kanji}\n${name}`);
    assert.deepEqual((await texts(page)).map((text) => text.replace(/\n+/g, '\n')), expected);
    await page.context().close();
  }
});

test('"How to play" counts the attributes, and closes in three ways', limit, async () => {
  const page = await openPage({ attributes: 8 });
  const dialog = page.getByRole('dialog', { name: 'How to play' });
  assert.equal(await button(page, 'Daily questions').count(), 0, 'accounts are off here');
  const ways = [
    () => button(page, 'Got it').click(),
    () => page.keyboard.press('Escape'),
    () => page.mouse.click(5, 5),
  ];
  for (const close of ways) {
    await button(page, 'How to play').click();
    await dialog.waitFor();
    await sees(page, /all 8 attributes/);
    await dialog.getByText('Take one attribute').click(); // a click inside keeps it open
    assert.equal(await dialog.isVisible(), true);
    await close();
    await dialog.waitFor({ state: 'hidden' });
  }
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'How to play');
  await page.context().close();
});

test('the privacy page opens for everyone, and says nothing about accounts while they are off', limit, async () => {
  const page = await openPage();
  await page.getByLabel('Your name').fill('Archit');
  await button(page, 'Privacy').click();
  await page.getByRole('heading', { level: 1, name: 'Privacy' }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/privacy');
  assert.doesNotMatch(await page.getByRole('main').innerText(), /account|cookie|Google|password/i);
  for (const link of await page.getByRole('main').getByRole('link').all()) assert.match((await link.getAttribute('href')) ?? '', /^https:\/\/github\.com\/SrivArchit/);
  await button(page, 'Back to start').click();
  await button(page, 'Create room').waitFor();
  assert.equal(new URL(page.url()).pathname, '/');

  // Straight to the address, as from a link.
  await page.goto(`${home}/privacy`);
  await page.getByRole('heading', { level: 1, name: 'Privacy' }).waitFor();
  await button(page, 'Back to start').click();
  await button(page, 'Create room').waitFor();
  assert.equal(new URL(page.url()).pathname, '/');
  await page.context().close();
});

test('Enter means the button that a player expects', limit, async () => {
  const page = await openPage();
  const name = page.getByLabel('Your name');
  await name.fill('Archit');
  sent.length = 0;
  await name.press('Enter');
  await until('a new room', async () => sent.length === 1);
  await page.getByLabel('Have a room code?').fill(roomCode);
  await name.press('Enter');
  await until('a joined room', async () => sent.length === 2);
  assert.deepEqual(sent, [['create_room', { username: 'Archit' }], ['join_room', { username: 'Archit', roomCode }]]);
  await page.context().close();

  const invited = await openPage({ path: `/room/${roomCode}` });
  await invited.getByLabel('Your name').fill('Rin');
  await invited.getByLabel('Your name').press('Enter');
  await until('an accepted invite', async () => sent.length === 3);
  await button(invited, 'Create a new room').click();
  await until('another room', async () => sent.length === 4);
  assert.deepEqual(sent.slice(2), [['join_room', { username: 'Rin', roomCode }], ['create_room', { username: 'Rin' }]]);
  await invited.context().close();
});

test('with a wrong invite link, "Use a different code" opens the normal form', limit, async () => {
  const page = await openPage({ path: `/room/${roomCode}` });
  await resize(page, 390, 664);
  await noSidewaysScroll(page);
  assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), 'it must still fit');
  await button(page, 'Use a different code').click();
  const code = page.getByLabel('Have a room code?');
  assert.equal(await code.inputValue(), roomCode);
  assert.equal(await code.evaluate((field) => field === document.activeElement), true);
  await button(page, 'Create room').waitFor();
  assert.equal(new URL(page.url()).pathname, '/');
  await page.reload();
  await page.getByLabel('Have a room code?').waitFor(); // a refresh doesn't bring the invite back
  await page.context().close();
});

test('without WebGL, the landing page works the same', limit, async () => {
  const page = await openPage({ before: async (opening) => void (await opening.addInitScript(turnOffWebgl)) });
  await button(page, 'Join room').waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[data-moon]').isVisible(), true);
  await page.context().close();
});

// The smallest ones are a phone held sideways, and a phone with its keyboard open.
for (const [width, height] of [...sizes, [844, 390], [667, 325], [390, 400]] as const) {
  test(`problems show next to their fields without scrolling at ${width} x ${height}`, limit, async () => {
    const page = await openPage({ isStill: true });
    await resize(page, width, height);
    /** Each problem must be in the window, together with the field it is about, and nothing may cover it. */
    const findHidden = () => page.evaluate(() =>
      [...document.querySelectorAll('form [role=alert]')].flatMap((problem) => {
        const field = document.querySelector(`[aria-describedby="${problem.id}"]`);
        if (!field) return [`${problem.textContent} has no field`];
        const [text, box] = [problem.getBoundingClientRect(), field.getBoundingClientRect()];
        const isNext = text.top >= box.bottom && text.top - box.bottom < 20;
        const isInside = box.top >= 0 && text.bottom <= innerHeight;
        const isOnTop = document.elementFromPoint(text.left + 5, text.top + 5) === problem;
        return isNext && isInside && isOnTop ? [] : [`${problem.textContent}: ${box.top} to ${text.bottom}`];
      }));
    const alerts = page.getByRole('alert');

    await page.getByRole('button', { name: 'Join room' }).click();
    assert.equal(await alerts.count(), 2); // the name and the code
    assert.deepEqual(await findHidden(), []);

    await page.getByLabel('Your name').fill('Rin');
    await page.getByLabel('Have a room code?').fill(roomCode);
    await page.getByRole('button', { name: 'Join room' }).click();
    await alerts.getByText('There is no room with that code.').waitFor(); // the server's answer
    assert.equal(await alerts.count(), 1);
    assert.deepEqual(await findHidden(), []);

    await page.getByLabel('Your name').fill('');
    await page.getByRole('button', { name: 'Create room' }).click();
    await alerts.getByText('Your name must have 2 to 16 characters.').waitFor();
    assert.deepEqual(await findHidden(), []);
  });
}
