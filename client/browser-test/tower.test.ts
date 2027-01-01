// The Tower in real Chrome, with the real server: a whole climb, a reload in every phase, a second
// tab, a server that sleeps, and what no answer may say.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { BrowserContext, Page } from 'playwright-core';
import { attributes, towerSettings } from '../../server/src/config/game.ts';
import { changeRuns, readAccounts } from '../../server/test/restart/fileAccounts.ts';
import { rate } from '../../server/test/tower/towerTest.ts';
import { button, heading, phoneHost, readFlights, sees, startChrome, startGameServer, startPage, until, watchFlights } from './browser.ts';
import { openProfile, playsAs, signUp } from './signingIn.ts';

const game = await startGameServer({ hasAccounts: true });
const gamePort = await game.start();
const port = await startPage(gamePort);
const home = `http://localhost:${port}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 120_000 };
const count = attributes.length;
const top = towerSettings.floors.length;
const [firstPrize, otherPrize] = [attributes[0]!, attributes[1]!];

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

async function openTab(window: BrowserContext, address = `${home}/tower`): Promise<Page> {
  const page = await window.newPage();
  await page.addInitScript(watchFlights);
  await page.goto(address);
  await page.getByRole('heading', { level: 1 }).waitFor();
  return page;
}
/** Everything that /api/tower is asked and answers on this page. */
function recordTower(page: Page) {
  const received: string[] = [];
  const addresses: string[] = [];
  page.on('request', (request) => void addresses.push(request.url()));
  page.on('response', (response) => {
    if (response.url().includes('/api/tower')) void response.text().then((text) => received.push(text), () => {});
  });
  return { received, addresses };
}
/** Every climb that the server saved. The newest is the last. */
const savedRuns = () => readAccounts(game.folder).towerRuns;

/** The fights are then certain: the player's cards are better, except that this prize is worth taking. */
const letThemWin = (runId: string) =>
  changeRuns(game.folder, (run) => {
    if (run.runId !== runId) return run;
    const drawn = rate(run.drawn, 90, 50);
    const better = (character: (typeof drawn.cards)[number]) => ({ ...character, ratings: { ...character.ratings, [firstPrize.key]: 95 } });
    return { ...run, drawn: { ...drawn, floors: drawn.floors.map((opponents) => opponents.map((fighters) => fighters.map(better))) } };
  });

const build = (page: Page) => page.locator('[data-region=build]');
const freeSlots = (page: Page) => build(page).getByRole('button');
const cardName = (page: Page) => page.locator('[data-region=main] article').first().getAttribute('aria-label');
const isAtCard = (page: Page, number: number) => heading(page, `Card ${number} of ${count}`).waitFor();
const isOnFloor = (page: Page, floor: number) => heading(page, `Floor ${floor} of ${top}`).waitFor();

/** Starts a climb and places every card, and returns the climb's ID. */
async function draft(page: Page): Promise<string> {
  await button(page, 'Start').click();
  for (let number = 1; number <= count; number += 1) {
    await isAtCard(page, number);
    await freeSlots(page).first().click();
  }
  await isOnFloor(page, 1);
  return savedRuns().at(-1)!.runId;
}
/** Chooses an opponent, if there are several, and a prize, if there is one. */
async function startFight(page: Page, prize: string | null = firstPrize.name): Promise<void> {
  const opponents = page.getByRole('region', { name: 'Choose an opponent' }).getByRole('button');
  if ((await opponents.count()) > 0) await opponents.nth(1).click();
  if (prize) await freeSlots(page).filter({ hasText: prize }).click();
  await button(page, prize ? `Fight for ${prize}` : 'Fight').click();
  await button(page, 'Skip').waitFor();
}
async function skip(page: Page, title: string): Promise<void> {
  await button(page, 'Skip').click();
  await heading(page, title).waitFor();
}

test('a guest on the same Wi-Fi climbs the whole Tower, and a reload never changes anything', limit, async () => {
  const window = await openWindow({ isTouch: true });
  const page = await openTab(window, `http://${phoneHost}:${port}`);
  const { received, addresses } = recordTower(page);
  await button(page, 'Climb the Tower').click();
  await heading(page, 'The Tower').waitFor();
  assert.equal(new URL(page.url()).pathname, '/tower');
  assert.equal(savedRuns().length, 0, 'opening the page starts nothing');

  await button(page, 'Start').click();
  await isAtCard(page, 1);
  const boss = await page.locator('[data-next-boss]').innerText();
  for (let number = 1; number <= count; number += 1) {
    await isAtCard(page, number);
    if (number === 4) {
      const card = await cardName(page);
      await page.reload();
      await isAtCard(page, 4);
      assert.equal(await cardName(page), card);
      assert.equal((await readFlights(page)).flights, 0, 'nothing flies after a reload');
    }
    await freeSlots(page).first().click();
  }
  await isOnFloor(page, 1);
  assert.equal(await page.locator('[data-next-boss]').innerText(), boss);
  const { landings } = await readFlights(page);
  assert.equal(landings.length, count - 3, 'every card after the reload flew into its slot');
  for (const { name, missBy, widthOff } of landings) assert.ok(missBy < 2 && widthOff < 3, `${name} misses its slot by ${missBy}px, and is ${widthOff}px off`);

  // Until now, no answer said who is strong, who comes later, or what the run looks like in the database.
  const everything = received.join();
  const { runId, drawn } = savedRuns().at(-1)!;
  for (const word of ['rating', 'ratings', 'weight', 'total', 'score', 'drawn', 'cards', 'state', 'day', '_id', 'expiresAt']) assert.ok(!everything.includes(`"${word}"`), word);
  const later = drawn.floors.flatMap((opponents, index) => (index === 0 || index === 3 ? [] : opponents.flat()));
  for (const { characterId } of later) assert.ok(!everything.includes(`"${characterId}"`), 'an opponent of a later floor');
  const opponents = () => page.locator('[data-opponent]').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')));
  const before = await opponents();
  assert.equal(before.length, 3);
  await page.reload();
  await isOnFloor(page, 1);
  assert.deepEqual(await opponents(), before);

  letThemWin(runId);
  await startFight(page);
  await page.reload(); // in the middle of the fight, which the server has decided long ago
  await heading(page, 'Floor 1 cleared').waitFor();
  await sees(page.locator('[data-prize]'), /replaces/);
  await button(page, 'To floor 2').click();
  for (let floor = 2; floor <= top; floor += 1) {
    await isOnFloor(page, floor);
    const isBoss = towerSettings.floors[floor - 1]!.isBoss;
    assert.equal(await page.locator('[data-opponent]').count(), isBoss ? 1 : 3);
    await startFight(page, floor === top ? null : floor % 2 === 0 ? firstPrize.name : otherPrize.name);
    if (floor === top) break;
    await skip(page, `Floor ${floor} cleared`);
    await button(page, `To floor ${floor + 1}`).click();
  }
  await skip(page, 'You beat the Tower');
  await sees(page.locator('[data-region=head]'), `${top} floors cleared. Your best: ${top}.`);
  assert.equal(await page.locator('[data-round]').count(), count, 'the last fight, round by round');
  await sees(page.locator('[data-region=head]'), 'Signed in, you’d get XP for every cleared floor.');

  // The key that opens this climb is in no address, and the server has only its hash.
  const token = await page.evaluate(() => (JSON.parse(localStorage.getItem('anime-draft-tower')!) as { token: string }).token);
  assert.ok(!addresses.some((address) => address.includes(token)));
  assert.ok(!JSON.stringify(savedRuns()).includes(token));
  await button(page, 'Climb again').click();
  await isAtCard(page, 1);
  assert.equal(savedRuns().filter(({ _id }) => _id === savedRuns().at(-1)!._id).length, 1, 'one climb for each guest');
  assert.notEqual(savedRuns().at(-1)!.runId, runId);
});

test('a fight plays by itself, round by round, and the prize flies into the build', limit, async () => {
  const page = await openTab(await openWindow());
  letThemWin(await draft(page));
  const flown = (await readFlights(page)).flights;
  const began = Date.now();
  await startFight(page);
  const seen = new Set<string>();
  let hasMarkedPrize = false;
  while ((await page.locator('[data-fight-round]').count()) > 0) {
    const [round, text] = await page.evaluate(() => [document.querySelector('[data-fight-round]')?.getAttribute('data-fight-round') ?? '', document.body.innerText]);
    if (round) seen.add(round);
    hasMarkedPrize ||= text!.includes('★ Your prize');
    await page.waitForTimeout(100);
  }
  assert.equal(seen.size, count);
  assert.ok(hasMarkedPrize);
  const took = Date.now() - began;
  const planned = count * (towerSettings.lookMs + towerSettings.resultMs);
  assert.ok(took > planned - 500 && took < planned + 6_000, `${took} ms`);
  await heading(page, 'Floor 1 cleared').waitFor();
  await until('the prize to fly', async () => (await readFlights(page)).flights === flown + 1);
  const landing = (await readFlights(page)).landings.at(-1)!;
  assert.ok(landing.missBy < 3 && landing.fits && landing.target.includes(firstPrize.name), JSON.stringify(landing));
});

test('two tabs of one account share the climb, and a move from the older one changes nothing', limit, async () => {
  const window = await openWindow();
  const first = await openTab(window, home);
  await signUp(first, 'Archit');
  await first.goto(`${home}/tower`);
  letThemWin(await draft(first));
  const second = await openTab(window);
  await isOnFloor(second, 1);

  await startFight(first);
  await skip(first, 'Floor 1 cleared');
  await sees(first.locator('[data-xp]'), `+${towerSettings.xpPerFloor} XP`);
  const before = savedRuns().at(-1)!;
  // The second tab still shows floor 1, and fights again for another prize.
  await second.getByRole('region', { name: 'Choose an opponent' }).getByRole('button').first().click();
  await freeSlots(second).filter({ hasText: otherPrize.name }).click();
  await button(second, `Fight for ${otherPrize.name}`).click();
  await skip(second, 'Floor 1 cleared'); // it shows the fight that really happened
  await sees(second.locator('[data-prize]'), new RegExp(`^${firstPrize.name}: `));
  assert.deepEqual(savedRuns().at(-1), before);
  const { xp, tower } = readAccounts(game.folder).accounts.find(({ username }) => username === 'Archit')!;
  assert.deepEqual([xp, tower?.bestFloor, tower?.runs], [towerSettings.xpPerFloor, 1, 1]);

  // Giving up asks first, and the climb ends in both.
  await button(second, 'To floor 2').click();
  await button(second, 'Give up').click();
  await button(second, 'Keep climbing').click();
  await isOnFloor(second, 2);
  await button(second, 'Give up').click();
  await second.getByRole('dialog').getByRole('button', { name: 'Give up', exact: true }).click();
  await heading(second, 'You reached floor 2').waitFor();
  await sees(second.locator('[data-region=head]'), 'You gave up this climb.');
  await first.reload();
  await heading(first, 'You reached floor 2').waitFor();

  await button(first, 'To start').click();
  await playsAs(first, 'Archit');
  await openProfile(first, 'Archit');
  await sees(first.locator('[data-record=tower]'), 'Floor 1 in 1 climb');
});

test('while the server wakes up, the page says so, and the move goes through by itself', limit, async () => {
  const window = await openWindow();
  const page = await openTab(window);
  await button(page, 'Start').click();
  await isAtCard(page, 1);
  await game.kill();
  await freeSlots(page).first().click();
  await sees(page, 'The server is waking up. This can take a minute, and nothing is lost.');
  const late = await openTab(window);
  await sees(late, 'The server was asleep and is waking up. This takes about a minute.');
  await game.start(gamePort);
  await isAtCard(page, 2);
  await isAtCard(late, 2);
  assert.equal(savedRuns().at(-1)!.step, 1);
  problems.splice(0, problems.length, ...problems.filter((problem) => !/50[0234]|Failed to load resource/.test(problem)));
});

test('with reduced motion nothing flies, and everything still works', limit, async () => {
  const window = await openWindow();
  const page = await window.newPage();
  await page.addInitScript(watchFlights);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${home}/tower`);
  letThemWin(await draft(page));
  await startFight(page);
  await skip(page, 'Floor 1 cleared');
  const { flights, arrivals } = await readFlights(page);
  assert.deepEqual([flights, arrivals], [0, 0]);
});
