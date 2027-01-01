// Everything about accounts at every size: the start page, the windows, the profile and the daily questions, in
// real Chrome with a stand-in for the server.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountScreens } from './accountScreens.ts';
import { resize, until } from './browser.ts';
import { dailyMustFit, dailyScreens } from './dailyScreens.ts';
import { findProblems, open, sizes } from './layoutPage.ts';

const limit = { timeout: 300_000 };

for (const part of [0, 1, 2]) {
  test(`every account screen fits from the smallest phone to a laptop, part ${part + 1}`, limit, async () => {
    const found: string[] = [];
    for (const screen of [...accountScreens, ...dailyScreens].filter((_, index) => index % 3 === part)) {
      const page = await open(screen);
      for (const [width, height] of sizes) {
        await resize(page, width, height);
        for (const problem of new Set(await findProblems(page))) found.push(`${screen.name} at ${width} x ${height}: ${problem}`);
      }
      await page.context().close();
    }
    assert.deepEqual(found, []);
  });
}

const dailySizes = [[1920, 1080], [1528, 732], [1366, 768], [1280, 720], [820, 1180], [768, 1024], [430, 932], [390, 844], [390, 664], [360, 740], [360, 640]] as [number, number][];
const sidewaysSizes = [[844, 390], [667, 325]] as [number, number][];

test('a daily question and its result need no scrolling, and an answer moves nothing', limit, async () => {
  const found: string[] = [];
  for (const screen of dailyScreens.filter(({ name }) => dailyMustFit(name))) {
    const page = await open(screen);
    // A phone held sideways has room for a question and its result, but not for the rules before the first one.
    const isQuestion = (await page.locator('[data-question]').count()) > 0;
    for (const [width, height] of isQuestion ? [...dailySizes, ...sidewaysSizes] : dailySizes) {
      await resize(page, width, height);
      const tooTall = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
      if (tooTall > 0) found.push(`${screen.name} scrolls by ${tooTall}px at ${width} x ${height}`);
    }
    await page.context().close();
  }
  assert.deepEqual(found, []);

  const page = await open(dailyScreens.find(({ name }) => name === 'daily-last-right')!);
  /** The panel, the question, and both cards with their pictures, at every size. */
  const places = async () => {
    const all: Record<string, object[]> = {};
    for (const [width, height] of [...dailySizes, ...sidewaysSizes]) {
      await resize(page, width, height);
      all[`${width} x ${height}`] = await page
        .locator('[data-daily], [data-question], [data-question] + div > *, [data-question] + div > * > span')
        .evaluateAll((parts) => parts.map((part) => part.getBoundingClientRect().toJSON() as object));
    }
    return all;
  };
  const after = await places();
  assert.ok(Object.values(after).every((parts) => parts.length === 8), 'the panel, the question, two cards and the two parts of each');
  await page.reload(); // back to the question itself
  await page.locator('[data-choice]').first().waitFor();
  assert.deepEqual(await places(), after);
});

test('the profile needs no scrolling on a laptop', limit, async () => {
  for (const name of ['account-profile', 'account-profile-long-name', 'account-profile-google']) {
    const page = await open(accountScreens.find((screen) => screen.name === name)!, false);
    for (const [width, height] of [[1528, 732], [1366, 768], [1280, 800]] as const) {
      await resize(page, width, height);
      assert.equal(await page.evaluate(() => Math.max(0, document.documentElement.scrollHeight - innerHeight)), 0, `${name} at ${width} x ${height}`);
    }
    await page.context().close();
  }
});

test('with accounts on, the start page still needs no scrolling, and signing in moves nothing', limit, async () => {
  const positions: Record<string, unknown[]> = {};
  for (const name of ['account-landing-guest', 'account-landing', 'account-landing-long-name']) {
    const page = await open(accountScreens.find((screen) => screen.name === name)!, false);
    positions[name] = [];
    for (const [width, height] of [[1528, 732], [1280, 800], [768, 1024], [390, 844], [390, 664], [360, 740], [360, 640]] as const) {
      await resize(page, width, height);
      // The horizon moves a moment after the window changed.
      await until(`no scrolling at ${width} x ${height}`, () => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), 5_000);
      const buttons = await page.locator('form button').evaluateAll((all) => all.map((button) => button.getBoundingClientRect().toJSON() as object));
      positions[name].push({ width, height, buttons });
    }
    await page.context().close();
  }
  assert.deepEqual(positions['account-landing'], positions['account-landing-guest']);
  assert.deepEqual(positions['account-landing-long-name'], positions['account-landing-guest']);
});
