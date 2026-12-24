// Plays the game in real Chrome, against the real server with the real limits.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { BrowserContext, Page } from 'playwright-core';
import { attributes } from '../../server/src/config/game.ts';
import {
  button,
  countPicks,
  findActive,
  heading,
  noSidewaysScroll,
  phoneHost,
  pickSection,
  sees,
  startChrome,
  startGameServer,
  startPage,
  turnOffWebgl,
  until,
  voteForOwnTeams,
  waitForPicks,
  resize,
} from './browser.ts';

const game = await startGameServer();
const gamePort = await game.start();
const pagePort = await startPage(gamePort);
const { openWindow, problems } = await startChrome();
const home = `http://localhost:${pagePort}`;
const limit = { timeout: 120_000 };
const slots = attributes.length; // each player fills this many

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

async function enterName(page: Page, name: string): Promise<void> {
  await page.getByLabel('Your name').fill(name);
}

/** Each player is one tab of the same window. Guests open the invite link. */
async function openLobby(window: BrowserContext, names: string[], seconds = '20', address = home): Promise<Page[]> {
  const pages: Page[] = [];
  for (const name of names) {
    const page = await window.newPage();
    const [host] = pages;
    if (host) {
      await page.goto(host.url());
      await enterName(page, name);
      await button(page, 'Join room').click();
    } else {
      await page.goto(address);
      await enterName(page, name);
      await button(page, 'Create room').click();
    }
    await heading(page, 'Lobby').waitFor();
    pages.push(page);
  }
  await pages[0]?.getByRole('radio', { name: `${seconds} seconds` }).click();
  return pages;
}

async function openMatch(window: BrowserContext, names: string[], seconds = '20'): Promise<Page[]> {
  const pages = await openLobby(window, names, seconds);
  for (const page of pages.slice(1)) await sees(page, `${seconds} seconds`);
  await button(pages[0] as Page, 'Start match').click();
  for (const page of pages) await heading(page, 'Draft').waitFor();
  return pages;
}

const freeButtons = (page: Page) => pickSection(page).getByRole('button');

/** The active player clicks their last free attribute. */
async function pick(pages: Page[]): Promise<Page> {
  const active = await findActive(pages);
  await active.bringToFront(); // as a player would. Chrome draws the other tabs slowly
  const picks = await countPicks(active);
  await freeButtons(active).last().click();
  await waitForPicks(pages, picks + 1);
  return active;
}

const secondsOn = async (page: Page) => Number.parseInt((await page.getByRole('timer').textContent()) ?? '', 10);
/** Such as "Rin is picking: Tony Tony Chopper 12". */
async function turnOn(page: Page): Promise<string> {
  const turn = await page.getByRole('region', { name: 'Turn', exact: true }).getByRole('heading').textContent();
  return `${turn}: ${await page.getByRole('article', { name: 'Character' }).getByRole('heading').textContent()}`;
}

test('a full match in three tabs, with a click at 0 seconds and a pick by the server', limit, async () => {
  const window = await openWindow();
  const pages = await openMatch(window, ['Archit', 'Rin', 'Sixteen letters!'], '10');
  for (const page of pages) await noSidewaysScroll(page);

  // Only one tab has buttons, and all three show the same character.
  const active = await findActive(pages);
  assert.equal((await Promise.all(pages.map((page) => pickSection(page).count()))).reduce((a, b) => a + b), 1);
  const characters = await Promise.all(pages.map(async (page) => (await turnOn(page)).replace(/^.*: /, '')));
  assert.equal(new Set(characters).size, 1);

  // At 0 seconds the buttons still work, because of the server's hidden extra time.
  await active.bringToFront();
  await sees(active, /^0 seconds left$/);
  assert.equal(await freeButtons(active).first().isEnabled(), true);
  await button(active, 'Aura').click();
  await waitForPicks(pages, 1);
  assert.equal(await active.getByText('picked by the server').count(), 0);

  // Rin does nothing. The page waits at 0, and then shows the server's pick.
  const rin = await findActive(pages);
  await freeButtons(rin).first().focus();
  await sees(rin, /^0 seconds left$/);
  assert.equal(await countPicks(rin), 1, 'the page must not end the turn by itself');
  for (const page of pages) await sees(page, page === rin ? /^Time ran out, so you got / : /^Time ran out, so Rin got /);
  for (const page of pages) assert.equal(await page.getByText('(picked by the server)').count(), 1);
  const focused = await rin.evaluate(() => document.activeElement?.tagName);
  assert.equal(focused, 'H2', 'the focus must not be lost with the buttons');

  for (let picks = 2; picks < 3 * slots - 2; picks += 1) await pick(pages);

  // Archit has picked everything and the others have not, so the warnings differ.
  const [archit, second] = pages as [Page, Page, Page];
  await sees(archit, 'You have picked everything. Wait here for the results.');
  const warnings = [
    [archit, "You’ll still be ranked, but you can’t come back to see the results."],
    [second, "You’ll forfeit and can’t come back."],
  ] as const;
  for (const [page, text] of warnings) {
    await button(page, 'Leave match').click();
    assert.equal(await page.getByRole('dialog').getByText(text, { exact: true }).isVisible(), true);
    await button(page, 'Stay').click();
    assert.equal(await page.getByRole('dialog').count(), 0);
  }
  await pick(pages);
  await pick(pages);
  await voteForOwnTeams(pages);

  const names = ['Archit', 'Rin', 'Sixteen letters!'];
  const seen: string[][] = [];
  for (const [index, page] of pages.entries()) {
    await heading(page, /^Results: (.+ wins?|It’s a draw)$/).waitFor();
    // Only the own name differs: it says "You". Each tile ends with its votes, here 1 each.
    const scores = await page.getByRole('button', { name: /points/ }).evaluateAll((all) => all.map((one) => one.textContent ?? ''));
    for (const text of scores) assert.match(text, /1 vote$/);
    seen.push(scores.map((text) => text.replace(/\. You(?=1 vote$)/, `. ${names[index]!}`)));
    await noSidewaysScroll(page);
  }
  assert.deepEqual([seen[1], seen[2]], [seen[0], seen[0]], 'everyone sees the same results');
  assert.equal(seen[0]?.length, 3);
  for (const text of seen[0] ?? []) assert.match(text, /^\d+\.\d\d points[123]\. .+$/);

  // The cards of whoever is chosen, with one best and one weakest pick.
  for (const player of await archit.getByRole('button', { name: /points/ }).all()) {
    await player.click();
    assert.equal(await player.getAttribute('aria-pressed'), 'true');
    assert.equal(await archit.locator('[aria-pressed=true]').count(), 1);
    const name = (await player.getAttribute('data-name'))!;
    await heading(archit, name === 'You' ? 'Your cards' : `${name}’s cards`).waitFor();
    assert.equal(await archit.getByRole('main').getByRole('listitem').filter({ hasText: /: Tony Tony Chopper/ }).count(), slots);
    for (const mark of ['Best pick', 'Weakest pick']) assert.equal(await archit.getByText(mark, { exact: true }).count(), 1, mark);
  }
  // On a phone, Leave room is only "Leave".
  await button(archit, 'Leave').click();
  await heading(archit, 'Anime Attribute Draft').waitFor();
  assert.equal(new URL(archit.url()).pathname, '/');
  await window.close();
});

test('a refresh on your own turn keeps the seat, the turn, the character and the time', limit, async () => {
  const window = await openWindow();
  const pages = await openMatch(window, ['Archit', 'Rin']);
  await pick(pages);
  await pick(pages);
  const active = await findActive(pages);
  await until('some time to pass', async () => (await secondsOn(active)) <= 17);
  const [turn, seconds] = [await turnOn(active), await secondsOn(active)];

  await active.reload();
  await heading(active, 'Draft').waitFor();
  assert.equal(await turnOn(active), turn);
  const left = await secondsOn(active);
  assert.ok(left <= seconds && left >= seconds - 2, `${seconds} seconds became ${left}`);
  assert.equal(await countPicks(active), 2);
  for (const page of pages) if (page !== active) await sees(page, 'Archit is back.');
  await pick(pages);
  await window.close();
});

test('turning the phone sideways during a turn and back: the turn and its time go on', limit, async () => {
  const window = await openWindow();
  const pages = await openMatch(window, ['Archit', 'Rin']);
  const active = await findActive(pages);
  await resize(active, 390, 664);
  const [turn, seconds, start] = [await turnOn(active), await secondsOn(active), Date.now()];
  for (const [width, height] of [[844, 390], [390, 664], [844, 390]] as const) {
    await resize(active, width, height);
    await noSidewaysScroll(active);
    assert.equal(await turnOn(active), turn);
    const free = freeButtons(active);
    assert.equal(await free.count(), slots);
    // Every slot is on the screen, with nothing in front of it.
    const hidden = await free.evaluateAll((all) => all.filter((slot) => {
      const { left, top, right, bottom } = slot.getBoundingClientRect();
      return bottom > innerHeight || right > innerWidth || !slot.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
    }).length);
    assert.equal(hidden, 0, `slots are covered at ${width} x ${height}`);
  }
  await until('some time to pass', async () => (await secondsOn(active)) <= seconds - 3);
  const [left, expected] = [await secondsOn(active), seconds - (Date.now() - start) / 1000];
  assert.ok(Math.abs(left - expected) <= 1.5, `${left} seconds left instead of ${expected}`);
  await pick(pages); // while it is still sideways
  await resize(active, 390, 664);
  assert.equal(await countPicks(active), 1);
  await window.close();
});

test('the same seat in a second tab: the old tab says so, and nobody forfeits', limit, async () => {
  const window = await openWindow();
  const [archit, rin] = (await openMatch(window, ['Archit', 'Rin'])) as [Page, Page];

  // Chrome's "Duplicate tab" copies sessionStorage, and so does a tab that a page opens.
  const opening = window.waitForEvent('page');
  await archit.evaluate(() => void globalThis.open(location.href));
  const copy = await opening;
  await heading(copy, 'Draft').waitFor();
  await sees(archit, 'Your seat is now open in another tab. Continue there. You can close this one.');
  await archit.close();

  // The countdown would be 10 seconds. The seat must still be there after that.
  await new Promise((resolve) => setTimeout(resolve, 11_000));
  assert.equal(await rin.getByText(/Forfeited|Reconnecting/).count(), 0);
  await pick([copy, rin]);
  await window.close();
});

test('a page that sleeps for 12 seconds, as on a locked phone, gets its seat back', limit, async () => {
  const window = await openWindow();
  const [archit] = (await openLobby(window, ['Archit'])) as [Page];
  const phoneWindow = await openWindow(); // a window of its own, because tabs of one window can sleep together
  const rin = await phoneWindow.newPage();
  await rin.goto(archit.url());
  await enterName(rin, 'Rin');
  await button(rin, 'Join room').click();
  await sees(archit, 'Rin joined.'); // otherwise Start can reach the server first
  await button(archit, 'Start match').click();
  await heading(rin, 'Draft').waitFor();

  // With its JavaScript stopped, the page can't answer the server any more.
  const chrome = await phoneWindow.newCDPSession(rin);
  await chrome.send('Debugger.enable');
  await chrome.send('Debugger.pause');
  await sees(archit, /^Reconnecting, \d+ seconds left$/); // the server notices within 10 seconds
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  await chrome.send('Debugger.disable');
  await sees(archit, 'Rin is back.');
  await pick([archit, rin]);
  await window.close();
  await phoneWindow.close();
});

test('a server restart in the middle of a match', limit, async () => {
  const window = await openWindow();
  const pages = await openMatch(window, ['Archit', 'Rin', 'Sora']);
  for (let picks = 0; picks < 4; picks += 1) await pick(pages);
  const turns = await Promise.all(pages.map(turnOn));
  await new Promise((resolve) => setTimeout(resolve, 500)); // the last save

  await game.kill();
  for (const page of pages) {
    await sees(page, 'Your seat is held for about 10 seconds.');
    assert.equal(await page.locator('main.grayscale').count(), 1, 'the room loses its colour');
    assert.equal(await countPicks(page), 4, 'the match stays visible');
    assert.equal(await button(page, 'Leave match').isEnabled(), false);
  }
  assert.equal(await freeButtons(await findActive(pages)).first().isEnabled(), false);
  await game.start(gamePort);

  for (const page of pages) {
    await until('the connection', async () => (await page.getByText('Your seat is held').count()) === 0);
    assert.equal(await page.locator('main.grayscale').count(), 0, 'the colour comes back');
    await until('everyone to return', async () => (await page.getByText(/Reconnecting|Paused/).count()) === 0);
  }
  assert.deepEqual(await Promise.all(pages.map(turnOn)), turns);
  for (let picks = 4; picks < 3 * slots; picks += 1) await pick(pages);
  await voteForOwnTeams(pages);
  await window.close();
});

test('nine quick clicks on anime are one request, and the lobby shows them everywhere', limit, async () => {
  const window = await openWindow();
  const [host, guest] = (await openLobby(window, ['Archit', 'Rin'])) as [Page, Page];
  const requests: string[] = [];
  host.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => void (String(payload).includes('animeCategories') && requests.push(String(payload))));
  });
  const switching = host.waitForEvent('websocket'); // the test sees only a connection that opens from here on
  await host.reload();
  await switching;
  await host.getByLabel('Bleach (10)').waitFor();
  await new Promise((resolve) => setTimeout(resolve, 1_000));

  await host.bringToFront();
  for (const anime of ['Bleach', 'Death Note', 'Dragon Ball Z', 'Haikyu', 'Jujutsu Kaisen', 'Monster', 'One Piece', 'Trigun', 'Vagabond']) {
    await host.getByLabel(`${anime} (10)`).click();
  }
  await sees(guest, /^Naruto$/);
  assert.equal(requests.length, 1, requests.join());
  assert.equal(await host.getByLabel('All anime').isChecked(), false);
  assert.equal(await host.getByLabel('Naruto (10)').isChecked(), true);

  // With nothing ticked, nothing is sent and Start explains why.
  await host.getByLabel('Naruto (10)').click();
  await button(host, 'Start match').click();
  assert.equal(await host.getByRole('alert').innerText(), 'Choose at least one anime.');

  // Start right after a tick uses that tick.
  await host.getByLabel('Monster (10)').click();
  await button(host, 'Start match').click();
  await sees(guest, 'From Monster');
  await window.close();
});

test("another room's link in a tab that is in a room: stay, or leave and join", limit, async () => {
  const window = await openWindow();
  const [host] = (await openLobby(window, ['Kai'])) as [Page];
  const link = host.url();
  const newCode = link.slice(-6);
  const pages = await openMatch(window, ['Archit', 'Rin']);
  const [archit, rin] = pages as [Page, Page];
  const oldCode = archit.url().slice(-6);
  const message = `You’re still in room ${oldCode}. Leave it to join ${newCode}.`;

  // Staying: the match goes on as if nothing had happened.
  await archit.goto(link);
  await sees(archit, message);
  await heading(archit, 'Draft').waitFor();
  assert.equal(archit.url().slice(-6), oldCode);
  await button(archit, `Stay in room ${oldCode}`).click();
  assert.equal(await archit.getByText(message).count(), 0);
  await pick(pages);

  // Leaving: the normal warning first, and then the start page with the new code.
  await archit.goto(link);
  await sees(archit, message);
  await noSidewaysScroll(archit);
  await button(archit, `Leave room ${oldCode}`).click();
  await archit.getByRole('dialog').getByText("You’ll forfeit and can’t come back.", { exact: true }).waitFor();
  await button(archit, 'Leave').click();
  await heading(archit, 'Anime Attribute Draft').waitFor();
  await sees(archit, `You’re invited to room ${newCode}`);
  await heading(rin, 'Results: You win').waitFor();
  await sees(rin, 'Everyone else left, so there are no scores.');

  await archit.reload(); // the address keeps the code
  await sees(archit, `You’re invited to room ${newCode}`);
  await enterName(archit, 'Archit');
  await button(archit, 'Join room').click();
  await sees(host, 'Archit joined.');
  assert.equal(await archit.getByText("You’re still in room").count(), 0);

  // After a match there is nothing to lose, so it leaves without a question.
  await rin.goto(link);
  await button(rin, `Leave room ${oldCode}`).click();
  await heading(rin, 'Anime Attribute Draft').waitFor();
  await sees(rin, `You’re invited to room ${newCode}`);
  await window.close();
});

// --- Keyboard -------------------------------------------------------------------------

/** Presses Tab until the element with this name has the focus, as a player would. */
async function tabTo(page: Page, name: string): Promise<void> {
  for (let presses = 0; presses < 60; presses += 1) {
    const found = await page.evaluate((wanted) => {
      const element = document.activeElement as HTMLInputElement | null;
      const label = element?.getAttribute('aria-label') ?? element?.labels?.[0]?.textContent ?? element?.textContent ?? '';
      return label.trim() === wanted;
    }, name);
    if (found) return;
    await page.keyboard.press('Tab');
  }
  assert.fail(`Tab never reached "${name}"`);
}

const focusedTag = (page: Page) => page.evaluate(() => document.activeElement?.tagName);

test('a whole match with only the keyboard', limit, async () => {
  const window = await openWindow();
  const archit = await window.newPage();
  await archit.goto(home);
  await tabTo(archit, 'Your name');
  await archit.keyboard.type('Archit');
  await tabTo(archit, 'Create room');
  await archit.keyboard.press('Enter');
  await heading(archit, 'Lobby').waitFor();
  assert.equal(await focusedTag(archit), 'H1');

  const rin = await window.newPage();
  await rin.goto(home);
  await tabTo(rin, 'Your name');
  await rin.keyboard.type('Rin');
  await tabTo(rin, 'Have a room code?');
  await rin.keyboard.type((await archit.getByLabel('Room code', { exact: true }).inputValue()).toLowerCase());
  await rin.keyboard.press('Enter');
  await heading(rin, 'Lobby').waitFor();

  await tabTo(archit, '15 seconds');
  await archit.keyboard.press('ArrowRight');
  await sees(rin, '20 seconds');
  await tabTo(archit, 'Bleach (10)');
  await archit.keyboard.press('Space');
  await sees(rin, /^Death Note, /);
  await tabTo(archit, 'Start match');
  await archit.keyboard.press('Enter');

  const pages = [archit, rin];
  for (const page of pages) await heading(page, 'Draft').waitFor();
  await tabTo(archit, 'Leave match');
  await archit.keyboard.press('Enter');
  await archit.getByRole('dialog').waitFor();
  await archit.keyboard.press('Escape');
  assert.equal(await archit.getByRole('dialog').count(), 0);
  assert.equal(await archit.evaluate(() => document.activeElement?.textContent), 'Leave match');
  await archit.keyboard.press('Control+Home');

  for (let picks = 0; picks < 2 * slots; picks += 1) {
    const active = await findActive(pages);
    await active.bringToFront();
    const name = (await freeButtons(active).first().getAttribute('aria-label')) ?? '';
    await tabTo(active, name);
    await active.keyboard.press('Enter');
    if (picks < 2 * slots - 1) await waitForPicks(pages, picks + 1);
    if (picks < 2 * slots - 2) assert.equal(await focusedTag(active), 'H2', 'the focus moves on with the turn');
  }
  // The vote, with the keyboard too. The page starts at its heading.
  for (const page of pages) {
    await heading(page, 'Who do you think won?').waitFor();
    await page.bringToFront();
    assert.equal(await focusedTag(page), 'H1');
    await tabTo(page, 'Vote for your own team');
    await page.keyboard.press('Enter');
  }
  for (const page of pages) await heading(page, /^Results: /).waitFor();
  assert.equal(await focusedTag(archit), 'H1');
  await tabTo(archit, 'Play again');
  await archit.keyboard.press('Enter');
  await button(archit, 'Not ready').waitFor();
  await tabTo(archit, 'Leave'); // "Leave room" on a wider screen
  await archit.keyboard.press('Enter');
  await heading(archit, 'Anime Attribute Draft').waitFor();
  await window.close();
});

// --- Copying --------------------------------------------------------------------------

test('a match in a browser without WebGL: the flat moon keeps the time, and picks work', limit, async () => {
  const window = await openWindow();
  await window.addInitScript(turnOffWebgl);
  const pages = await openMatch(window, ['Archit', 'Rin'], '10');
  const shadowOn = async (page: Page) => Number(await page.locator('[data-moon]').getAttribute('data-moon'));

  for (const page of pages) assert.equal(await page.locator('[data-sky]').isVisible(), false);
  const waiting = await findActive(pages);
  await until('the shadow to cross half of the moon', async () => (await shadowOn(waiting)) > 0.5);
  for (const page of pages) {
    const [shadow, seconds] = [await shadowOn(page), await secondsOn(page)];
    assert.ok(Math.abs(1 - shadow - seconds / 10) < 0.2, `the shadow is at ${shadow} with ${seconds} seconds left`);
  }
  await pick(pages);
  for (const page of pages) await until('a full moon for the next turn', async () => (await shadowOn(page)) < 0.3);
  await pick(pages);
  await window.close();
});

test('copying works at localhost, and on plain http the text is selected instead', limit, async () => {
  const window = await openWindow();
  await window.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: home });
  const [local] = (await openLobby(window, ['Archit'])) as [Page];
  await sees(local, 'The invite link only works on this computer.');
  await sees(local, 'Keep this page open during the match. If you lock your phone or switch apps for about 20 seconds, you can forfeit.');
  await button(local, 'Copy invite link').click();
  await sees(local, 'Invite link copied.');
  const link = local.url();
  assert.equal(await local.evaluate(() => navigator.clipboard.readText()), link);

  const phoneHome = `http://${phoneHost}:${pagePort}`;
  const [phone, friend] = (await openLobby(window, ['Rin', 'Sora'], '20', phoneHome)) as [Page, Page];
  assert.equal(await phone.evaluate(() => 'clipboard' in navigator), false, 'the browser must block copying here');
  assert.equal(await phone.getByText('only works on this computer').count(), 0);
  for (const name of ['Room code', 'Invite link']) {
    await button(phone, `Copy ${name.toLowerCase()}`).click();
    await sees(phone, 'Your browser blocked copying. The text is selected, so you can copy it yourself.');
    const selected = await phone.evaluate(() => {
      const field = document.activeElement as HTMLInputElement;
      return field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0);
    });
    assert.equal(selected, await phone.getByLabel(name, { exact: true }).inputValue());
  }
  await sees(friend, 'Waiting for Rin to start the match.');
  await noSidewaysScroll(phone);
  await window.close();
});

test('the lobby fits a laptop window, and on a phone Start match is always on the screen', limit, async () => {
  const window = await openWindow();
  const [host] = (await openLobby(window, ['WWWWWWWWWWWWWWWW'])) as [Page];
  await host.getByRole('checkbox', { name: 'Vagabond (10)' }).waitFor();
  await button(host, 'Start match').click();
  await sees(host, 'You need at least two players to start.'); // the panel is at its tallest with an error
  for (const [width, height] of [[1528, 732], [1280, 800], [1024, 768], [768, 1024], [390, 844], [390, 664], [360, 740]] as const) {
    await resize(host, width, height);
    await noSidewaysScroll(host);
    const start = (await button(host, 'Start match').boundingBox())!;
    assert.ok(start.y >= 0 && start.y + start.height <= height, `Start match is outside the window at ${width} x ${height}`);
    const code = await host.getByLabel('Room code').evaluate((field: HTMLInputElement) => field.scrollWidth - field.clientWidth);
    assert.equal(code, 0, `the room code is cut off at ${width}px`);
    if (width < 1280) continue;
    const below = await host.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
    assert.equal(below, 0, `the lobby scrolls by ${below}px at ${width} x ${height}`);
  }
  await window.close();
});

test('on a touch screen, everything you can tap is at least 44px tall and wide', limit, async () => {
  const window = await openWindow({ isTouch: true });
  async function check(page: Page, where: string): Promise<void> {
    for (const [width, height] of [[390, 664], [768, 1024], [844, 390], [1280, 800]] as const) {
      await resize(page, width, height);
      const { count, small } = await page.evaluate(() => {
        const root = document.querySelector('dialog[open]') ?? document.body;
        const targets = [...root.querySelectorAll('button, a[href], input:not([readonly])')].filter((target) => target.checkVisibility());
        const small = targets.flatMap((target) => {
          // A tap anywhere on the label of a radio button or a checkbox works too.
          const { width, height } = (target.closest('label') ?? target).getBoundingClientRect();
          return width < 43.9 || height < 43.9 ? [`${target.getAttribute('aria-label') ?? target.textContent}: ${width} x ${height}`] : [];
        });
        return { count: targets.length, small };
      });
      assert.ok(count > 0, where);
      assert.deepEqual(small, [], `${where} at ${width} x ${height}`);
    }
  }
  const start = await window.newPage();
  await start.goto(home);
  assert.ok(await start.evaluate(() => matchMedia('(pointer: coarse)').matches));
  await check(start, 'the start page');
  await start.close();

  const pages = await openLobby(window, ['Archit', 'Rin']);
  const [archit] = pages as [Page];
  await check(archit, 'the lobby');
  await button(archit, 'Start match').click();
  await heading(archit, 'Draft').waitFor();
  const active = await findActive(pages);
  await check(active, 'the draft');
  await button(active, 'Leave match').click();
  await check(active, 'the Leave dialog');
  await window.close();
});

test('on a short phone, every setting in the lobby can stand clear above the Start button', limit, async () => {
  const window = await openWindow();
  const [host] = (await openLobby(window, ['Archit'])) as [Page];
  await host.getByRole('checkbox', { name: 'Vagabond (10)' }).waitFor();
  await button(host, 'Start match').click();
  await sees(host, 'You need at least two players to start.'); // makes the bar at the bottom taller
  for (const [width, height] of [[390, 664], [360, 740]] as const) {
    await resize(host, width, height);
    const covered = await host.evaluate(() => {
      const start = [...document.querySelectorAll('button')].find((found) => found.textContent === 'Start match')!;
      const bar = start.closest('[class*=sticky]')!;
      const settings = [...document.querySelectorAll<HTMLInputElement>('input[type=radio], input[type=checkbox]')];
      const problems: string[] = [];
      // With the keyboard, each one scrolls into view by itself.
      for (const setting of settings) {
        scrollTo(0, 0);
        setting.focus();
        if (document.activeElement !== setting) continue; // this number of seats isn't allowed now
        const { top, bottom } = setting.getBoundingClientRect();
        if (top < 0 || bottom > bar.getBoundingClientRect().top) problems.push(`focus: ${setting.labels![0]!.textContent}`);
      }
      // With a finger, at the end of the page.
      scrollTo(0, document.documentElement.scrollHeight);
      const last = [...document.querySelectorAll('p')].find((found) => found.textContent?.startsWith('The numbers are characters'))!;
      for (const part of [settings.at(-1)!, last]) {
        if (part.getBoundingClientRect().bottom > bar.getBoundingClientRect().top) problems.push('the end of the list');
      }
      return { problems, checked: settings.length };
    });
    assert.ok(covered.checked >= 17);
    assert.deepEqual(covered.problems, [], `at ${width} x ${height}`);
  }
  await window.close();
});

test('the draft never scrolls, and every attribute name fits in its slot', limit, async () => {
  const window = await openWindow();
  const pages = await openMatch(window, ['WWWWWWWWWWWWWWWW', 'Rin', 'Sora', 'Kai']);
  await pick(pages);
  await pick(pages);
  const [page] = pages as [Page];
  await page.bringToFront();
  // The card that is still arriving is turned and higher up, so it would look too small.
  await page.waitForFunction(() => document.getAnimations().every(({ playState }) => playState !== 'running'));
  for (const [width, height] of [[1528, 732], [1280, 720], [1024, 768], [1920, 1080], [768, 1024], [390, 844], [390, 664], [360, 740], [844, 390], [667, 325]] as const) {
    const size = `at ${width} x ${height}`;
    await resize(page, width, height);
    await noSidewaysScroll(page);
    const found = await page.evaluate(() => {
      const root = document.documentElement;
      const slots = [...document.querySelectorAll('section[aria-label="Pick one attribute"] li, section[aria-label="Your build"] li')];
      const isCut = (text: Element) => text.scrollWidth > text.clientWidth + 1;
      const card = document.querySelector('article')!.getBoundingClientRect();
      const friends = document.querySelector('section[aria-label="Your friends"]')!.getBoundingClientRect();
      const turn = document.querySelector('section[aria-label="Turn"]')!.getBoundingClientRect();
      const touches = (a: DOMRect, b: DOMRect) => a.left < b.right - 8 && b.left < a.right - 8 && a.top < b.bottom - 8 && b.top < a.bottom - 8;
      return {
        below: root.scrollHeight - root.clientHeight,
        slots: slots.length,
        cut: slots.flatMap((slot) => [...slot.querySelectorAll('p, button > span')].filter(isCut).map((text) => text.textContent)),
        overlaps: [touches(card, friends), touches(card, turn), touches(friends, turn)],
        cardHeight: card.height,
        boxes: [card, friends, turn].map(({ left, top, right, bottom }) => [left, top, right, bottom].map(Math.round)),
      };
    });
    assert.equal(found.below, 0, `the draft scrolls by ${found.below}px ${size}`);
    assert.equal(found.slots, slots, size);
    assert.deepEqual(found.cut, [], `text is cut off ${size}`);
    assert.deepEqual(found.overlaps, [false, false, false], `panels cover each other ${size}: ${JSON.stringify(found.boxes)}`);
    // A tablet has room for a large card, and a phone held sideways only for a small one.
    const least = width === 768 ? 420 : height < 500 ? 145 : 190;
    assert.ok(found.cardHeight > least, `the card is only ${found.cardHeight}px tall ${size}`);
  }
  await window.close();
});

// --- Errors and endings from the real server ----------------------------------------------

test('common mistakes get a clear text', limit, async () => {
  const window = await openWindow();
  const page = await window.newPage();
  const alerts = () => page.getByRole('alert').allInnerTexts();
  await page.goto(home);
  await button(page, 'Create room').click();
  assert.deepEqual(await alerts(), ['Your name must have 2 to 16 characters.']);
  await enterName(page, '--');
  await button(page, 'Join room').click();
  assert.deepEqual(await alerts(), [
    'Your name must contain a letter or a number.',
    'A room code has 6 letters and numbers, such as K7MPQ2.',
  ]);
  await enterName(page, 'Rin');
  await page.getByLabel('Have a room code?').fill('zzzzzz');
  await page.keyboard.press('Enter');
  await sees(page, 'There is no room with that code.');

  const [host] = (await openLobby(window, ['Archit'])) as [Page];
  await button(host, 'Start match').click();
  await sees(host, 'You need at least two players to start.');
  await host.getByRole('radio', { name: '2', exact: true }).click();
  await enterName(page, 'ARCHIT');
  await page.getByLabel('Have a room code?').fill(await host.getByLabel('Room code', { exact: true }).inputValue());
  await page.keyboard.press('Enter');
  await sees(page, 'Someone in that room already has that name.');
  await window.close();
});

test('away for too long: that player reads why, and the other one wins', limit, async () => {
  const window = await openWindow();
  const [archit, rin] = (await openMatch(window, ['Archit', 'Rin'])) as [Page, Page];
  const address = rin.url();
  await rin.goto('about:blank'); // the same as closing it, but the tab keeps its session
  await sees(archit, /^Reconnecting, \d+ seconds left$/);
  await heading(archit, 'Results: You win').waitFor();
  await sees(archit, 'Everyone else left, so there are no scores.');
  assert.equal(await archit.getByText(/points|(Best|Weakest) pick/).count(), 0);
  await button(archit, 'Left Rin').click();
  assert.equal(await archit.getByText('Not taken').count(), slots, 'Rin took nothing');

  await rin.goto(address);
  await sees(rin, 'You were away for too long, so you forfeited this match.');
  await button(rin, 'Back to start').click();
  assert.equal(await rin.getByLabel('Have a room code?').inputValue(), '', 'the code of a lost match must not come back');
  await window.close();
});
