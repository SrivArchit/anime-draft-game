// The painted sky in real Chrome: when it draws, when it rests, and what is there without it.
// These tests need a graphics card, as `npm run screens` does.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { BrowserContext, Page } from 'playwright-core';
import { startChrome, startPage, until } from './browser.ts';

const home = `http://localhost:${await startPage(1)}`; // no game server, so this is the start page
const { openWindow, problems } = await startChrome();
const limit = { timeout: 60_000 };

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

declare global {
  var drawings: number;
}

/** Opens the start page, and counts how often the sky is drawn. */
async function openSky(window: BrowserContext): Promise<Page> {
  const page = await window.newPage();
  await page.addInitScript(() => {
    globalThis.drawings = 0;
    const draw = WebGL2RenderingContext.prototype.drawElements;
    WebGL2RenderingContext.prototype.drawElements = function (...values) {
      if (this.canvas instanceof HTMLCanvasElement && 'sky' in this.canvas.dataset) globalThis.drawings += 1;
      draw.apply(this, values);
    };
  });
  await page.goto(home);
  await page.locator('[data-sky]').waitFor();
  return page;
}

/** How many times the sky is drawn in one second. */
const countDrawings = (page: Page): Promise<number> =>
  page.evaluate(async () => {
    const before = globalThis.drawings;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    return globalThis.drawings - before;
  });

const flatMoon = (page: Page) => page.locator('[data-moon]');

test('the sky takes the place of the flat moon, and rests while the tab is hidden', limit, async () => {
  const window = await openWindow();
  const page = await openSky(window);
  assert.equal(await flatMoon(page).count(), 0);
  const drawings = await countDrawings(page);
  assert.ok(drawings > 5 && drawings < 40, `drawn ${drawings} times in a second`);

  // Chrome without a window never hides a tab, so the page is only told that it is hidden.
  const hide = (hidden: boolean) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await hide(true);
  assert.equal(await countDrawings(page), 0);
  await hide(false);
  assert.ok((await countDrawings(page)) > 5);
  await window.close();
});

test('with less motion, a sky where nothing happens is not drawn again', limit, async () => {
  const window = await openWindow();
  const page = await openSky(window);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await until('the sky to stand still', async () => (await countDrawings(page)) === 0);
  await page.setViewportSize({ width: 800, height: 600 });
  await until('the new size', () => page.evaluate(() => document.querySelector<HTMLCanvasElement>('[data-sky]')?.width === 800));
  await window.close();
});

test('the sea moves a little in every picture, and never jumps', limit, async () => {
  const window = await openWindow();
  const page = await openSky(window);
  const changes = await page.evaluate(async () => {
    const sky = document.querySelector<HTMLCanvasElement>('[data-sky]')!;
    const context = sky.getContext('webgl2')!;
    const [width, height] = [sky.width, Math.floor(sky.height * 0.65)]; // only the sea, which is 68% of this window
    const draw = WebGL2RenderingContext.prototype.drawElements;
    const found: { moved: number; jumped: number }[] = [];
    const blue = (picture: Uint8Array, x: number, y: number) => picture[(y * width + x) * 4 + 2] ?? 0;
    /** True if this ripple was nowhere near here in the other picture. */
    function isNew(picture: Uint8Array, other: Uint8Array, x: number, y: number): boolean {
      const wanted = blue(picture, x, y) - 40;
      if (blue(other, x, y) >= wanted) return false;
      for (let down = -6; down <= 6; down += 1) {
        for (let right = -6; right <= 6; right += 1) if (blue(other, x + right, y + down) >= wanted) return false;
      }
      return true;
    }
    let before: Uint8Array | null = null;
    await new Promise<void>((resolve) => {
      WebGL2RenderingContext.prototype.drawElements = function (...values) {
        draw.apply(this, values);
        const now = new Uint8Array(width * height * 4);
        context.readPixels(0, 0, width, height, context.RGBA, context.UNSIGNED_BYTE, now);
        if (before) {
          let [moved, jumped] = [0, 0];
          for (let y = 6; y < height - 6; y += 1) {
            for (let x = 6; x < width - 6; x += 1) {
              if (blue(now, x, y) !== blue(before, x, y)) moved += 1;
              if (isNew(now, before, x, y) || isNew(before, now, x, y)) jumped += 1;
            }
          }
          found.push({ moved, jumped });
        }
        before = now;
        if (found.length === 60) resolve();
      };
    });
    WebGL2RenderingContext.prototype.drawElements = draw;
    return found;
  });
  for (const { moved, jumped } of changes) {
    assert.ok(moved > 100, 'the sea hardly moved');
    assert.equal(jumped, 0, 'a ripple jumped');
  }
  await window.close();
});

test('if the sky fails to download, the flat moon stays', limit, async () => {
  const window = await openWindow();
  const page = await window.newPage();
  await page.route('**/scene/sky.ts', (route) => route.abort());
  const warning = page.waitForEvent('console', (message) => message.text().includes('The scene could not be drawn.'));
  await page.goto(home);
  await warning;
  assert.equal(await flatMoon(page).count(), 1);
  assert.equal(await page.locator('[data-sky]').isVisible(), false);
  await window.close();
});

test('if the browser takes the drawing away, the flat moon is back until it returns', limit, async () => {
  const window = await openWindow();
  const page = await openSky(window);
  const lost = await page.evaluateHandle(() => document.querySelector<HTMLCanvasElement>('[data-sky]')!.getContext('webgl2')!.getExtension('WEBGL_lose_context')!);
  await lost.evaluate((context) => context.loseContext());
  await flatMoon(page).waitFor();
  assert.equal(await page.locator('[data-sky]').isVisible(), false);

  await page.waitForTimeout(200);
  await lost.evaluate((context) => context.restoreContext());
  await page.locator('[data-sky]').waitFor();
  assert.equal(await flatMoon(page).count(), 0);
  assert.ok((await countDrawings(page)) > 5);
  await window.close();
});
