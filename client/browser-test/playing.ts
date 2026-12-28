// What the match and timer tests do in the lobby and the draft. Each player is one tab of
// the same window, and guests open the host's invite link.

import type { RoomState } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import type { BrowserContext, Page } from 'playwright-core';
import { luckNames } from '../src/components/luck.ts';
import { button, countPicks, findActive, heading, pickSection, readMessages, sees, setting, until, waitForPicks } from './browser.ts';

export async function enterName(page: Page, name: string): Promise<void> {
  await page.getByLabel('Your name').fill(name);
}

export const freeButtons = (page: Page) => pickSection(page).getByRole('button');

/** The active player clicks their last free attribute. */
export async function pick(pages: Page[]): Promise<Page> {
  const active = await findActive(pages);
  await active.bringToFront(); // as a player would. Chrome draws the other tabs slowly
  const picks = await countPicks(active);
  await freeButtons(active).last().click();
  await waitForPicks(pages, picks + 1);
  return active;
}

export const secondsOn = async (page: Page) => Number.parseInt((await page.getByRole('timer').textContent()) ?? '', 10);

/** Such as "Rin is picking: Tony Tony Chopper 12". */
export async function turnOn(page: Page): Promise<string> {
  const turn = await page.getByRole('region', { name: 'Turn', exact: true }).getByRole('heading').textContent();
  return `${turn}: ${await page.getByRole('article', { name: 'Character' }).getByRole('heading').textContent()}`;
}

/**
 * On the results page, "Luck or skill?" shows what the server sent, and nothing more. A
 * laptop has it beside the scores, and everywhere else a link opens it.
 */
export async function checkLuckOrSkill(page: Page, received: string[]): Promise<void> {
  const findSides = () => {
    const states = readMessages(received).flatMap(({ content }) => content) as (Partial<RoomState> | null)[];
    return states.findLast((state) => state?.results)?.results?.luckOrSkill?.sides;
  };
  await until('the server to explain the result', async () => findSides() !== undefined);
  const isLaptop = await page.evaluate(() => innerWidth >= 1024);
  if (!isLaptop) await button(page, 'Luck or skill?').click();
  const place = page.getByRole(isLaptop ? 'complementary' : 'dialog', { name: 'Luck or skill?' });
  await place.waitFor();
  const shown = await place.locator('[data-explained]').evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent)));
  assert.deepEqual(shown, findSides()?.map(({ luck, placing }) => (luck ? [luckNames[luck], `${placing}%`] : [`${placing}%`])));
  if (isLaptop) return;
  await place.getByRole('button', { name: 'Close' }).click();
  await place.waitFor({ state: 'hidden' });
}

/** Opening a lobby and a match on the page at this address. */
export function playingAt(home: string) {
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
    for (const page of pages.slice(1)) await sees(setting(page, 'Turn time'), new RegExp(`^${seconds} seconds$`));
    await button(pages[0] as Page, 'Start match').click();
    for (const page of pages) await heading(page, 'Draft').waitFor();
    return pages;
  }

  return { openLobby, openMatch };
}
