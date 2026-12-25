// The turn timer in real Chrome, against the real server with real turn lengths: the
// countdown, a click at 0 seconds, the server's pick when time runs out, and the moon.
// Every other browser test has long turns, so that a slow computer never makes the server pick.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { Page } from 'playwright-core';
import { attributes } from '../../server/src/config/game.ts';
import {
  button,
  countPicks,
  findActive,
  heading,
  noSidewaysScroll,
  pickSection,
  resize,
  sees,
  startChrome,
  startGameServer,
  startPage,
  turnOffWebgl,
  until,
  voteForOwnTeams,
  waitForPicks,
} from './browser.ts';
import { freeButtons, pick, playingAt, secondsOn, turnOn } from './playing.ts';

const game = await startGameServer({ hasRealTurns: true });
const home = `http://localhost:${await startPage(await game.start())}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 120_000 };
const slots = attributes.length; // each player fills this many
const { openMatch } = playingAt(home);

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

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
