// The Tower above floor 10, on the built page from the game server itself. The server has three
// made-up bosses and a made-up name for the secret title, so nothing here is as in the real game.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { towerReplySchema, type Tower } from '@anime-draft/shared';
import { attributes, towerSettings } from '../../server/src/config/game.ts';
import { changeRuns, readAccounts } from '../../server/test/restart/fileAccounts.ts';
import { rate } from '../../server/test/tower/towerTest.ts';
import { testSecretTitle } from './accountScreens.ts';
import { buildPage, button, heading, sees, startChrome, startGameServer } from './browser.ts';
import { openProfile, signUp } from './signingIn.ts';

const { build } = await buildPage();
const game = await startGameServer({ hasAccounts: true, pageFolder: build.outDir, secretTitle: testSecretTitle });
const home = `http://localhost:${await game.start()}`;
const { openWindow, problems } = await startChrome();
const [top, last] = [towerSettings.floors.length, towerSettings.floors.length + 3];

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

test('the built page knows nothing about the secret title’s name', () => {
  const files = readdirSync(build.outDir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  assert.ok(files.length > 10, 'the page is built');
  for (const { parentPath, name } of files) assert.ok(!readFileSync(join(parentPath, name)).includes(testSecretTitle), name);
});

test('a climb past floor 10, up to the secret title, which then shows in a room', { timeout: 180_000 }, async () => {
  const page = await (await openWindow({ isTouch: true })).newPage();
  /** Everything that the server answered, before the last fight and after it. */
  const answers: { path: string; text: string }[] = [];
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname;
    if (path.startsWith('/api/')) void response.text().then((text) => answers.push({ path, text }), () => {});
  });
  await page.goto(home);
  await signUp(page, 'Archit');
  await page.goto(`${home}/tower`);
  await sees(page, /^Then climb as high as you can\./);
  assert.doesNotMatch(await page.locator('[data-tower]').innerText(), /10 floors|ten floors/);

  const build = page.locator('[data-region=build]');
  await button(page, 'Start').click();
  for (const [index] of attributes.entries()) {
    await heading(page, `Card ${index + 1} of ${attributes.length}`).waitFor();
    await build.getByRole('button').first().click();
  }
  await heading(page, 'Floor 1').waitFor();
  // The player wins every fight, and nobody is equal to them but the last boss.
  changeRuns(game.folder, (run) => {
    const [weak, even] = [rate(run.drawn, 90, 50), rate(run.drawn, 90, 90)];
    return { ...run, drawn: { ...weak, floors: weak.floors.map((opponents, index) => (index === last - 1 ? even.floors[index]! : opponents)) } };
  });

  const head = page.locator('[data-region=head]');
  for (let floor = 1; floor <= last; floor += 1) {
    await heading(page, `Floor ${floor}`).waitFor();
    const isBoss = floor > top || towerSettings.floors[floor - 1]!.isBoss;
    assert.equal(await page.locator('[data-opponent]').count(), isBoss ? 1 : 3, `floor ${floor}`);
    if (!isBoss) await page.locator('[data-opponent]').first().click();
    if (isBoss) await sees(head, floor === last ? 'A boss. There’s no prize on this floor.' : 'A boss. There’s no other opponent on this floor.');
    assert.equal(await build.getByRole('button').count(), floor === last ? 0 : attributes.length, 'every slot can be the prize');
    if (floor < last) await build.getByRole('button').first().click();
    if (floor === last) assert.ok(answers.every(({ text }) => !text.includes(testSecretTitle) && !text.includes('"secret')), 'nobody has the title yet');
    await page.getByRole('button', { name: /^Fight/ }).click();
    await button(page, 'Skip').click();
    if (floor === last) break;
    await heading(page, `Floor ${floor} cleared`).waitFor();
    const text = await head.innerText();
    assert.equal(text.includes('The Tower goes on.'), floor === top, `floor ${floor}`);
    assert.equal(text.includes('New title: Final Boss.'), floor === top, `floor ${floor}`);
    await button(page, `To floor ${floor + 1}`).click();
  }
  await heading(page, 'You beat the Tower').waitFor();
  await sees(head, `0 to 0, and equal totals too. Then you win. ${last} floors cleared. Your best: ${last}.`);
  await sees(head, `New title: ${testSecretTitle}. Choose it on your profile.`);

  // No answer said how many floors there are, and each had only the boss of its own floor.
  const towers = answers.filter(({ path }) => path.startsWith('/api/tower')).map(({ text }) => towerReplySchema.parse(JSON.parse(text))).flatMap((reply): Tower[] => (reply.ok ? [reply.data.tower] : []));
  assert.ok(towers.length > last);
  const { drawn } = readAccounts(game.folder).towerRuns.at(-1)!;
  for (const { run, floors } of towers) {
    assert.equal(floors.length, top);
    if (!run || run.floor <= top || run.phase === 'over') continue;
    assert.equal(run.nextBoss, null);
    assert.deepEqual(run.opponents.map((fighters) => fighters.map(({ characterId }) => characterId)), drawn.floors[run.floor - 1]!.map((fighters) => fighters.map(({ characterId }) => characterId)));
  }

  await button(page, 'To start').click();
  await openProfile(page, 'Archit');
  const title = page.locator('[data-title=secret]');
  await sees(title, testSecretTitle);
  await title.getByRole('button').click();
  await sees(title, 'Shown');
  await button(page, 'Back to start').click();
  await button(page, 'Create room').click();
  await heading(page, 'Lobby').waitFor();

  // A friend in the room sees the name, but neither their list of titles nor the settings have it.
  const friend = await (await openWindow()).newPage();
  const heard: { path: string; text: string }[] = [];
  friend.on('response', (response) => {
    const path = new URL(response.url()).pathname;
    if (path.startsWith('/api/')) void response.text().then((text) => heard.push({ path, text }), () => {});
  });
  await friend.goto(home);
  await signUp(friend, 'Rin');
  await openProfile(friend, 'Rin');
  await sees(friend.locator('[data-title=final-boss]'), 'Clear floor 10 of the Tower.');
  assert.equal(await friend.locator('[data-title=secret]').count(), 0);
  await friend.goto(page.url());
  await button(friend, 'Join room').click();
  await sees(friend.locator('[data-title]'), testSecretTitle);
  assert.ok(heard.some(({ path }) => path === '/api/config'));
  for (const { path, text } of [...heard, ...answers.filter((answer) => answer.path === '/api/config')]) assert.ok(!text.includes(testSecretTitle) && !text.includes('"secret'), path);
});
