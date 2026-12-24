// The rematch in real Chrome, against the real server: Play again for everyone, live,
// a reload while ready, the host's settings, a start that leaves someone out, and two
// rematches in a row. The music never starts again, and match-start plays each time.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { BrowserContext, Page } from 'playwright-core';
import { attributes } from '../../server/src/config/game.ts';
import { button, countPicks, findActive, heading, pickSection, resize, sees, startChrome, startGameServer, startPage, until, waitForPicks } from './browser.ts';

const game = await startGameServer();
const gamePort = await game.start();
const pagePort = await startPage(gamePort);
const { openWindow, problems } = await startChrome();
const home = `http://localhost:${pagePort}`;
const limit = { timeout: 240_000 };
const themeName = 'soft-2-lofi-night';
/** The theme's level in a match. */
const matchLevel = 0.28;
/** Keys that only the server may know. The server's own tests also check every number. */
const privateKeys = ['rating', 'ratings', 'ratingVersion', 'weight', 'weights', 'tokenHash', 'deck', 'recentlyDealt'];

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

type Kept = { heard: string[]; gains: GainNode[] };

/** Runs in the page before its own code. It keeps the name of every sound, and the gains. */
function keepSounds(): void {
  const kept: Kept = { heard: [], gains: [] };
  Object.assign(window, { kept });
  document.addEventListener('anime-draft:sound', (event) => void kept.heard.push((event as CustomEvent<{ name: string }>).detail.name));
  const { createGain } = AudioContext.prototype;
  AudioContext.prototype.createGain = function (this: AudioContext) {
    const node = createGain.call(this);
    kept.gains.push(node);
    return node;
  };
}

const namesOn = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { kept: Kept }).kept.heard);
const count = async (page: Page, name: string) => (await namesOn(page)).filter((each) => each === name).length;
/** The engine makes its gains in this order: everything, then the music. */
const musicOn = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { kept: Kept }).kept.gains[1]?.gain.value ?? -1);

/** Every message the page gets from the server, also after a reload. */
const received: string[] = [];

async function openPlayer(name: string, { address = home, hasSound = false } = {}): Promise<{ window: BrowserContext; page: Page }> {
  const window = await openWindow({ hasSound });
  await window.addInitScript(keepSounds);
  const page = await window.newPage();
  page.on('websocket', (socket) => socket.on('framereceived', ({ payload }) => void received.push(String(payload))));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(address);
  await page.getByLabel('Your name').fill(name);
  await button(page, address === home ? 'Create room' : 'Join room').click();
  await heading(page, 'Lobby').waitFor();
  return { window, page };
}

/** The host and the others in one lobby, with 10-second turns. */
async function openLobby(names: string[], soundFor: string[] = []) {
  const host = await openPlayer(names[0]!, { hasSound: soundFor.includes(names[0]!) });
  const others = [];
  for (const name of names.slice(1)) {
    others.push(await openPlayer(name, { address: host.page.url(), hasSound: soundFor.includes(name) }));
    await sees(host.page, `${name} joined.`);
  }
  await host.page.getByRole('radio', { name: '10 seconds' }).click();
  return [host, ...others];
}

/** The active player takes their last free attribute. */
async function pick(pages: Page[]): Promise<void> {
  const active = await findActive(pages);
  const picks = await countPicks(active);
  await pickSection(active).getByRole('button').last().click();
  await waitForPicks(pages, picks + 1);
}

/** Every player takes all their picks, and the results open. */
async function playToEnd(pages: Page[]): Promise<void> {
  for (const page of pages) await heading(page, 'Draft').waitFor();
  for (let picks = 0; picks < pages.length * attributes.length; picks += 1) await pick(pages);
  for (const page of pages) await heading(page, /^Results: /).waitFor();
}

/** On a player's own page, their button says "You". */
const isReadyOn = (page: Page, name: string) => page.locator(`button[data-name="${name}"][data-ready]`).count().then((found) => found === 1);
const status = (page: Page) => page.getByRole('region', { name: 'Rematch' }).getByRole('status');

/** No message to the browser holds a key that only the server may know. */
function checkReceived(): void {
  assert.ok(received.length > 100, `only ${received.length} messages`);
  const found = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        if (privateKeys.includes(key)) found.add(key);
        walk(inner);
      }
    }
  };
  for (const message of received) {
    const json = message.replace(/^\d+/, ''); // socket.io puts a number before the JSON
    if (json.startsWith('[') || json.startsWith('{')) walk(JSON.parse(json));
  }
  assert.deepEqual([...found], [], 'LEAK CHECK: the browser got a private key');
}

test('three players: Play again live, a reload while ready, the next match, a rematch without one of them, and another', limit, async () => {
  received.length = 0;
  const [archit, rin, kabir] = (await openLobby(['Archit', 'Rin', 'Kabir'], ['Archit'])) as [
    { window: BrowserContext; page: Page },
    { window: BrowserContext; page: Page },
    { window: BrowserContext; page: Page },
  ];
  const everyone = [archit.page, rin.page, kabir.page];
  const roomAddress = archit.page.url();
  // Create room was the first click, so the theme has started.
  await until('the theme', async () => (await namesOn(archit.page)).includes(themeName));
  await button(archit.page, 'Start match').click();
  await playToEnd(everyone);

  // Play again: everyone sees it at once, and it can be undone.
  for (const page of everyone) await sees(page, /Next match: 10-second turns/);
  await button(archit.page, 'Play again').click();
  await until('Archit ready', () => isReadyOn(archit.page, 'You'));
  for (const page of [rin.page, kabir.page]) await until('Archit ready', () => isReadyOn(page, 'Archit'));
  await sees(rin.page, 'Archit wants to play again.');
  await sees(archit.page, 'You want to play again. Waiting for one more player.');
  assert.equal(await button(archit.page, 'Start rematch').count(), 0, 'one player is not enough');

  await button(rin.page, 'Play again').click();
  await button(archit.page, 'Start rematch').waitFor();
  await sees(kabir.page, 'Archit and Rin want to play again.');
  await button(rin.page, 'Not ready').click();
  for (const page of [archit.page, kabir.page]) await until('Rin not ready', async () => !(await isReadyOn(page, 'Rin')));
  assert.equal(await isReadyOn(rin.page, 'You'), false);
  await until('no Start rematch', async () => (await button(archit.page, 'Start rematch').count()) === 0);
  await button(rin.page, 'Play again').click();
  await button(archit.page, 'Start rematch').waitFor();

  // A reload keeps Rin ready.
  await rin.page.reload();
  await heading(rin.page, /^Results: /).waitFor();
  await button(rin.page, 'Not ready').waitFor();
  assert.equal(await isReadyOn(archit.page, 'Rin'), true);

  // Only the host can change the next match, and everyone sees it. On a phone, Done is on the screen.
  assert.equal(await button(rin.page, 'Change').count(), 0, 'only the host has Change');
  await resize(archit.page, 390, 664);
  await button(archit.page, 'Change').click();
  await archit.page.getByRole('radio', { name: '20 seconds' }).click();
  const done = await button(archit.page, 'Done').boundingBox();
  assert.ok(done && done.y >= 0 && done.y + done.height <= 664, `Done is off the screen: ${JSON.stringify(done)}`);
  await button(archit.page, 'Done').click();
  await resize(archit.page, 1280, 800);
  for (const page of everyone) await sees(page, /Next match: 20-second turns/);

  // The rematch: Kabir wasn't ready, so it starts without him. He keeps his results.
  const startsBefore = await count(archit.page, 'match-start');
  await button(archit.page, 'Start rematch').click();
  for (const page of [archit.page, rin.page]) await heading(page, 'Draft').waitFor();
  await sees(kabir.page, 'The rematch started without you.');
  assert.equal(await heading(kabir.page, /^Results: /).count(), 1, 'Kabir still sees the results');
  assert.equal(await archit.page.getByText('Kabir', { exact: true }).count(), 0, 'Kabir has no seat in the rematch');
  await until('match-start', async () => (await count(archit.page, 'match-start')) === startsBefore + 1);
  await until('the match level', async () => Math.abs((await musicOn(archit.page)) - matchLevel) < 0.01);
  assert.equal(await count(archit.page, themeName), 1, 'the theme started once');

  // Kabir makes a room of his own.
  await button(kabir.page, 'Make a new room').click();
  await heading(kabir.page, 'Lobby').waitFor();
  assert.notEqual(kabir.page.url(), roomAddress);

  // The rematch ends, and the next one starts in the same room.
  await playToEnd([archit.page, rin.page]);
  assert.equal(archit.page.url(), roomAddress);
  for (const page of [archit.page, rin.page]) await button(page, 'Play again').click();
  await button(archit.page, 'Start rematch').click();
  for (const page of [archit.page, rin.page]) await heading(page, 'Draft').waitFor();
  await until('match-start', async () => (await count(archit.page, 'match-start')) === startsBefore + 2);
  const endings = (await namesOn(archit.page)).filter((name) => ['win', 'lose', 'tie'].includes(name));
  assert.equal(endings.length, 2, 'one ending for each match');
  assert.equal(await count(archit.page, themeName), 1, 'the theme still started once');

  checkReceived();
  for (const { window } of [archit, rin, kabir]) await window.close();
});

test('a forfeit, then the host leaves the results: the one left has nobody for a rematch', limit, async () => {
  const [archit, rin, kabir] = (await openLobby(['Archit', 'Rin', 'Kabir'])) as [
    { window: BrowserContext; page: Page },
    { window: BrowserContext; page: Page },
    { window: BrowserContext; page: Page },
  ];
  await button(archit.page, 'Start match').click();
  for (const page of [archit.page, rin.page, kabir.page]) await heading(page, 'Draft').waitFor();

  // Kabir forfeits at once. The others play to the end.
  await button(kabir.page, 'Leave match').click();
  await button(kabir.page, 'Leave').click();
  await heading(kabir.page, 'Anime Attribute Draft').waitFor();
  await playToEnd([archit.page, rin.page]);
  for (const page of [archit.page, rin.page]) await sees(page, /Next match: 10-second turns/);

  // Rin is ready. Then the host leaves, and Rin is the only one.
  await button(rin.page, 'Play again').click();
  await until('Rin ready', () => isReadyOn(archit.page, 'Rin'));
  await button(archit.page, 'Leave room').click();
  await heading(archit.page, 'Anime Attribute Draft').waitFor();
  await sees(rin.page, 'Nobody else is here for a rematch.');
  assert.equal(await button(rin.page, 'Play again').count(), 0);
  assert.equal(await button(rin.page, 'Not ready').count(), 0);
  assert.match((await status(rin.page).textContent()) ?? '', /Nobody else/);

  await button(rin.page, 'Make a new room').click();
  await heading(rin.page, 'Lobby').waitFor();
  for (const { window } of [archit, rin, kabir]) await window.close();
});
