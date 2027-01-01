import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import { createApp } from '../src/http/app.ts';

const script = 'console.log("the game");'.repeat(100);
const sound = 'not really a sound';
const soundVersion = createHash('sha256').update(sound).digest('hex').slice(0, 10);

type Answer = { status: number; headers: IncomingHttpHeaders; body: Buffer };

/** Asks for exactly this path. fetch() would tidy up the dots in it first. */
async function startPage(t: TestContext, isBuilt = true, siteAddress: string | null = null, page = '<title>The page</title>') {
  const outside = mkdtempSync(join(tmpdir(), 'anime-draft-page-'));
  const folder = join(outside, 'dist');
  for (const part of ['assets', 'sounds']) mkdirSync(join(folder, part), { recursive: true });
  writeFileSync(join(outside, '.env'), 'SECRET=1');
  if (isBuilt) writeFileSync(join(folder, 'index.html'), page);
  writeFileSync(join(folder, 'link-preview.jpg'), 'a picture');
  writeFileSync(join(folder, 'assets/index-abc.js'), script);
  writeFileSync(join(folder, 'assets/index-abc.js.br'), brotliCompressSync(script));
  writeFileSync(join(folder, 'assets/index-abc.js.gz'), gzipSync(script));
  writeFileSync(join(folder, 'assets/font.woff2'), 'a font');
  writeFileSync(join(folder, 'sounds/pick.mp3'), sound);
  const catalogue = { characters: [], categories: [] };
  const server = createServer(createApp({ catalogue, isDatabaseConnected: () => true, pageFolder: folder, siteAddress }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.close();
    rmSync(outside, { recursive: true, force: true });
  });
  const { port } = server.address() as AddressInfo;
  return (path: string, headers: Record<string, string> = {}, method = 'GET') =>
    new Promise<Answer>((resolve, reject) => {
      const asking = request({ host: '127.0.0.1', port, path, method, headers }, (answer) => {
        const parts: Buffer[] = [];
        answer.on('data', (part: Buffer) => parts.push(part));
        answer.on('end', () => resolve({ status: answer.statusCode ?? 0, headers: answer.headers, body: Buffer.concat(parts) }));
      });
      asking.on('error', reject).end();
    });
}

test('the page’s own addresses get index.html, which browsers never keep', async (t) => {
  const ask = await startPage(t);
  for (const path of ['/', '/?from=whatsapp', '/room/K7MPQ2', '/room/k7mpq2/', '/profile', '/daily', '/tower', '/privacy']) {
    const { status, headers, body } = await ask(path);
    assert.deepEqual([status, body.toString(), headers['cache-control']], [200, '<title>The page</title>', 'no-store'], path);
  }
});

test('every other address is a 404, and nothing outside the folder ever comes', async (t) => {
  const ask = await startPage(t);
  const paths = [
    ...['/index.html', '/room', '/room/TOOLONG', '/room/K7MPQ2/more', '/profile/x', '/admin', '/assets', '/assets/', '/assets/old-123.js', '/assets/index-abc.js.br'],
    ...['/../.env', '/assets/../../.env', '/..%2f.env', '/%2e%2e/.env', '/assets/..%5c..%5c.env', '/.env', '/__proto__', '/constructor', '/%'],
  ];
  for (const path of paths) {
    const { status, headers, body } = await ask(path);
    assert.equal(status, 404, path);
    assert.ok(!body.includes('SECRET'), path);
    assert.equal(headers['cache-control'], 'no-store', path);
  }
  assert.equal((await ask('/', {}, 'POST')).status, 404);
  const { status, headers } = await ask('/api/nothing');
  assert.deepEqual([status, headers['content-type']], [404, 'application/json; charset=utf-8']);
});

test('files with a fingerprint are kept for a year, and come compressed for browsers that can read it', async (t) => {
  const ask = await startPage(t);
  const read = async (accepts: string) => ask('/assets/index-abc.js', { 'accept-encoding': accepts });
  const [br, gzip, plain] = [await read('gzip, deflate, br, zstd'), await read('gzip'), await read('br;q=0')];
  assert.deepEqual([br, gzip, plain].map(({ headers }) => headers['content-encoding']), ['br', 'gzip', undefined]);
  assert.deepEqual([brotliDecompressSync(br.body), gunzipSync(gzip.body), plain.body].map(String), [script, script, script]);
  for (const { headers } of [br, gzip, plain]) {
    assert.match(headers['content-type'] ?? '', /^text\/javascript/);
    assert.equal(headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(headers.vary, 'Accept-Encoding');
  }
  assert.equal((await ask('/assets/font.woff2')).headers['content-type'], 'font/woff2');
});

test('a sound is kept for a year only under the fingerprint of the file that is there', async (t) => {
  const ask = await startPage(t);
  const keeps = async (path: string) => (await ask(path)).headers['cache-control'];
  assert.match((await keeps(`/sounds/pick.mp3?v=${soundVersion}`)) ?? '', /immutable/);
  // During an update, a new page can ask an old server.
  assert.equal(await keeps('/sounds/pick.mp3?v=0123456789'), 'no-cache');
  assert.equal(await keeps('/sounds/pick.mp3'), 'no-cache');
});

test('the page comes with its security headers, also a missing one', async (t) => {
  const ask = await startPage(t);
  for (const path of ['/', '/room/K7MPQ2', '/nothing']) {
    const { headers } = await ask(path, { host: 'game.example' });
    const policy = Object.fromEntries((headers['content-security-policy'] as string).split('; ').map((part) => [part.split(' ')[0], part.split(' ').slice(1).join(' ')]));
    assert.equal(policy['script-src'], "'self' https://accounts.google.com/gsi/client");
    assert.equal(policy['frame-src'], 'https://accounts.google.com/gsi/');
    assert.equal(policy['connect-src'], "'self' https://accounts.google.com/gsi/");
    assert.equal(policy['frame-ancestors'], "'none'");
    assert.equal(policy['img-src'], "'self' https: data:", 'without data:, Google’s button has a white square for a logo');
    assert.equal(headers['cross-origin-opener-policy'], 'same-origin-allow-popups');
    assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin');
    assert.equal(headers['x-content-type-options'], 'nosniff');
  }
  assert.equal((await ask('/', { host: 'localhost:4000' })).headers['referrer-policy'], 'no-referrer-when-downgrade');
});

test('a shared link gets its picture with the full address, and only when the site has one', async (t) => {
  const page = '<html><head><title>The page</title></head><body></body></html>';
  const ask = await startPage(t, true, 'https://game.example', page);
  const tag = (text: string) => /property="og:image" content="([^"]+)"/.exec(text)?.[1] ?? '';
  // The picture is the same for every page. A room's code is not repeated in it.
  for (const path of ['/', '/room/K7MPQ2']) {
    const text = (await ask(path)).body.toString();
    assert.match(tag(text), /^https:\/\/game\.example\/link-preview\.jpg\?v=[0-9a-f]{10}$/);
    assert.ok(!text.includes('K7MPQ2') && !text.includes('og:url'), 'an app may open og:url instead of the link');
    assert.match(text, /<\/head><body>/);
  }
  const { pathname, search } = new URL(tag((await ask('/')).body.toString()));
  const { status, headers } = await ask(pathname + search);
  assert.deepEqual([status, headers['content-type']], [200, 'image/jpeg']);
  assert.match(headers['cache-control'] ?? '', /immutable/);

  const without = await startPage(t, true, null, page);
  assert.equal((await without('/')).body.toString(), page);
});

test('the real preview is small enough for WhatsApp, and the page names its icons', () => {
  const client = new URL('../../client/', import.meta.url);
  const picture = readFileSync(new URL('public/link-preview.jpg', client));
  assert.ok(picture.length < 300_000, `${picture.length} bytes`);
  // A JPEG says its own size: after the mark FF C0 come 3 bytes, then the height and the width.
  const start = picture.indexOf(Buffer.from([0xff, 0xc0]));
  assert.deepEqual([picture.readUInt16BE(start + 7), picture.readUInt16BE(start + 5)], [1200, 630]);
  const page = readFileSync(new URL('index.html', client), 'utf8');
  for (const [, name = ''] of page.matchAll(/href="\/(icon[^"]*)"/g)) assert.ok(readFileSync(new URL(`public/${name}`, client)).length > 0);
  assert.match(page, /og:title/);
  assert.match(page, /og:description/);
});

test('without a build there is only /api, as with npm run dev', async (t) => {
  const ask = await startPage(t, false);
  for (const path of ['/', '/assets/index-abc.js']) {
    const { status, headers } = await ask(path);
    assert.deepEqual([status, headers['content-security-policy']?.includes('gsi')], [404, headers['content-security-policy'] ? false : undefined], path);
  }
  assert.equal((await ask('/api/config')).status, 200);
});
