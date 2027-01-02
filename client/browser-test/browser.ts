// Starts the game server, Vite and Chrome once for every test in a file.
//
// The helpers find things by role and name, as a player or a screen reader does.
// So the same tests still work after Phase 5b changes how the pages look.

import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, afterEach } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright-core';
import { build, createServer, preview } from 'vite';
import { rankKeySchema } from '@anime-draft/shared';

const root = fileURLToPath(new URL('..', import.meta.url));
const serverFile = fileURLToPath(new URL('./gameServer.ts', import.meta.url));
const phoneSettings = fileURLToPath(new URL('../../server/phone.env', import.meta.url));
const failures = fileURLToPath(new URL('./failures', import.meta.url));
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

/** A test that has ended. Node gives these two fields, but its types don't have them yet. */
type EndedTest = { name: string; passed: boolean; error: Error | null };

/** Chrome opens this name on this computer, but treats it like any plain http address, as it would 192.168.x.x. */
export const phoneHost = 'phone.test';
/** The same for an address like the ones that a Cloudflare quick tunnel gets. */
export const tunnelHost = 'made-up-words.trycloudflare.com';

/**
 * Where this test file's Vite keeps the page's libraries, ready to serve. node --test runs
 * every test file in its own process at the same time, and each starts its own Vite. When
 * they all rebuilt one shared folder at once, they broke each other's pages, which then
 * stayed blank. So each file has its own folder, named after it and kept between runs.
 */
const cacheDir = join(root, 'node_modules', '.vite-browser-test', basename(process.argv[1] ?? 'other', '.ts'));

/** The page that startPage serves in this test file. startChrome opens it once before the tests. */
let devPage: string | null = null;

/** Serves the page, and passes requests on to a game server at this port. */
export async function startPage(gamePort: number): Promise<number> {
  process.env.PORT = String(gamePort); // vite.config.ts reads it
  const vite = await createServer({
    root,
    configFile: join(root, 'vite.config.ts'),
    cacheDir,
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 5_300, allowedHosts: [phoneHost], hmr: false },
  });
  await vite.listen();
  after(() => vite.close());
  const { port } = vite.httpServer?.address() as { port: number };
  devPage = `http://localhost:${port}`;
  return port;
}

/** Builds the page into a folder of its own, because someone may be playing from client/dist. */
export async function buildPage() {
  const outDir = await mkdtemp(join(tmpdir(), 'anime-draft-page-'));
  const config = { root, configFile: join(root, 'vite.config.ts'), logLevel: 'silent', build: { outDir, emptyOutDir: true } } as const;
  await build(config);
  after(() => rm(outDir, { recursive: true, force: true, maxRetries: 5 }));
  return config;
}

/** Builds the page and serves it as npm run dev:phone does. */
export async function startPhonePage(gamePort: number): Promise<number> {
  process.env.PORT = String(gamePort);
  const vite = await preview({ ...(await buildPage()), preview: { host: '127.0.0.1', port: 5_400, strictPort: false } });
  after(() => vite.close());
  const { port } = vite.httpServer.address() as { port: number };
  return port;
}

/**
 * The game server for one test file. Its turns last 10 minutes longer than they show, so
 * that a slow computer never makes the server pick. Tests about the timer ask for real turns.
 * `isPhoneMode` gives it the settings of npm run dev:phone, and `hasAccounts` turns them on.
 * `pageFolder` holds a built page, which it then serves too, as on the host. With a
 * `secretTitle`, the Tower also has three made-up bosses above floor 10.
 */
export async function startGameServer({ isPhoneMode = false, hasRealTurns = false, hasAccounts = false, pageFolder = '', secretTitle = '' } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'anime-draft-browser-'));
  let child: ChildProcess | null = null;

  async function start(port = 0): Promise<number> {
    const settings = isPhoneMode ? [`--env-file=${phoneSettings}`] : [];
    const started = spawn(process.execPath, [...settings, serverFile, folder, String(port), hasRealTurns ? 'real' : 'long', hasAccounts ? 'accounts' : 'off', pageFolder, secretTitle]);
    child = started;
    let output = '';
    started.stderr.on('data', (data: Buffer) => void (output += data.toString()));
    return new Promise((resolve, reject) => {
      started.stdout.on('data', (data: Buffer) => {
        output += data.toString();
        const ready = /ready (\d+)/.exec(output);
        if (ready) resolve(Number(ready[1]));
      });
      started.once('exit', () => reject(new Error(`the game server stopped: ${output}`)));
    });
  }

  /** Ends the process at once, as a crash would. */
  async function kill(): Promise<void> {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise((resolve) => child?.once('exit', resolve));
    child.kill('SIGKILL');
    await exited;
  }

  after(async () => {
    await kill();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  /** `folder` holds what the server saved: its matches, and the flags in flags.json. */
  return { start, kill, folder };
}

export async function startChrome() {
  const browser = await chromium.launch({ channel: 'chrome', args: [`--host-resolver-rules=MAP ${phoneHost} 127.0.0.1,MAP ${tunnelHost} 127.0.0.1`] });
  after(() => browser.close());
  if (devPage) await warmUp(browser, devPage);
  const problems: string[] = [];
  const windows = new Set<BrowserContext>();

  // A failed test stops before it closes its window, so its pages are still as they were.
  afterEach(async (context) => {
    const test = context as unknown as EndedTest;
    if (!test.passed) await saveFailure(test, [...windows].flatMap((window) => window.pages()));
    for (const window of windows) await window.close();
  });

  /**
   * One browser window. Its tabs each have their own sessionStorage, so each can be a player.
   * `isTouch` is a phone or a tablet, where a finger is the pointer.
   *
   * Its sound starts muted, unless `hasSound`. A muted page decodes no sound and runs no
   * audio. Ten Chromes with twenty pages, each holding 30 MB of sound and playing the
   * theme, ran this computer out of memory, and pages stopped loading.
   */
  async function openWindow({ isTouch = false, hasSound = false } = {}): Promise<BrowserContext> {
    const context = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: isTouch, hasTouch: isTouch });
    if (!hasSound) await context.addInitScript(muteSound);
    windows.add(context);
    context.on('close', () => void windows.delete(context));
    context.setDefaultTimeout(15_000);
    await context.route('https://example.com/**', (route) => route.fulfill({ contentType: 'image/png', body: pixel }));
    // No test ever asks Google itself.
    await context.route('https://accounts.google.com/**', (route) => route.fulfill({ contentType: 'text/javascript', body: `(${standInForGoogle.toString()})()` }));
    context.on('page', (page) => {
      page.on('pageerror', (error) => void problems.push(String(error)));
      page.on('console', (message) => {
        // A server that is down is part of some tests. React's own warnings are not.
        if (message.type() === 'error' && !message.location().url.includes('/socket.io')) {
          if (!/WebSocket|Failed to load resource/.test(message.text())) problems.push(message.text());
        }
      });
    });
    return context;
  }
  return { openWindow, problems };
}

/**
 * Opens the page once before any test, and waits until it has drawn itself, the sky too.
 * Vite builds each of the page's files the first time a browser asks for it, and all the
 * test files start at the same moment. So a first page could take longer than the 15
 * seconds that a test waits, and fail that test, though nothing was wrong. After this,
 * Vite has every file ready. It waits as long as it takes, up to 3 minutes.
 */
async function warmUp(browser: Browser, address: string): Promise<void> {
  const window = await browser.newContext();
  const page = await window.newPage();
  await page.goto(address, { timeout: 180_000 });
  await page.getByRole('heading', { level: 1 }).waitFor({ timeout: 180_000 });
  // The sky's code is fetched apart from the rest. Without WebGL it never shows, and the tests still run.
  await page.locator('[data-sky]').waitFor({ timeout: 60_000 }).catch(() => {});
  await window.close();
}

/** Keeps the error, and for every open page its picture, address and window size, in browser-test/failures. */
async function saveFailure({ name, error }: EndedTest, pages: Page[]): Promise<void> {
  const time = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
  const file = join(failures, `${time} ${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}`);
  const cause = error?.cause instanceof Error ? error.cause : error;
  const lines = [name, '', cause?.stack ?? String(cause), ''];
  await mkdir(failures, { recursive: true });
  for (const [index, page] of pages.entries()) {
    const size = page.viewportSize();
    lines.push(`Page ${index + 1}: ${size?.width} x ${size?.height}, ${page.url()}`);
    // A page that crashed has no picture, but the error must still be saved.
    await page.screenshot({ path: `${file} page-${index + 1}.png`, timeout: 5_000 }).catch((problem: unknown) => {
      lines.push(`No picture: ${String(problem)}`);
    });
  }
  await writeFile(`${file}.txt`, lines.join('\n'));
  console.error(`Saved the failure in ${file}.txt`);
}

/** Runs inside the page, before its own code: the player has muted the sound, unless they chose otherwise. */
function muteSound(): void {
  try {
    const key = 'anime-draft-sound';
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ music: 100, effects: 100, muted: true }));
  } catch {
    // about:blank has no storage
  }
}

/**
 * Runs in the page in place of Google's script. It draws a plain button of the same size,
 * and gives back the credential that the test left in window.googleCredential.
 */
function standInForGoogle(): void {
  type Options = { callback: (answer: { credential: string; state: string }) => void };
  let options: Options | null = null;
  const names: Record<string, string> = { signin_with: 'Sign in with Google', signup_with: 'Sign up with Google', continue_with: 'Continue with Google' };
  const id = {
    initialize: (given: Options) => void (options = given),
    renderButton(holder: HTMLElement, { text, width, state }: { text: string; width: number; state: string }) {
      const element = document.createElement('button');
      element.type = 'button';
      element.textContent = names[text] ?? text;
      element.style.cssText = `width:${width}px;height:44px;margin:0;border:0;border-radius:4px;background:#202124;color:#e8eaed;font:500 14px arial`;
      element.onclick = () => options?.callback({ credential: (window as Window & { googleCredential?: string }).googleCredential ?? 'good:rin', state });
      holder.append(element);
    },
  };
  Object.assign(window, { google: { accounts: { id } } });
}

/** Runs inside the page, before its own code. The page then finds no WebGL, as on an old device. */
export function turnOffWebgl(): void {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
    return kind === 'webgl2' ? null : Reflect.apply(getContext, this, [kind, ...rest]);
  } as typeof getContext;
}

// --- Finding things on a page -------------------------------------------------------

export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
export const heading = (page: Page, name: string | RegExp) =>
  page.getByRole('heading', typeof name === 'string' ? { name, exact: true } : { name });

/** Waits until the text is shown in that place: a page, or one part of it. Playwright fails if the text is there more than
 *  once, hidden or not, so a test can't pass on the same words somewhere else, such as on a card. Then name the part to look in. */
export const sees = (place: Page | Locator, text: string | RegExp) => place.getByText(text).waitFor();

/** One row of the settings list that friends see in the lobby, by its label: "Seats", "Turn time" or "Anime". */
export const setting = (page: Page, label: string) =>
  page.locator('[data-lobby-panel] dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${label}$`) }) });

export const pickSection = (page: Page) => page.getByRole('region', { name: 'Pick one attribute' });

/** The one tab that has buttons to pick with. */
export async function findActive(pages: Page[]): Promise<Page> {
  return Promise.any(pages.map((page) => pickSection(page).waitFor().then(() => page)));
}

/** Waits until every page shows this many picks, counted from what is written on it. */
export async function waitForPicks(pages: Page[], picks: number): Promise<void> {
  for (const page of pages) await until(`${picks} picks`, async () => (await countPicks(page)) >= picks);
}

export const countPicks = (page: Page): Promise<number> =>
  page.getByRole('listitem').filter({ hasText: /: Tony Tony Chopper/ }).count();

/** After the last pick: everyone votes for their own team, which ends the vote, and the results open. */
export async function voteForOwnTeams(pages: Page[]): Promise<void> {
  for (const page of pages) {
    await heading(page, 'Who do you think won?').waitFor();
    await button(page, 'Vote for your own team').click();
  }
  for (const page of pages) await heading(page, /^Results: /).waitFor();
}

export async function until(what: string, isReady: () => Promise<boolean>, limitMs = 20_000): Promise<void> {
  const giveUpAt = Date.now() + limitMs;
  while (!(await isReady())) {
    assert.ok(Date.now() < giveUpAt, `waited too long for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

/**
 * Changes the window, and waits until the page has drawn itself in the new size. A test
 * that measures sooner can find half of the old layout, but only on a busy computer.
 */
export async function resize(page: Page, width: number, height: number): Promise<void> {
  await page.bringToFront(); // Chrome doesn't draw a tab behind another one
  await page.setViewportSize({ width, height });
  await page.evaluate(async ([wantedWidth, wantedHeight]) => {
    const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    while (innerWidth !== wantedWidth || innerHeight !== wantedHeight) await nextFrame();
    // The page hears about the new size just before a frame, so after two it has drawn it.
    await nextFrame();
    await nextFrame();
  }, [width, height] as const);
}

// --- Flying cards ------------------------------------------------------------

/** What the page showed at the moment a card landed. */
type Landing = { name: string; target: string; missBy: number; widthOff: number; fits: boolean; news: string };
type Watched = Window & { landings: Landing[]; flights: number; arrivals: number; deals: number };

/**
 * Runs in the page: add it with addInitScript. It looks at every flight at the moment before
 * the card fades away, and counts the cards that arrive and the results being dealt.
 */
export function watchFlights(): void {
  const page = window as unknown as Watched;
  Object.assign(page, { landings: [], flights: 0, arrivals: 0, deals: 0 });
  const seen = new WeakSet<Element>(); // in development, React runs every effect twice
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...details) {
    const animation = Reflect.apply(animate, this, details) as Animation;
    if (seen.has(this)) return animation;
    seen.add(this);
    const isFlight = this.matches('[data-flight]');
    if (!isFlight && this.querySelector(':scope > * > article')) page.arrivals += 1;
    // A deal comes from far away. Another player's cards only rise a little.
    if (this.matches('[data-dealt]') && String((details[0] as Keyframe[])[0]?.transform).includes('rotate')) page.deals += 1;
    if (!isFlight) return animation;
    page.flights += 1;

    animation.pause();
    animation.currentTime = 0.85 * Number(animation.effect?.getComputedTiming().duration);
    // The large card in Normal and a Team duel, or in a Mega draft the face from the open cards.
    const card = this.querySelector('article') ?? this.firstElementChild!;
    const box = card.getBoundingClientRect();
    const middle = [box.x + box.width / 2, box.y + box.height / 2] as const;
    const name = this.getAttribute('data-name')!;
    const distanceTo = (target: Element) => {
      const { x, y, width, height } = target.getBoundingClientRect();
      return Math.hypot(x + width / 2 - middle[0], y + height / 2 - middle[1]);
    };
    const target = [...document.querySelectorAll('[data-landing]')].sort((a, b) => distanceTo(a) - distanceTo(b))[0]!;
    const news = [...document.querySelectorAll('[role=status]')].map((status) => status.textContent).join(' ');
    const goal = target.getBoundingClientRect();
    // The card lands tilted by 2.5 degrees, which makes its outer box up to 4.4% larger.
    const [aside, above] = [Math.max(1, 0.025 * goal.width), Math.max(1, 0.025 * goal.height)];
    page.landings.push({
      name,
      target: target.textContent!,
      missBy: distanceTo(target),
      widthOff: Math.abs(box.width - goal.width),
      fits: box.left >= goal.left - aside && box.right <= goal.right + aside && box.top >= goal.top - above && box.bottom <= goal.bottom + above,
      news,
    });
    animation.currentTime = 0;
    animation.play();
    return animation;
  };
}

/** What watchFlights saw on this page since it opened. */
export const readFlights = (page: Page) =>
  page.evaluate(() => {
    const { landings, flights, arrivals, deals } = window as unknown as Watched;
    return { landings, flights, arrivals, deals };
  });

// --- What the server sent ------------------------------------------------------

/** Keys that only the server may know. The server's own tests also check every number. */
const privateKeys = [
  ...['rating', 'ratings', 'ratingVersion', 'weight', 'weights', 'tokenHash', 'deck', 'recentlyDealt'],
  // A Mega draft's clock and its order of play stay on the server too.
  ...['lookEndsAt', 'order'],
  // Who voted for whom, during the vote and after it.
  ...['ballots', 'voterId', 'choiceId'],
  // What "Luck or skill?" is worked out from: the best possible score, and how strong cards are.
  ...['best', 'exact', 'total', 'strength', 'strengths'],
];
/** Nothing that says who won may arrive while the vote is open. */
const resultKeys = ['score', 'rank', 'winnerIds', 'bestAttribute', 'weakestAttribute', 'counts', 'verdict', 'luckOrSkill', 'placing', 'luck'];

/**
 * An account's rank, such as "rookie", or null for a guest. It stands by a player's name all
 * the time and says nothing about the match. The place in the results is a number.
 */
const isAccountRank = (value: unknown): boolean => value === null || rankKeySchema.safeParse(value).success;

/** Keeps every message that the page gets from the server, also after a reload. Call it before the page opens. */
export function recordMessages(page: Page, received: string[]): void {
  page.on('websocket', (socket) => socket.on('framereceived', ({ payload }) => void received.push(String(payload))));
}

/** Socket.IO puts a number before the JSON: 42 for an event, 43 and an ID for a reply. */
export function readMessages(received: string[]): { kind: 'event' | 'reply'; content: unknown[] }[] {
  return received.flatMap((message) => {
    const [, type, json] = /^4(\d)\d*(.*)$/s.exec(message) ?? [];
    if (!json || (type !== '2' && type !== '3')) return [];
    return [{ kind: type === '2' ? 'event' : 'reply', content: JSON.parse(json) as unknown[] }];
  });
}

/** No message to the browser holds a key that only the server may know, or says who won while the vote is open. */
export function checkNoPrivateKeys(received: string[], fewest = 100): void {
  assert.ok(received.length >= fewest, `only ${received.length} messages`);
  const found = new Set<string>();
  /** `parent` is the key whose value this is in. The items of a list have the list's own. */
  const walk = (value: unknown, keys: string[], parent = ''): void => {
    if (Array.isArray(value)) value.forEach((item) => walk(item, keys, parent));
    else if (value && typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) {
        if (keys.includes(key) && !(key === 'rank' && parent === 'players' && isAccountRank(inner))) found.add(key);
        walk(inner, keys, key);
      }
    }
  };
  for (const { content } of readMessages(received)) {
    walk(content, privateKeys);
    const states = content.filter((item): item is { status: string; results: unknown } => (item as { status?: unknown })?.status !== undefined);
    for (const state of states.filter(({ status }) => status === 'voting')) {
      assert.equal(state.results, null, 'LEAK CHECK: results while the vote is open');
      walk(state, resultKeys);
    }
    // The Clash shows its rounds one at a time, and the results only once it is over.
    for (const state of states.filter(({ status }) => status === 'clash')) {
      assert.equal(state.results, null, 'LEAK CHECK: results during the Clash');
      walk(state, [...resultKeys, 'roundsWon', 'rounds']);
    }
  }
  assert.deepEqual([...found], [], 'LEAK CHECK: the browser got a private key, or a result while the vote or the Clash was open');
}

export async function noSidewaysScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.ok((widths[0] ?? 0) <= (widths[1] ?? 0), `the page is ${widths[0]}px wide on a screen of ${widths[1]}px`);
}
