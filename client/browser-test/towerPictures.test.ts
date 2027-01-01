// The pictures of the Tower's fights load before they are needed, in real Chrome with a stand-in
// for the server and for Cloudinary.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright-core';
import { pictureUrl } from '../src/components/pictureUrl.ts';
import { button, heading, until } from './browser.ts';
import { open } from './layoutPage.ts';
import { towerScreens } from './towerScreens.ts';

const limit = { timeout: 60_000 };
const answer = { contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>' };

/** One of the made-up screens, without the steps that lead on from it. */
function screenOf(name: string) {
  const screen = towerScreens.find((one) => one.name === name)!;
  const { steps, ...accounts } = screen.accounts!;
  const run = accounts.tower!.now!.run!;
  return { screen: { ...screen, accounts }, run, cardsOf: (index: number) => run.opponents[index]!.map(({ imageUrl }) => pictureUrl(imageUrl, 'card')) };
}
const opponents = (page: Page) => page.getByRole('region', { name: 'Choose an opponent' }).getByRole('button');
/** The pictures this page has asked for, also those from before this call. */
const askedFor = (page: Page) => page.evaluate(() => performance.getEntriesByType('resource').map(({ name }) => name));
const hasAskedFor = async (page: Page, urls: string[]) => ((asked) => urls.every((url) => asked.includes(url)))(await askedFor(page));

/** From the start of the fight until the first result shows, which is 50 ms after the round begins. By the page's own clock, so a busy computer matters less. */
async function timeFirstRound(page: Page): Promise<number> {
  await page.locator('[data-region=build]').getByRole('button').nth(1).click();
  await page.evaluate(() => {
    const times = ((window as unknown as { times: Record<string, number> }).times = {});
    new MutationObserver(() => {
      for (const name of ['data-fight-round', 'data-label']) if (!(name in times) && document.querySelector(`[${name}]`)) Object.assign(times, { [name]: performance.now() });
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole('button', { name: /^Fight for/ }).click();
  await page.locator('[data-label]').waitFor();
  const times = await page.evaluate(() => (window as unknown as { times: Record<string, number> }).times);
  return Math.round(times['data-label']! - times['data-fight-round']!);
}

test('the card pictures of the build load when the floor opens, and an opponent’s when the player chooses them', limit, async () => {
  const { screen, run, cardsOf } = screenOf('tower-choose-fusion');
  const page = await open(screen);
  await until('the build', () => hasAskedFor(page, run.build.map(({ character }) => pictureUrl(character.imageUrl, 'card'))));
  for (const index of [0, 1, 2]) for (const url of cardsOf(index)) assert.ok(!(await askedFor(page)).includes(url), 'nobody is chosen yet');
  await opponents(page).nth(1).click();
  await until('the chosen opponent', () => hasAskedFor(page, cardsOf(1)));
  assert.ok(!(await askedFor(page)).some((url) => cardsOf(0).includes(url) || cardsOf(2).includes(url)));

  const boss = screenOf('tower-choose-boss-three');
  const bossPage = await open(boss.screen);
  await until('the boss', () => hasAskedFor(bossPage, boss.cardsOf(0)));
});

test('the first round waits for its pictures, but at most a second, and Skip works meanwhile', limit, async () => {
  const { screen } = screenOf('tower-fight-result');
  /** Each picture of a card takes this long from now on. Null: it never comes. */
  const openWith = async (delayMs: number | null) => {
    const page = await open(screen);
    await page.waitForLoadState('networkidle');
    await page.route('https://res.cloudinary.com/**/c_fill,**', async (route) => {
      if (delayMs === null) return;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      await route.fulfill(answer);
    });
    await opponents(page).first().click();
    return page;
  };
  const ready = await openWith(0);
  await ready.waitForLoadState('networkidle');
  const quick = await timeFirstRound(ready);
  assert.ok(quick < 700, `with the pictures there it starts at once, not after ${quick} ms`);

  const late = await openWith(400);
  const waited = await timeFirstRound(late);
  assert.ok(waited < 1_000, `it goes on as soon as they are there, not after ${waited} ms`);
  const isShown = await late.locator('[data-fight-card] img').evaluateAll((images) => images.every((image) => (image as HTMLImageElement).naturalWidth > 0));
  assert.ok(isShown, 'both pictures are there when the round goes on');

  const never = await timeFirstRound(await openWith(null));
  assert.ok(never >= 990 && never < 2_000, `${never} ms without any picture`);

  const page = await openWith(null);
  await page.locator('[data-region=build]').getByRole('button').nth(1).click();
  await page.getByRole('button', { name: /^Fight for/ }).click();
  await button(page, 'Skip').click();
  await heading(page, 'Floor 5 cleared').waitFor({ timeout: 800 });
});

test('the face beside the prize is the one that the player has now', limit, async () => {
  for (const [name, side] of [['tower-cleared', 'other'], ['tower-cleared-own-better', 'own'], ['tower-cleared-xp', 'own']] as const) {
    const { screen, run } = screenOf(name);
    const page = await open(screen);
    const round = run.lastFight!.rounds.find(({ attributeKey }) => attributeKey === run.lastFight!.prizeKey)!;
    assert.equal(await page.locator('[data-prize-face] img').getAttribute('src'), pictureUrl(round[side].imageUrl, 'face'), name);
  }
});
