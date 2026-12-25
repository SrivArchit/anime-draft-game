// The game's sounds in real Chrome, against the real server: when they may start, that
// each plays once, and that a missing file or a lost connection changes nothing.
//
// The page tells what it plays with an "anime-draft:sound" event. A script that runs
// before the page's own code also keeps every AudioContext, gain and sound it makes.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import type { BrowserContext, Page } from 'playwright-core';
import { attributes } from '../../server/src/config/game.ts';
import { button, countPicks, findActive, heading, pickSection, sees, setting, startChrome, startGameServer, startPage, until, voteForOwnTeams, waitForPicks } from './browser.ts';

// Real turn lengths: a turn that runs out is part of what this file listens to.
const game = await startGameServer({ hasRealTurns: true });
const gamePort = await game.start();
const pagePort = await startPage(gamePort);
const { openWindow, problems } = await startChrome();
const home = `http://localhost:${pagePort}`;
const limit = { timeout: 180_000 };
/** Every sound but the theme, which waits for the first click or key press. */
const effectFiles = 13;
const themeName = 'soft-2-lofi-night';
/** The theme's level outside a match, and in one. */
const levels = { calm: 0.4, match: 0.28 };

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

/** A sound as the page started it. `at` is in seconds on the page's clock. */
type Heard = { name: string; at: number; seconds: number };
type Kept = { heard: Heard[]; contexts: AudioContext[]; gains: GainNode[]; sources: AudioBufferSourceNode[] };

/** Runs in the page before its own code. */
function keepSounds(): void {
  const kept: Kept = { heard: [], contexts: [], gains: [], sources: [] };
  Object.assign(window, { kept });
  document.addEventListener('anime-draft:sound', (event) => {
    const { name, startsIn, seconds } = (event as CustomEvent<{ name: string; startsIn: number; seconds: number }>).detail;
    kept.heard.push({ name, at: performance.now() / 1_000 + startsIn, seconds });
  });
  const Original = window.AudioContext;
  window.AudioContext = class extends Original {
    constructor(options?: AudioContextOptions) {
      super(options);
      kept.contexts.push(this);
    }
  };
  const { createGain, createBufferSource } = AudioContext.prototype;
  AudioContext.prototype.createGain = function (this: AudioContext) {
    const node = createGain.call(this);
    kept.gains.push(node);
    return node;
  };
  AudioContext.prototype.createBufferSource = function (this: AudioContext) {
    const node = createBufferSource.call(this);
    kept.sources.push(node);
    return node;
  };
}

const heardOn = (page: Page): Promise<Heard[]> => page.evaluate(() => (window as unknown as { kept: Kept }).kept.heard);
const namesOn = async (page: Page): Promise<string[]> => (await heardOn(page)).map(({ name }) => name);
const count = (names: string[], name: string) => names.filter((each) => each === name).length;

/** The engine makes its gains in this order: everything, music, the dip for the results, effects. */
const gainOn = (page: Page, which: 'master' | 'music' | 'dip' | 'effects'): Promise<number> =>
  page.evaluate((index) => (window as unknown as { kept: Kept }).kept.gains[index]?.gain.value ?? -1, ['master', 'music', 'dip', 'effects'].indexOf(which));

async function gainBecomes(page: Page, which: 'master' | 'music' | 'dip' | 'effects', value: number): Promise<void> {
  await until(`${which} at ${value}`, async () => Math.abs((await gainOn(page, which)) - value) < 0.01, 10_000);
}

async function openPlayer(address = home): Promise<{ window: BrowserContext; page: Page }> {
  const window = await openWindow({ hasSound: true });
  await window.addInitScript(keepSounds);
  const page = await window.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(address);
  return { window, page };
}

/** Every player in a window of their own, as on their own computer. */
async function openMatch(names: [string, string], seconds = '10') {
  const host = await openPlayer();
  await host.page.getByLabel('Your name').fill(names[0]);
  await button(host.page, 'Create room').click();
  await heading(host.page, 'Lobby').waitFor();
  const guest = await openPlayer(host.page.url());
  await guest.page.getByLabel('Your name').fill(names[1]);
  await button(guest.page, 'Join room').click();
  await heading(guest.page, 'Lobby').waitFor();
  await sees(host.page, `${names[1]} joined.`);
  await host.page.getByRole('radio', { name: `${seconds} seconds` }).click();
  await sees(setting(guest.page, 'Turn time'), new RegExp(`^${seconds} seconds$`));
  return { host, guest, pages: [host.page, guest.page] };
}

/** The active player takes their last free attribute. */
async function pick(pages: Page[]): Promise<Page> {
  const active = await findActive(pages);
  const picks = await countPicks(active);
  await pickSection(active).getByRole('button').last().click();
  await waitForPicks(pages, picks + 1);
  return active;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('nothing plays before the first click or key press, and the sounds load after the page', limit, async () => {
  const { window, page } = await openPlayer();
  const soundFiles = () => page.evaluate(() => performance.getEntriesByType('resource').filter(({ name }) => name.includes('/sounds/')).map(({ name }) => name));
  await until('the effects', async () => (await soundFiles()).length === effectFiles);
  const timing = await page.evaluate(() => {
    const [load] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    const sounds = performance.getEntriesByType('resource').filter(({ name }) => name.includes('/sounds/'));
    return { pageLoaded: load?.loadEventEnd ?? Infinity, firstSound: Math.min(...sounds.map(({ startTime }) => startTime)) };
  });
  assert.ok(timing.firstSound >= timing.pageLoaded, 'the sounds wait for the page');

  // Each address ends with a fingerprint of the file, so a replaced file has a new address.
  for (const address of await soundFiles()) {
    const [, name = '', version = ''] = /\/sounds\/([\w-]+)\.mp3\?v=(\w+)$/.exec(address) ?? [];
    const file = readFileSync(new URL(`../public/sounds/${name}.mp3`, import.meta.url));
    assert.equal(version, createHash('sha256').update(file).digest('hex').slice(0, 10), address);
  }
  await pause(500);
  assert.equal((await soundFiles()).some((name) => name.includes(themeName)), false, 'the theme waits');
  assert.deepEqual(await namesOn(page), []);
  assert.equal(await page.evaluate(() => (window as unknown as { kept: Kept }).kept.contexts.length), 0, 'no AudioContext yet');

  // A key press is enough. The theme starts, and loops between its two points.
  await page.keyboard.press('Tab');
  await until('the theme', async () => (await namesOn(page)).includes(themeName));
  const theme = await page.evaluate(() => {
    const source = (window as unknown as { kept: Kept }).kept.sources.find(({ loop }) => loop);
    return source && { loop: source.loop, loopStart: source.loopStart, loopEnd: source.loopEnd };
  });
  assert.deepEqual(theme, { loop: true, loopStart: 0.5, loopEnd: 53.8333 });
  await gainBecomes(page, 'music', levels.calm);

  // A button clicks. A second key press starts nothing new.
  await button(page, 'How to play').click();
  await until('the click', async () => (await namesOn(page)).includes('button'));
  await page.keyboard.press('Escape');
  assert.equal(count(await namesOn(page), themeName), 1);
  await window.close();
});

test('a match: every sound once, ticks only on my own turn, and "your turn" never under the card', limit, async () => {
  // 20 seconds, so that the reload and the restart below fit easily into one turn.
  const { host, guest, pages } = await openMatch(['Archit', 'Rin'], '20');
  assert.equal(count(await namesOn(host.page), 'player-join'), 1, 'the host hears Rin join');
  assert.equal(count(await namesOn(guest.page), 'player-join'), 0, 'Rin arrived after the host');
  for (const page of pages) await gainBecomes(page, 'music', levels.calm);

  // The music moves to the match's level over about a second, without a jump.
  const sampling = host.page.evaluate(async () => {
    const music = (window as unknown as { kept: Kept }).kept.gains[1]!;
    const values: number[] = [];
    for (let sample = 0; sample < 80; sample += 1) {
      values.push(music.gain.value);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return values;
  });
  await button(host.page, 'Start match').click();
  for (const page of pages) await heading(page, 'Draft').waitFor();
  for (const page of pages) await gainBecomes(page, 'music', levels.match);
  const fading = (await sampling).filter((value) => value > levels.match + 0.01 && value < levels.calm - 0.01);
  assert.ok(fading.length >= 3, `the music jumped: ${fading.length} values on the way`);

  // The first player waits. The last 5 seconds tick, and the server's pick is "time up".
  const first = await findActive(pages);
  const second = first === host.page ? guest.page : host.page;
  await until("the server's pick", async () => (await countPicks(first)) >= 1, 30_000); // 20 seconds and the hidden extra time
  await waitForPicks(pages, 1);
  const afterFirst = await namesOn(first);
  assert.equal(count(afterFirst, 'timer-tick'), 5);
  assert.equal(count(afterFirst, 'time-up'), 1);
  assert.equal(count(await namesOn(second), 'timer-tick'), 0, "no ticks on a friend's turn");
  await until('friend-pick', async () => count(await namesOn(second), 'friend-pick') === 1);

  // A few slow picks, as people play, then quick ones.
  for (let picks = 1; picks < 4; picks += 1) {
    await pause(3_000);
    await pick(pages);
  }
  await pause(3_000);

  // A reload: the new page hears only what happens from now on.
  const before = await heardOn(guest.page);
  await guest.page.reload();
  await heading(guest.page, 'Draft').waitFor();
  await guest.page.mouse.click(640, 12); // on the sky, not on a button
  await until('the theme', async () => (await namesOn(guest.page)).includes(themeName));
  await pause(1_000);
  assert.deepEqual((await namesOn(guest.page)).filter((name) => name !== themeName), [], 'nothing again after a reload');

  // A server restart: both pages reconnect, and nothing plays again.
  // The ticks of a turn that goes on are new, so only the room's other sounds count.
  const roomSounds = async (page: Page) => (await namesOn(page)).filter((name) => name !== 'timer-tick' && name !== themeName);
  const heardBefore = await Promise.all(pages.map(roomSounds));
  await game.kill();
  for (const page of pages) await sees(page, 'Your seat is held for about 10 seconds.');
  await game.start(gamePort);
  for (const page of pages) await until('the connection', async () => (await page.getByText('Your seat is held').count()) === 0);
  for (const page of pages) await until('everyone', async () => (await page.getByText(/Reconnecting|Paused/).count()) === 0);
  await pause(1_000);
  const heardAfter = await Promise.all(pages.map(roomSounds));
  assert.deepEqual(heardAfter, heardBefore, 'nothing again after a reconnect');

  for (let picks = 4; picks < 2 * attributes.length; picks += 1) await pick(pages);

  // The vote: no ending plays until it is over.
  for (const page of pages) await heading(page, 'Who do you think won?').waitFor();
  await pause(500);
  const atVote = { Archit: [await heardOn(host.page)], Rin: [before, await heardOn(guest.page)] };
  for (const heard of Object.values(atVote)) {
    assert.equal(heard.flat().filter(({ name }) => ['win', 'lose', 'tie'].includes(name)).length, 0, 'an ending during the vote');
  }
  await voteForOwnTeams(pages);
  await pause(500);

  // Rin's page was loaded twice. Each load has its own clock, so each is checked alone.
  const loads = [
    { who: 'Archit', heard: [await heardOn(host.page)], upToVote: atVote.Archit },
    { who: 'Rin', heard: [before, await heardOn(guest.page)], upToVote: atVote.Rin },
  ];
  for (const { who, heard, upToVote } of loads) {
    const names = heard.flat().map(({ name }) => name);
    assert.equal(count(names, 'match-start'), 1, who);
    const picksIn = (list: string[]) => count(list, 'pick') + count(list, 'time-up') + count(list, 'friend-pick');
    const picks = picksIn(upToVote.flat().map(({ name }) => name));
    assert.equal(picks, 2 * attributes.length, `${who} heard every pick once, also after the reload`);
    // A friend's vote sounds like a friend's pick. The last vote ends it, so it has no sound.
    assert.ok(picksIn(names) - picks <= 1, `${who} heard ${picksIn(names) - picks} votes`);
    assert.equal(count(names, 'your-turn'), attributes.length, `${who} heard "your turn" on each own turn`);
    const cards = count(names, 'card-reveal');
    assert.ok(cards >= 4 && cards < 2 * attributes.length, `${who} heard ${cards} cards`);
    assert.equal(names.filter((name) => ['win', 'lose', 'tie'].includes(name)).length, 1, `${who} heard one ending`);

    // "Your turn" waits until the card's sound, or the start's, has ended.
    for (const load of heard) {
      const before = load.filter(({ name }) => name === 'card-reveal' || name === 'match-start');
      for (const turn of load.filter(({ name }) => name === 'your-turn')) {
        for (const card of before) {
          // The engine times them on the audio clock, and the test reads them on the page's.
          // The two drift apart by a few milliseconds, so 50ms of overlap is no clash.
          const overlaps = turn.at < card.at + card.seconds - 0.05 && card.at < turn.at + turn.seconds - 0.05;
          assert.equal(overlaps, false, `${who}: your-turn at ${turn.at} and ${card.name} at ${card.at}`);
        }
      }
    }
  }
  const endings = await Promise.all(pages.map(async (page) => (await namesOn(page)).find((name) => ['win', 'lose', 'tie'].includes(name))));
  assert.ok(['lose,win', 'tie,tie'].includes([...endings].sort().join()), endings.join());

  // The music goes quiet for the ending, and is at the calm level on the results.
  for (const page of pages) assert.ok((await gainOn(page, 'dip')) < 0.2, 'the theme is down');
  for (const page of pages) await gainBecomes(page, 'music', levels.calm);
  // From the lobby to the results, the theme never started again.
  assert.equal(count(await namesOn(host.page), themeName), 1, 'the theme started once');
  assert.equal(count(await namesOn(guest.page), themeName), 1, 'once since the reload');
  await host.window.close();
  await guest.window.close();
});

test('a missing or broken sound file never breaks the game', limit, async () => {
  const broken = async (window: BrowserContext) => {
    let files = 0;
    await window.route('**/sounds/**', (route) => {
      files += 1;
      return files % 2 === 0 ? route.fulfill({ status: 404 }) : route.fulfill({ contentType: 'audio/mpeg', body: 'not a sound' });
    });
  };
  const host = await openPlayer('about:blank');
  await broken(host.window);
  await host.page.goto(home);
  await host.page.getByLabel('Your name').fill('Archit');
  await button(host.page, 'Create room').click();
  await heading(host.page, 'Lobby').waitFor();
  const guest = await openPlayer('about:blank');
  await broken(guest.window);
  await guest.page.goto(host.page.url());
  await guest.page.getByLabel('Your name').fill('Rin');
  await button(guest.page, 'Join room').click();
  await sees(host.page, 'Rin joined.');
  await button(host.page, 'Start match').click();
  const pages = [host.page, guest.page];
  for (const page of pages) await heading(page, 'Draft').waitFor();
  await pick(pages);
  await pick(pages);
  for (const page of pages) assert.deepEqual(await namesOn(page), [], 'no sound, and no error');
  await host.window.close();
  await guest.window.close();
});

/** The first click allows sound, and the effects decode after it. Then a click is heard. */
async function allowSound(page: Page): Promise<void> {
  await until('a click to be heard', async () => {
    await button(page, 'How to play').click();
    await page.keyboard.press('Escape');
    return (await namesOn(page)).includes('button');
  });
}

test('the sound button: with the keyboard, remembered, mute, and quiet while the tab is hidden', limit, async () => {
  const { window, page } = await openPlayer();
  await allowSound(page);
  const clicksBefore = count(await namesOn(page), 'button');
  const sound = page.getByRole('button', { name: /^Sound/ });
  const panel = page.getByRole('dialog', { name: 'Sound' }).or(page.locator('[popover]'));
  await sound.focus();
  await page.keyboard.press('Enter');
  await until('the settings', () => panel.evaluate((element) => element.matches(':popover-open')));
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('type')), 'range', 'Music comes next');
  for (let step = 0; step < 4; step += 1) await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Tab');
  for (let step = 0; step < 2; step += 1) await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await page.keyboard.press('Escape');
  await until('the settings to close', async () => !(await panel.evaluate((element) => element.matches(':popover-open'))));
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Sound, off', 'the focus is back');
  const state = () => page.evaluate(() => (window as unknown as { kept: Kept }).kept.contexts[0]?.state);
  await until('the audio to rest while muted', async () => (await state()) === 'suspended');

  // The Sound button clicked, and Effects twice as it changed.
  const clicks = count(await namesOn(page), 'button');
  assert.equal(clicks - clicksBefore, 3);

  // Muted, a button plays nothing. The next visit remembers all three.
  await button(page, 'How to play').click();
  await page.keyboard.press('Escape');
  await pause(300);
  assert.equal(count(await namesOn(page), 'button'), clicks);
  await page.reload();
  await page.getByRole('button', { name: 'Sound, off' }).click();
  assert.equal(await page.getByLabel('Music').inputValue(), '80');
  assert.equal(await page.getByLabel('Effects').inputValue(), '90');
  assert.equal(await page.getByLabel('Mute all sound').isChecked(), true);
  await page.getByLabel('Mute all sound').uncheck();
  await gainBecomes(page, 'master', 1);
  await gainBecomes(page, 'effects', 0.9);
  await gainBecomes(page, 'music', levels.calm * 0.8);
  await page.keyboard.press('Escape');
  await button(page, 'How to play').click();
  await until('the click', async () => (await namesOn(page)).includes('button'));
  await page.keyboard.press('Escape');

  // A hidden tab stops all sound, and it comes back with the tab.
  const hide = (isHidden: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    }, isHidden);
  assert.equal(await state(), 'running');
  await hide(true);
  await until('the sound to stop', async () => (await state()) === 'suspended');
  await hide(false);
  await until('the sound to come back', async () => (await state()) === 'running');
  await window.close();
});
