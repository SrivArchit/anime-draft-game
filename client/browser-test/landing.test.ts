// The landing page's layout in real Chrome. No game server is needed.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { button, noSidewaysScroll, startChrome, startPage, turnOffWebgl } from './browser.ts';

const home = `http://localhost:${await startPage(1)}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 60_000 };

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

test('the form stands in the middle, with both rows alike, at every size', limit, async () => {
  const window = await openWindow();
  const page = await window.newPage();
  await page.goto(home);
  const parts = [page.getByLabel('Your name'), button(page, 'Create room'), page.getByLabel('Room code'), button(page, 'Join room')];

  for (const [width, height] of [[1528, 732], [1280, 800], [768, 1024], [390, 844], [390, 664], [360, 740]] as const) {
    await page.setViewportSize({ width, height });
    await noSidewaysScroll(page);
    const [name, create, code, join] = await Promise.all(parts.map(async (part) => (await part.boundingBox())!));
    const size = `at ${width} x ${height}`;
    for (const box of [name, create, code, join]) assert.equal(box!.height, 48, size);
    assert.deepEqual([code!.x, code!.width, join!.x, join!.width], [name!.x, name!.width, create!.x, create!.width], size);
    const [left, right] = [name!.x, create!.x + create!.width];
    assert.ok(Math.abs(left + right - width) <= 1, `not in the middle ${size}`);
    assert.equal(create!.y > name!.y, width < 620, `stacked only on phones, ${size}`);
    const panel = (await page.locator('form').boundingBox())!;
    assert.equal(panel.width, Math.min(560, width - 32), size);
    assert.ok(panel.y + panel.height <= height, `the form ends below the window ${size}`);
  }
  await window.close();
});

test('without WebGL, the landing page shows a flat crystal and works the same', limit, async () => {
  const window = await openWindow();
  const page = await window.newPage();
  await page.addInitScript(turnOffWebgl);
  await page.goto(home);
  await button(page, 'Join room').waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[data-crystal]').isVisible(), false);
  assert.equal(await page.locator('svg polygon').count(), 12);
  await window.close();
});
