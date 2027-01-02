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

test('a large boss shows one large picture and every other face as a square, and a screen reader gets every name', limit, async () => {
  for (const [name, count] of [['tower-choose-high-5', 5], ['tower-choose-high-10', 10], ['tower-choose-high-12', 12]] as const) {
    const screen = towerScreens.find((one) => one.name === name)!;
    const names = screen.accounts!.tower!.now!.run!.opponents[0]!.map((character) => character.name);
    const page = await open(screen);
    assert.equal(names.length, count);
    await page.locator('[data-opponent]').getByText(`${names[0]} and ${count - 1} more`, { exact: true }).waitFor();
    const label = await page.locator('[data-opponent]').getAttribute('aria-label');
    assert.ok(names.every((one) => label!.includes(one)), label!);
    for (const [width, height] of sizes.filter(([, height]) => height >= 325)) {
      await resize(page, width, height);
      const at = `${name} at ${width} x ${height}`;
      const { card, first, faces } = await page.evaluate(() => {
        const boxOf = (element: Element) => (({ left, right, top, bottom, width, height }) => ({ left, right, top, bottom, width, height }))(element.getBoundingClientRect());
        return { card: boxOf(document.querySelector('[data-opponent]')!), first: boxOf(document.querySelector('[data-boss-first]')!), faces: [...document.querySelectorAll('[data-boss-face]')].map(boxOf) };
      });
      assert.equal(faces.length, count - 1, at);
      const shape = first.width / first.height;
      assert.ok(shape > 0.45 && shape < 1.15, `${at}: the large picture is ${Math.round(first.width)} x ${Math.round(first.height)}, which cuts the face`);
      for (const face of faces) {
        assert.ok(Math.abs(face.width - face.height) < 0.5 && face.width >= 24, `${at}: a face is ${face.width} x ${face.height}`);
        assert.ok(face.left >= card.left && face.right <= card.right && face.top >= card.top && face.bottom <= card.bottom, `${at}: a face is outside the card`);
        assert.ok(face.left >= first.right || face.top >= first.bottom, `${at}: a face covers the large picture`);
        assert.ok(face.width * face.height < first.width * first.height, `${at}: the first one is the largest`);
      }
    }
    await page.context().close();
  }
});

test('in a fight against a large boss, one face has the bright border, and both cards are as high', limit, async () => {
  for (const [name, count] of [['tower-fight-high-5', 5], ['tower-fight-high-10', 10], ['tower-fight-high-12', 12]] as const) {
    const page = await open(towerScreens.find((one) => one.name === name)!);
    for (const [width, height] of sizes.filter(([width, height]) => (width < 620 || height < 500 ? height >= 325 : height >= 600))) {
      await resize(page, width, height);
      const at = `${name} at ${width} x ${height}`;
      const { faces, cards } = await page.evaluate(() => {
        const isShown = (element: Element) => element.checkVisibility({ visibilityProperty: true });
        return {
          faces: [...document.querySelectorAll('[data-fighter]')].filter(isShown).map((face) => ({ width: face.getBoundingClientRect().width, fights: (face as HTMLElement).dataset.fighter })),
          cards: [...document.querySelectorAll<HTMLElement>('[data-fight-card]')].map(({ offsetHeight }) => offsetHeight),
        };
      });
      assert.equal(faces.length, count, at);
      assert.equal(faces.filter(({ fights }) => fights === 'now').length, 1, at);
      assert.ok(faces.every(({ width }) => width >= 16), `${at}: the faces are ${faces[0]!.width}px wide`);
      assert.equal(cards[0], cards[1], at);
    }
    await page.context().close();
  }
});

const allTowerScreens = [...towerScreens, ...[8, 9].flatMap(makeTowerScreens)];
for (const part of [0, 1, 2, 3]) {
  test(`every screen of the Tower fits without scrolling, also on a phone held sideways, part ${part + 1}`, limit, async () => {
    const found: string[] = [];
    for (const screen of allTowerScreens.filter((_, index) => index % 4 === part)) {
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
