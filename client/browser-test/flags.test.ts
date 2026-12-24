// "This feels wrong" in real Chrome, against the real server: a flag on a friend's pick,
// kept after a refresh, taken back, and a reply that says nothing about ratings.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { Page } from 'playwright-core';
import { attributes } from '../../server/src/config/game.ts';
import { readFlags } from '../../server/test/restart/fileDatabase.ts';
import {
  button,
  checkNoPrivateKeys,
  countPicks,
  findActive,
  heading,
  pickSection,
  readMessages,
  recordMessages,
  sees,
  startChrome,
  startGameServer,
  startPage,
  until,
  waitForPicks,
} from './browser.ts';

const game = await startGameServer();
const gamePort = await game.start();
const pagePort = await startPage(gamePort);
const { openWindow, problems } = await startChrome();
const home = `http://localhost:${pagePort}`;
const limit = { timeout: 180_000 };

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

const received: string[] = [];

async function openPlayer(name: string, address = home): Promise<Page> {
  const window = await openWindow();
  const page = await window.newPage();
  recordMessages(page, received);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(address);
  await page.getByLabel('Your name').fill(name);
  await button(page, address === home ? 'Create room' : 'Join room').click();
  await heading(page, 'Lobby').waitFor();
  return page;
}

/** The active player takes their last free attribute, until the results open. */
async function playToEnd(pages: Page[]): Promise<void> {
  for (const page of pages) await heading(page, 'Draft').waitFor();
  for (let picks = 0; picks < pages.length * attributes.length; picks += 1) {
    const active = await findActive(pages);
    const count = await countPicks(active);
    await pickSection(active).getByRole('button').last().click();
    await waitForPicks(pages, count + 1);
  }
  for (const page of pages) await heading(page, /^Results: /).waitFor();
}

const cardOf = (page: Page, attributeName: string) => page.getByRole('button', { name: new RegExp(`^${attributeName}: `) });

test("a flag on a friend's pick: saved without names, kept after a refresh, and taken back", limit, async () => {
  const archit = await openPlayer('Archit');
  const rin = await openPlayer('Rin', archit.url());
  await sees(archit, 'Rin joined.');
  await button(archit, 'Start match').click();
  await playToEnd([archit, rin]);

  // Rin's Speed feels too strong to Archit.
  await archit.locator('button[data-name="Rin"]').click();
  await heading(archit, 'Rin’s cards').waitFor();
  const speed = cardOf(archit, 'Speed');
  const character = ((await speed.getAttribute('aria-label')) ?? '').replace(/^Speed: /, '').replace(/\. Does it feel wrong\?$/, '');
  const repliesBefore = readMessages(received).filter(({ kind }) => kind === 'reply').length;
  await speed.click();
  await heading(archit, 'Does this feel wrong?').waitFor();
  await sees(archit, `Speed: ${character}, on Rin’s team.`);
  await button(archit, 'Should be worse').click();
  await until('the dialog to close', async () => (await heading(archit, 'Does this feel wrong?').isVisible()) === false);
  await until('the mark', async () => ((await speed.getAttribute('aria-label')) ?? '').includes('Your flag: should be worse'));
  assert.equal(await speed.getByText('↓').count(), 1, 'an arrow on the card');

  // The server saved it with the pick and the seat, and no name. The reply said only "saved".
  const [saved, ...others] = readFlags(game.folder);
  assert.deepEqual(others, []);
  assert.deepEqual([saved?.attributeKey, saved?.direction, saved?.seat], ['speed', 'worse', 0]);
  assert.ok(!JSON.stringify(saved).includes('Archit') && !JSON.stringify(saved).includes('Rin'), 'no names');
  const replies = readMessages(received).filter(({ kind }) => kind === 'reply').slice(repliesBefore);
  assert.deepEqual(replies.at(-1)?.content, [{ ok: true, data: {} }]);

  // A refresh keeps it. Then Archit takes it back.
  await archit.reload();
  await heading(archit, /^Results: /).waitFor();
  await archit.locator('button[data-name="Rin"]').click();
  await until('the mark after a refresh', async () => ((await cardOf(archit, 'Speed').getAttribute('aria-label')) ?? '').includes('Your flag'));
  await cardOf(archit, 'Speed').click();
  assert.equal(await button(archit, 'Should be worse').getAttribute('aria-pressed'), 'true');
  await button(archit, 'Take my flag back').click();
  await until('no mark', async () => !((await cardOf(archit, 'Speed').getAttribute('aria-label')) ?? '').includes('Your flag'));
  assert.deepEqual(readFlags(game.folder), []);

  // Rin's page heard nothing about it.
  assert.equal(await rin.getByText('Your flag').count(), 0);
  checkNoPrivateKeys(received, 50);
  await archit.context().close();
  await rin.context().close();
});
