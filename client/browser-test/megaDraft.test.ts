// Mega draft in real Chrome, against the real server. 1 against 1 between a laptop and a
// phone: the lobby, the 15-second look at the 30 open cards, taking a card into a slot on
// the laptop and through the card's panel on the phone, the results with no vote, and a
// rematch with fresh cards. 2 against 2 on laptops: who starts, a suggested card, a
// forfeit, who placed each card, and a 1 against 1 rematch once only two are left. The
// taken card flying from the grid to its slot. No message may hold a rating, or any
// character that isn't one of the open cards.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { Page } from 'playwright-core';
import { attributes } from '../../server/src/config/game.ts';
import {
  button,
  checkNoPrivateKeys,
  countPicks,
  heading,
  noSidewaysScroll,
  pickSection,
  readFlights,
  readMessages,
  recordMessages,
  resize,
  sees,
  setting,
  startChrome,
  startGameServer,
  startPage,
  until,
  waitForPicks,
  watchFlights,
} from './browser.ts';
import { checkLuckOrSkill, enterName } from './playing.ts';

const game = await startGameServer();
const gamePort = await game.start();
const pagePort = await startPage(gamePort);
const { openWindow, problems } = await startChrome();
const home = `http://localhost:${pagePort}`;
const limit = { timeout: 300_000 };
const picksInAMatch = 2 * attributes.length;

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

/** Every message the pages get from the server. */
const received: string[] = [];

/**
 * One tab per player in one window. The first creates the room, and the others open its
 * invite link. Flights can be watched, and some players can ask for reduced motion.
 */
async function openLobby(names: string[], { isWatched = false, still = [] as string[] } = {}): Promise<Page[]> {
  const window = await openWindow();
  if (isWatched) await window.addInitScript(watchFlights);
  const pages: Page[] = [];
  for (const name of names) {
    const page = await window.newPage();
    if (still.includes(name)) await page.emulateMedia({ reducedMotion: 'reduce' });
    recordMessages(page, received);
    const [host] = pages;
    await page.goto(host ? host.url() : home);
    await enterName(page, name);
    await button(page, host ? 'Join room' : 'Create room').click();
    await heading(page, 'Lobby').waitFor();
    if (host) await sees(host, `${name} joined.`);
    pages.push(page);
  }
  return pages;
}

const openCardsOf = (page: Page) => page.getByRole('region', { name: 'The open cards' });
/** The cards nobody has taken yet. */
const freeCards = (page: Page) => openCardsOf(page).locator('button:not([aria-label*="taken by"])');
const cardNames = (page: Page) => openCardsOf(page).getByRole('button').evaluateAll((cards) => cards.map((card) => card.getAttribute('aria-label') ?? ''));
const statusOf = (page: Page) => page.getByRole('region', { name: /^(Turn|Before the first turn)$/ }).getByRole('status');
const isLaptop = (page: Page) => page.evaluate(() => innerWidth >= 1024);

/** The page whose player has the turn. */
const findPicker = (pages: Page[]) => Promise.any(pages.map((page) => heading(page, 'Your turn').waitFor({ timeout: 30_000 }).then(() => page)));

/**
 * The player whose turn it is takes a card into their last free attribute: the first free
 * card, or the one that matches. On a laptop they click the card and then the slot. In a
 * smaller window the card opens in a panel with the free attributes.
 */
async function takeCard(pages: Page[], which: (page: Page) => ReturnType<typeof freeCards> = (page) => freeCards(page).first()): Promise<Page> {
  const picker = await findPicker(pages);
  await picker.bringToFront(); // as a player would. Chrome draws the other tabs slowly
  const picks = await countPicks(picker);
  await which(picker).click();
  if (await isLaptop(picker)) await pickSection(picker).getByRole('button').last().click();
  else await picker.getByRole('dialog').getByRole('list', { name: 'Your free attributes' }).getByRole('button').last().click();
  await waitForPicks(pages, picks + 1);
  return picker;
}

/** Every character in a room_state is one of that state's open cards. The rest of the anime never reaches the browser. */
function checkOnlyOpenCards(messages: string[]): void {
  let checked = 0;
  for (const { content } of readMessages(messages)) {
    for (const item of content) {
      const state = item as { openCards?: { characterId: string }[] | null };
      if (!state?.openCards) continue;
      const open = new Set(state.openCards.map(({ characterId }) => characterId));
      assert.equal(open.size, 30, 'a Mega draft lays out 30 cards');
      const found = JSON.stringify(state).match(/"characterId":"[^"]+"/g) ?? [];
      for (const text of found) assert.ok(open.has(text.slice(15, -1)), `LEAK CHECK: ${text} is not one of the open cards`);
      checked += 1;
    }
  }
  assert.ok(checked > 20, `only ${checked} states with open cards`);
}

test('1 against 1: the lobby, the look at the cards, 20 turns on a laptop and a phone, the results with no vote, and fresh cards in a rematch', limit, async () => {
  received.length = 0;
  const [archit, kabir] = (await openLobby(['Archit', 'Kabir'])) as [Page, Page];
  const pages = [archit, kabir];

  // The host chooses Mega draft, with 20-second turns. It keeps the lobby's 4 seats, so it is
  // 2 against 2 until the host makes it 1 against 1.
  await archit.getByRole('radio', { name: 'Mega draft' }).click();
  for (const page of pages) await sees(page, '30 cards lie open. 1 against 1 or 2 against 2.');
  await sees(setting(kabir, 'Players'), /^2 against 2$/);
  await sees(setting(kabir, 'Turn time'), /^20 seconds$/);
  assert.equal(await archit.getByRole('radio', { name: '20 seconds' }).isChecked(), true);
  await archit.getByRole('radio', { name: '1 against 1' }).click();
  await sees(setting(kabir, 'Players'), /^1 against 1$/);
  assert.equal(await archit.getByRole('radio', { name: '3' }).count(), 0, 'a Mega draft never has 3 seats');
  assert.equal(await kabir.getByRole('button', { name: /^Switch/ }).count(), 0, '1 against 1 has no teams to switch');

  // 20 characters are too few. The lobby says so, and the server won't start.
  await archit.getByLabel('All anime').click();
  await archit.getByLabel('Bleach (10)').click();
  await archit.getByLabel('Naruto (10)').click();
  await sees(archit, 'Mega draft needs at least 30 characters. Tick more anime.');
  await sees(setting(kabir, 'Anime'), /^Bleach, Naruto$/);
  await button(archit, 'Start match').click();
  await sees(archit, 'The chosen anime do not have enough characters.');
  await archit.getByLabel('All anime').click();
  await sees(setting(kabir, 'Anime'), /Vagabond/);

  // Everyone looks at the same 30 cards for 15 seconds, and knows who starts. Nobody can take one yet.
  await resize(archit, 1280, 800);
  await resize(kabir, 390, 664);
  await button(archit, 'Start match').click();
  for (const page of pages) await heading(page, 'Look at the cards').waitFor();
  const starts = await Promise.all(pages.map(async (page) => (await statusOf(page).innerText()).split('\n').at(-1)));
  assert.ok(
    (starts[0] === 'You start.' && starts[1] === 'Archit starts.') || (starts[0] === 'Kabir starts.' && starts[1] === 'You start.'),
    starts.join(' / '),
  );
  const firstCards = await cardNames(archit);
  assert.equal(firstCards.length, 30);
  assert.deepEqual(await cardNames(kabir), firstCards);
  await freeCards(archit).nth(3).click();
  await archit.getByRole('article', { name: 'Character' }).waitFor();
  assert.equal(await pickSection(archit).count(), 0, 'no slot takes a card yet');
  await freeCards(kabir).nth(3).click();
  await sees(kabir.getByRole('dialog'), 'Nobody can take a card yet.');
  assert.equal(await kabir.getByRole('list', { name: 'Your free attributes' }).count(), 0);
  await button(kabir, 'Close').click();

  // The sides take turns. A taken card stays in its place, marked with who took it.
  const pickers: Page[] = [];
  for (let turn = 0; turn < picksInAMatch; turn += 1) {
    const picker = await takeCard(pages);
    pickers.push(picker);
    if (turn === 0) {
      const name = picker === archit ? 'Archit' : 'Kabir';
      const other = picker === archit ? kabir : archit;
      assert.equal(await openCardsOf(other).locator(`button[aria-label*="taken by ${name} for"]`).count(), 1);
      assert.equal(await openCardsOf(picker).locator('button[aria-label*="taken by you for"]').count(), 1);
    }
    if (turn === 3) {
      // The phone shows everything at once: no scrolling either way.
      await noSidewaysScroll(kabir);
      const [height, room] = await kabir.evaluate(() => [document.documentElement.scrollHeight, innerHeight]);
      assert.ok((height ?? 0) <= (room ?? 0), `the Mega draft scrolls by ${(height ?? 0) - (room ?? 0)}px on a phone`);
    }
  }
  assert.ok(pickers.every((picker, turn) => turn === 0 || picker !== pickers[turn - 1]), 'the two sides take turns');

  // No vote: the results come straight after the last card.
  for (const page of pages) await heading(page, /win|draw/).waitFor();
  const states = readMessages(received).flatMap(({ content }) => content) as { status?: string }[];
  assert.ok(!states.some((state) => state?.status === 'voting'), 'a Mega draft has no vote');
  for (const page of pages) await checkLuckOrSkill(page, received);
  await sees(archit.getByRole('region', { name: 'Rematch' }), /Next match: 1 against 1, 20-second turns, all anime/);

  // A rematch deals 30 new cards from all 100.
  for (const page of pages) await button(page, 'Play again').click();
  await button(archit, 'Start rematch').click();
  for (const page of pages) await heading(page, 'Look at the cards').waitFor();
  assert.notDeepEqual(await cardNames(archit), firstCards);

  checkNoPrivateKeys(received);
  checkOnlyOpenCards(received);
  await archit.context().close();
});

test('2 against 2: teams, who starts, a suggested card, a forfeit, who placed each card, and a 1 against 1 rematch with the two left', limit, async () => {
  received.length = 0;
  const names = ['Archit', 'Rin', 'Kabir', 'Mei'];
  const pages = await openLobby(names);
  const [archit, rin, kabir, mei] = pages as [Page, Page, Page, Page];
  for (const page of pages) await resize(page, 1280, 800);

  // With four players, Mega draft is 2 against 2 in two teams.
  await archit.getByRole('radio', { name: 'Mega draft' }).click();
  await sees(setting(rin, 'Players'), /^2 against 2$/);
  assert.equal(await archit.getByRole('radio', { name: '1 against 1' }).isDisabled(), true, 'four players don’t fit 1 against 1');
  await archit.getByRole('region', { name: /^Team 2/ }).waitFor();
  await button(archit, 'Start match').click();
  for (const page of pages) await heading(page, 'Look at the cards').waitFor();

  // Everyone hears who starts, from their own side of the table, and then that player has the first turn.
  const teamOf = (page: Page) => (page === archit || page === rin ? 1 : 2);
  const said = await Promise.all(pages.map(async (page) => (await statusOf(page).innerText()).split('\n').at(-1) ?? ''));
  const starter = pages[said.indexOf('You start.')];
  assert.ok(starter, said.join(' / '));
  const pickerName = names[pages.indexOf(starter)] ?? '';
  pages.forEach((page, index) => {
    if (page === starter) return;
    const team = teamOf(starter);
    assert.equal(said[index], teamOf(page) === team ? `Your team starts: ${pickerName} goes first.` : `Team ${team} starts: ${pickerName} goes first.`);
  });
  const picker = await findPicker(pages);
  assert.equal(picker, starter);

  // The picker's teammate suggests a card. Everyone sees it, and the picker takes that one.
  const teammate = pages.find((page) => page !== picker && teamOf(page) === teamOf(picker)) as Page;
  const teammateName = names[pages.indexOf(teammate)] ?? '';
  const rival = pages.find((page) => teamOf(page) !== teamOf(picker)) as Page;
  await freeCards(teammate).nth(7).click();
  const suggested = (await teammate.getByRole('article', { name: 'Character' }).getByRole('heading').textContent()) ?? '';
  assert.equal(await button(rival, 'Suggest this card').count(), 0, 'only a teammate can suggest');
  await button(teammate, 'Suggest this card').click();
  for (const page of pages) await sees(statusOf(page), `${page === teammate ? 'You suggest' : `${teammateName} suggests`} ${suggested}.`);
  await takeCard(pages, (page) => openCardsOf(page).locator(`button[aria-label*="suggested by ${page === teammate ? 'you' : teammateName}"]`));
  await rival.getByRole('region', { name: 'The other team' }).getByRole('listitem').filter({ hasText: `${suggested}, placed by ${pickerName}` }).waitFor();

  // Mei leaves after a few turns. Her picks still count, and Kabir takes all of Team 2's turns.
  const order: Page[] = [picker];
  for (let turn = 1; turn < 4; turn += 1) order.push(await takeCard(pages));
  await button(mei, 'Leave match').click();
  await button(mei, 'Leave').click();
  await heading(mei, 'Anime Attribute Draft').waitFor();
  const three = [archit, rin, kabir];
  for (let turn = 4; turn < picksInAMatch; turn += 1) order.push(await takeCard(three));
  assert.ok(order.every((page, turn) => turn === 0 || teamOf(page) !== teamOf(order[turn - 1] as Page)), 'the teams take turns');
  assert.ok(order.slice(4).every((page) => page !== mei && (teamOf(page) === 1 || page === kabir)));

  // The results show both teams, and who placed each card: Archit and Rin five each.
  for (const page of three) await heading(page, /win|draw/).waitFor();
  await archit.locator('button[data-name="Your team"]').click();
  const placedBy = (name: string) => archit.locator(`button[aria-label*=", placed by ${name}."]`);
  await until('who placed each of Team 1’s cards', async () => (await placedBy('you').count()) === 5 && (await placedBy('Rin').count()) === 5);

  // Kabir leaves too. Two are left, so the host makes the next Mega draft 1 against 1.
  await button(kabir, 'Leave room').click();
  await heading(kabir, 'Anime Attribute Draft').waitFor();
  const rematchOf = (page: Page) => page.getByRole('region', { name: 'Rematch' });
  await sees(rematchOf(archit), 'A Mega draft rematch needs all 4 players. You can make it 1 against 1.');
  await button(archit, 'Change').click();
  await archit.getByRole('dialog').getByRole('radio', { name: '1 against 1' }).click();
  await sees(rematchOf(rin), /Next match: 1 against 1, 20-second turns, all anime/);
  await button(archit, 'Done').click();
  for (const page of [archit, rin]) await button(page, 'Play again').click();
  await button(archit, 'Start rematch').click();
  for (const page of [archit, rin]) await heading(page, 'Look at the cards').waitFor();
  await until('no teams in a 1 against 1', async () => (await archit.getByText(/Your team ·/).count()) === 0);

  checkNoPrivateKeys(received);
  checkOnlyOpenCards(received);
  await archit.context().close();
});

test('a taken card flies from the grid to its slot or cell, never holds up the next turn, and nothing flies after a reload or with reduced motion', limit, async () => {
  // 2 against 2, so that the four tabs see one match on a laptop, a phone and a tablet, and with reduced motion.
  const pages = await openLobby(['Archit', 'Kabir', 'Rin', 'Mei'], { isWatched: true, still: ['Mei'] });
  const [archit, kabir, rin, mei] = pages as [Page, Page, Page, Page];
  await archit.getByRole('radio', { name: 'Mega draft' }).click();
  await sees(setting(kabir, 'Players'), /^2 against 2$/);
  for (const [page, width, height] of [[archit, 1280, 800], [kabir, 390, 664], [rin, 768, 1024], [mei, 1280, 800]] as const) await resize(page, width, height);
  await button(archit, 'Start match').click();
  for (const page of pages) await heading(page, 'Look at the cards').waitFor();

  const moving = [archit, kabir, rin];
  for (let turn = 0; turn < 4; turn += 1) {
    await takeCard(pages);
    for (const page of moving) {
      await page.bringToFront(); // Chrome stops the animations of other tabs
      await until('the flight', async () => (await readFlights(page)).landings.length === turn + 1);
      const { name, target, missBy, fits, news } = (await readFlights(page)).landings[turn]!;
      const where = `on ${page === archit ? 'the laptop' : page === kabir ? 'the phone' : 'the tablet'}, turn ${turn + 1}`;
      // It lands where the card now shows, so the build already had it when the card set off.
      assert.ok(target.includes(name), `${name} landed on "${target}" ${where}`);
      assert.ok(missBy < 2, `it missed by ${missBy}px ${where}`);
      assert.ok(fits, `it doesn't fit inside its slot ${where}`);
      assert.ok(news.includes(`from ${name}.`), `the next turn must already show ${where}: ${news}`);
      await until('the end of the flight', async () => (await page.locator('[data-flight]').count()) === 0, 2_000);
    }
  }
  assert.equal((await readFlights(mei)).flights, 0, 'with reduced motion, cards change in place');

  // Someone who comes back never saw the last card leave the grid, so nothing flies.
  await kabir.reload();
  await heading(kabir, 'Mega draft').waitFor();
  await kabir.waitForTimeout(300);
  assert.equal((await readFlights(kabir)).flights, 0);
  await archit.context().close();
});
