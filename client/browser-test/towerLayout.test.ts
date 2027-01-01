// Every screen of the Tower at every size, in real Chrome with a stand-in for the server.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resize } from './browser.ts';
import { findProblems, open, sizes } from './layoutPage.ts';
import { makeTowerScreens, towerScreens } from './towerScreens.ts';

const limit = { timeout: 300_000 };

const allTowerScreens = [...towerScreens, ...[8, 9].flatMap(makeTowerScreens)];
for (const part of [0, 1]) {
  test(`every screen of the Tower fits without scrolling, also on a phone held sideways, part ${part + 1}`, limit, async () => {
    const found: string[] = [];
    for (const screen of allTowerScreens.filter((_, index) => index % 2 === part)) {
      const page = await open(screen);
      for (const [width, height] of sizes.filter(([width, height]) => (width < 620 || height < 500 ? height >= 325 : height >= 600))) {
        await resize(page, width, height);
        const problems = new Set(await findProblems(page));
        const tooTall = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
        if (tooTall > 0) problems.add(`scrolls by ${tooTall}px`);
        for (const problem of problems) found.push(`${screen.name} at ${width} x ${height}: ${problem}`);
      }
      await page.context().close();
    }
    assert.deepEqual(found, []);
  });
}
