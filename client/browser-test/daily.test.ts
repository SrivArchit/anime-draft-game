// The daily questions in real Chrome, with the real server: a whole day, a reload and a second
// tab in the middle of a question, "This feels wrong", and what no message may say.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { BrowserContext, Page } from 'playwright-core';
import { changeDailies, readAccounts } from '../../server/test/restart/fileAccounts.ts';
import { button, heading, sees, startChrome, startGameServer, startPage, until } from './browser.ts';
import { isGuest, openProfile, playsAs, press, inWindow, signUp } from './signingIn.ts';

const game = await startGameServer({ hasAccounts: true });
const home = `http://localhost:${await startPage(await game.start())}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 120_000 };

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

async function openTab(window: BrowserContext, address = home): Promise<Page> {
  const page = await window.newPage();
  await page.goto(address);
  await page.getByRole('heading', { level: 1 }).waitFor();
  return page;
}
/** Everything that /api/daily tells this page, as text. */
function recordDaily(page: Page): string[] {
  const received: string[] = [];
  page.on('response', (response) => {
    if (response.url().includes('/api/daily')) void response.text().then((text) => received.push(text), () => {});
  });
  return received;
}
/** What the server saved for this player. The only place that has the right answers. */
function savedFor(username: string) {
  const { accounts, dailies } = readAccounts(game.folder);
  const account = accounts.find((one) => one.username === username)!;
  return { account, daily: dailies.find(({ accountId }) => accountId === account._id)! };
}
const choices = (page: Page) => page.locator('[data-choice]');
const isAt = (page: Page, number: number) => until(`question ${number}`, async () => (await choices(page).count()) === 2 && (await page.locator('[data-progress]').innerText()) === `${number} of 5`);
/** Answers the open question, right or wrong, by what the server saved. */
async function answer(page: Page, username: string, number: number, isRight = true): Promise<void> {
  const { characters, answerId } = savedFor(username).daily.questions[number - 1]!;
  await choices(page).nth(characters.findIndex(({ characterId }) => (characterId === answerId) === isRight)).click();
  await sees(page.locator('[data-chosen]'), isRight ? 'Right' : 'Wrong');
}
const secondsLeft = async (page: Page) => Number.parseInt(await page.getByRole('timer').innerText(), 10);

test('a whole day: five questions, the XP, the profile, and a day that is over stays over', limit, async () => {
  const page = await openTab(await openWindow());
  const received = recordDaily(page);
  await signUp(page, 'Archit');
  await button(page, 'Daily questions').click();
  await heading(page, 'Daily questions').waitFor();
  assert.equal(new URL(page.url()).pathname, '/daily');
  await button(page, 'Start').click();
  for (let number = 1; number <= 5; number += 1) {
    await isAt(page, number);
    if (number === 3) {
      // Until now nothing told the page who is right, or who comes later.
      const { questions } = savedFor('Archit').daily;
      const everything = received.join();
      for (const word of ['answerId', 'kind', 'easy', 'medium', 'hard', 'rating', 'accountId', '_id']) assert.ok(!everything.includes(`"${word}"`), word);
      for (const { characters } of questions.slice(3)) for (const { characterId } of characters) assert.ok(!everything.includes(`"${characterId}"`), 'a later question');
    }
    await answer(page, 'Archit', number);
    await sees(page.locator('[data-daily]'), number === 5 ? 'Right. +30 XP' : 'Right. +10 XP');
    await button(page, number === 5 ? 'See the result' : 'Next question').click();
  }
  await heading(page, '5 of 5 right').waitFor();
  await sees(page.locator('[data-daily]'), '+70 XP');
  assert.equal(savedFor('Archit').account.xp, 70);

  // Nothing starts again: not after a reload, and not in another tab.
  await page.reload();
  await heading(page, '5 of 5 right').waitFor();
  assert.equal(await button(page, 'Start').count(), 0);
  await button(page, 'Back to start').click();
  await playsAs(page, 'Archit');
  await openProfile(page, 'Archit');
  await sees(page, '70 XP');
  await sees(page, 'Level 2');
});

test('a reload and a second tab show the same question with the time that is left, and only the first answer counts', limit, async () => {
  const window = await openWindow();
  const first = await openTab(window);
  await signUp(first, 'Vivi');
  await first.goto(`${home}/daily`);
  await button(first, 'Start').click();
  await isAt(first, 1);
  const names = await choices(first).allInnerTexts();
  await until('some seconds to pass', async () => (await secondsLeft(first)) <= 12);
  await first.reload();
  await isAt(first, 1);
  assert.ok((await secondsLeft(first)) <= 12, 'a reload gives no more time');
  assert.deepEqual(await choices(first).allInnerTexts(), names);

  const second = await openTab(window, `${home}/daily`);
  await isAt(second, 1);
  assert.deepEqual(await choices(second).allInnerTexts(), names);
  await answer(first, 'Vivi', 1, false);
  // The second tab still shows the question. Its answer comes too late, and it hears what happened.
  const { characters, answerId } = savedFor('Vivi').daily.questions[0]!;
  await second.bringToFront();
  await until('the second tab knows', async () => {
    if ((await choices(second).count()) === 2) await choices(second).nth(characters.findIndex(({ characterId }) => characterId === answerId)).click({ timeout: 1_000 }).catch(() => {});
    return (await second.locator('[data-chosen]').count()) === 1;
  });
  await sees(second.locator('[data-chosen]'), 'Wrong');
  assert.equal(savedFor('Vivi').account.xp ?? 0, 0); // an account without XP has no such field yet
});

test('"This feels wrong" is counted without the player, and can be taken back', limit, async () => {
  const page = await openTab(await openWindow());
  await signUp(page, 'Kabir');
  await page.goto(`${home}/daily`);
  await button(page, 'Start').click();
  await isAt(page, 1);
  await answer(page, 'Kabir', 1, false);
  const { account, daily } = savedFor('Kabir');
  const ids = daily.questions[0]!.characters.map(({ characterId }) => characterId);
  const flagsOn = () => readAccounts(game.folder).questionStats.filter(({ characterId, attributeKey }) => ids.includes(characterId) && attributeKey === daily.questions[0]!.attributeKey).reduce((sum, { shouldBeHigher = 0, shouldBeLower = 0 }) => sum + shouldBeHigher + shouldBeLower, 0);
  const before = flagsOn();
  await button(page, 'This feels wrong').click();
  await button(page, 'Take it back').waitFor();
  await until('one for each of the two', async () => flagsOn() === before + 2);
  assert.ok(!JSON.stringify(readAccounts(game.folder).questionStats).includes(account._id));
  await page.reload();
  await button(page, 'Take it back').click();
  await button(page, 'This feels wrong').waitFor();
  await until('it is gone again', async () => flagsOn() === before);
});

test('when the time runs out, the question counts as wrong, and the page never says who was right', limit, async () => {
  const page = await openTab(await openWindow());
  await signUp(page, 'Zoro');
  await page.goto(`${home}/daily`);
  await button(page, 'Start').click();
  await isAt(page, 1);
  // As if it had been opened an hour ago. The page asks again when its own countdown is over.
  changeDailies(game.folder, (daily) => ({ ...daily, questions: daily.questions.map((question) => (question.openedAt && !question.closedAt && daily.accountId === savedFor('Zoro').account._id ? { ...question, openedAt: new Date(question.openedAt.getTime() - 3_600_000) } : question)) }));
  await page.reload();
  await sees(page, 'Time’s up. That counts as wrong.');
  assert.equal(await page.locator('[data-chosen]').count(), 0);
  assert.equal(await button(page, 'This feels wrong').count(), 0);
  await button(page, 'Next question').click();
  await isAt(page, 2);
});

test('a guest at /daily comes to the start page, and the link there asks them to sign in', limit, async () => {
  const page = await openTab(await openWindow(), `${home}/daily`);
  await isGuest(page);
  await until('the start page', async () => new URL(page.url()).pathname === '/');
  await button(page, 'Daily questions').click();
  await inWindow(page).waitFor();
  await press(page, 'Close');
  await isGuest(page);
});
