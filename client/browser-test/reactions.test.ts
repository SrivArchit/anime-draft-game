// Emoji reactions in real Chrome against the real server. A friend's emoji pops up beside
// their name for about 3 seconds, the tray waits 2 seconds after sending, and Hide hides
// other players' emoji but never your own. No message may hold a rating.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { Locator, Page } from 'playwright-core';
import { attributes } from '../../server/src/config/game.ts';
import { button, checkNoPrivateKeys, heading, readMessages, recordMessages, resize, sees, startChrome, startGameServer, startPage, voteForOwnTeams } from './browser.ts';
import { enterName, pick } from './playing.ts';

const game = await startGameServer();
const gamePort = await game.start();
const pagePort = await startPage(gamePort);
const { openWindow, problems } = await startChrome();
const home = `http://localhost:${pagePort}`;
const limit = { timeout: 240_000 };

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

const received: string[] = [];

async function openLobby(names: string[]): Promise<Page[]> {
  const window = await openWindow();
  const pages: Page[] = [];
  for (const name of names) {
    const page = await window.newPage();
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

/** The button that opens the emoji: its own everywhere but a Mega draft on a phone, where it is the sound button. */
const openers = (page: Page) => page.getByRole('button', { name: /^(Reactions|Sound and reactions)/ });
const opener = (page: Page) => openers(page).filter({ visible: true }).first();
/** The open panel. A closed popover isn't shown, so it is the only one visible. */
const tray = (page: Page) => page.locator('[popover]').filter({ visible: true });

async function send(page: Page, emoji: string): Promise<void> {
  await opener(page).click();
  await tray(page).getByRole('button', { name: `Send ${emoji}` }).click();
  await tray(page).waitFor({ state: 'hidden' }); // sending closes it
}

const bubble = (place: Page | Locator, emoji: string) => place.locator(`[data-reaction="${emoji}"]`);

test('reactions: beside the name for about 3 seconds, a 2-second wait, Hide for others’ only, none in the lobby', limit, async () => {
  received.length = 0;
  const [archit, rin] = (await openLobby(['Archit', 'Rin'])) as [Page, Page];
  assert.equal(await openers(archit).count(), 0, 'no reactions in the lobby');
  await button(archit, 'Start match').click();
  for (const each of [archit, rin]) await heading(each, 'Draft').waitFor();

  // On a phone the draft's button ends the news line. Rin sees the emoji beside Archit's name.
  await archit.locator('[data-region="news"]').getByRole('button', { name: 'Reactions', exact: true }).waitFor();
  await send(archit, '😂');
  const sentAt = Date.now();
  const friendsRow = rin.getByRole('region', { name: 'Archit' });
  await bubble(friendsRow, '😂').waitFor();
  await rin.getByRole('status').filter({ hasText: 'Archit: 😂' }).waitFor({ state: 'attached' });
  // The tray waits 2 seconds, everywhere on the page.
  await opener(archit).click();
  assert.ok(await tray(archit).getByRole('button', { name: 'Send 🔥' }).isDisabled(), 'the tray should wait');
  await tray(archit).getByRole('button', { name: 'Send 🔥' }).waitFor();
  await archit.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[popover]:popover-open button[aria-label="Send 🔥"]')?.disabled, undefined, { timeout: 4_000 });
  assert.ok(Date.now() - sentAt >= 1_800, 'the tray opened again too soon');
  await archit.keyboard.press('Escape');
  await bubble(friendsRow, '😂').waitFor({ state: 'detached', timeout: 5_000 });
  const shownFor = Date.now() - sentAt;
  assert.ok(shownFor > 2_500 && shownFor < 4_500, `the bubble showed for ${shownFor}ms`);

  // On a laptop the button is beside the sound button. Rin hides other players' emoji, and the browser remembers.
  await resize(rin, 1280, 800);
  await opener(rin).click();
  await tray(rin).getByLabel('Hide reactions').check();
  await rin.reload();
  await heading(rin, 'Draft').waitFor();
  await opener(rin).click();
  assert.ok(await tray(rin).getByLabel('Hide reactions').isChecked(), 'Hide is remembered');
  await rin.keyboard.press('Escape');
  await send(archit, '🔥');
  await send(rin, '👏');
  // Rin's own still shows, on her button. Archit sees it beside her name.
  await opener(rin).filter({ hasText: '👏' }).waitFor();
  await bubble(archit.getByRole('region', { name: 'Rin' }), '👏').waitFor();
  assert.equal(await bubble(rin, '🔥').count(), 0, 'Rin hid other players’ emoji');
  assert.equal(await rin.getByRole('status').filter({ hasText: 'Archit: 🔥' }).count(), 0);

  // Every reaction holds who sent which emoji, and nothing more.
  const reactions = readMessages(received).flatMap(({ kind, content }) => (kind === 'event' && content[0] === 'reaction' ? [content[1]] : []));
  assert.ok(reactions.length >= 4);
  for (const reaction of reactions) assert.deepEqual(Object.keys(reaction as object).sort(), ['emoji', 'playerId']);
  checkNoPrivateKeys(received, 20);
});

test('reactions: on the vote and the results, a bubble on the score button', limit, async () => {
  received.length = 0;
  const pages = await openLobby(['Archit', 'Rin']);
  const [archit, rin] = pages as [Page, Page];
  await button(archit, 'Start match').click();
  for (const each of pages) await heading(each, 'Draft').waitFor();
  for (let turn = 0; turn < attributes.length * pages.length; turn += 1) await pick(pages);

  await heading(rin, 'Who do you think won?').waitFor();
  await send(rin, '😱');
  await bubble(archit, '😱').waitFor();
  await voteForOwnTeams(pages);

  await send(archit, '💀');
  await bubble(rin.locator('[data-name="Archit"]').locator('xpath=..'), '💀').waitFor();
  checkNoPrivateKeys(received, 60);
});

