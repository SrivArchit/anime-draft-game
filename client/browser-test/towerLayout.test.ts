// Every screen of the Tower at every size, in real Chrome with a stand-in for the server.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resize } from './browser.ts';
import { findProblems, open, sizes } from './layoutPage.ts';
import { makeTowerScreens, towerScreens } from './towerScreens.ts';

const limit = { timeout: 300_000 };

test('the picture of a boss is whole on phones, as high as his card, with his name, title and anime beside it', limit, async () => {
  for (const name of ['tower-choose-boss', 'tower-choose-boss-long-names']) {
    const page = await open(towerScreens.find((screen) => screen.name === name)!);
    for (const [width, height] of sizes.filter(([width, height]) => (width < 620 || height < 500) && height >= 325)) {
      await resize(page, width, height);
      const at = `${name} at ${width} x ${height}`;
      const { card, picture, texts, nameLines } = await page.evaluate(() => {
        const card = document.querySelector('[data-opponent]')!;
        const boxOf = (element: Element) => (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(element.getBoundingClientRect());
        const picture = card.querySelector('[data-boss-picture]')!;
        const range = document.createRange();
        range.selectNodeContents(card.querySelector('strong')!);
        return { card: boxOf(card), picture: boxOf(picture), texts: [...picture.nextElementSibling!.children].map(boxOf), nameLines: new Set([...range.getClientRects()].map(({ top }) => top)).size };
      });
      const tall = picture.bottom - picture.top;
      assert.ok(Math.abs((picture.right - picture.left) / tall - 3 / 4) < 0.01, `${at}: the picture is not 3:4`);
      assert.ok(card.bottom - card.top - tall <= 4, `${at}: the picture is not as high as the card`);
      assert.equal(texts.length, 3, at);
      assert.ok(nameLines <= 2, `${at}: a word of the name is broken`);
      for (const text of texts) {
        assert.ok(text.left >= picture.right && text.right <= card.right && text.top >= card.top + 14 && text.bottom <= card.bottom, `${at}: a text is not beside the picture`);
      }
    }
    await page.context().close();
  }
});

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
