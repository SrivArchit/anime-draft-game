// npm run dev:phone, as people far away see it: the built page, opened through a tunnel.
// The tunnel's program runs on this computer, so everyone seems to connect from here.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';
import { io } from 'socket.io-client';
import { limits } from '../../server/src/config/game.ts';
import {
  button,
  findActive,
  heading,
  pickSection,
  startChrome,
  startGameServer,
  startPage,
  startPhonePage,
  tunnelHost,
  waitForPicks,
} from './browser.ts';

const game = await startGameServer({ isPhoneMode: true });
const gamePort = await game.start();
const devPort = await startPage(gamePort); // npm run dev
const port = await startPhonePage(gamePort);
const { openWindow, problems } = await startChrome();
const limit = { timeout: 60_000 };
// Two addresses that belong to nobody.
const [rinsAddress, kaisAddress] = ['198.51.100.7', '203.0.113.9'];

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

/** A player somewhere else. Cloudflare puts their real address into this header. */
async function openFrom(address: string): Promise<Page> {
  const window = await openWindow();
  await window.setExtraHTTPHeaders({ 'x-forwarded-for': address });
  return window.newPage();
}

/** Asks for exactly this path. fetch() would tidy up the dots in it first. */
function ask(path: string, { host = tunnelHost, at = port } = {}): Promise<{ status?: number; body: string }> {
  return new Promise((resolve, reject) => {
    const asking = request({ host: '127.0.0.1', port: at, path, headers: { host } }, (answer) => {
      let body = '';
      answer.setEncoding('utf8').on('data', (text: string) => void (body += text));
      answer.on('end', () => resolve({ status: answer.statusCode, body }));
    });
    asking.on('error', reject).end();
  });
}

test('two players far apart play through one address, which is also in the invite link', limit, async () => {
  const [rin, kai] = [await openFrom(rinsAddress), await openFrom(kaisAddress)];
  const asked = new Set<string>();
  const sockets = new Set<string>();
  for (const page of [rin, kai]) {
    page.on('request', (sent) => void asked.add(new URL(sent.url()).host));
    page.on('websocket', (socket) => void sockets.add(socket.url().split('?')[0] ?? ''));
  }

  await rin.goto(`http://${tunnelHost}:${port}`);
  await rin.getByLabel('Your name').fill('Rin');
  await button(rin, 'Create room').click();
  await heading(rin, 'Lobby').waitFor();
  assert.equal(await rin.getByText('only works on this computer').count(), 0);
  await button(rin, 'Copy invite link').click(); // blocked on plain http, so the page shows the link
  const link = await rin.getByLabel('Invite link').inputValue();
  assert.match(link, new RegExp(`^http://${tunnelHost}:${port}/room/[A-Z0-9]{6}$`));

  await kai.goto(link);
  await kai.getByLabel('Your name').fill('Kai');
  await button(kai, 'Join room').click();
  await heading(kai, 'Lobby').waitFor();
  await button(rin, 'Start match').click();
  for (const picks of [1, 2]) {
    const active = await findActive([rin, kai]);
    await pickSection(active).getByRole('button').last().click();
    await waitForPicks([rin, kai], picks);
  }

  // Nothing on the page needs this computer, and there is no live-reload.
  assert.deepEqual([...asked].sort(), ['example.com', `${tunnelHost}:${port}`]); // the first has the pictures
  assert.deepEqual([...sockets], [`ws://${tunnelHost}:${port}/socket.io/`]);
});

test('a player who uses up their join attempts blocks nobody else', limit, async () => {
  /** Tries to join a room that doesn't exist, and returns the server's answers. */
  async function tryToJoin(address: string, times = 1, more = {}): Promise<string[]> {
    const options = { forceNew: true, reconnection: false, extraHeaders: { 'x-forwarded-for': address }, ...more };
    const socket = io(`http://127.0.0.1:${port}`, options);
    const codes: string[] = [];
    for (let tries = 0; tries < times; tries += 1) {
      const reply = await socket.timeout(5_000).emitWithAck('join_room', { roomCode: 'ZZZZZZ', username: 'Guest' });
      codes.push(reply.error.code);
    }
    socket.disconnect();
    return codes;
  }

  const some = 5; // a connection may send only 10 events a second
  async function useUp(address: string, more = {}): Promise<void> {
    for (let tries = 0; tries < limits.joinsPerAddress.max; tries += some) {
      assert.deepEqual(await tryToJoin(address, some, more), Array(some).fill('ROOM_NOT_FOUND'));
    }
    assert.deepEqual(await tryToJoin(address, 1, more), ['RATE_LIMITED']);
  }
  await useUp(rinsAddress);
  assert.deepEqual(await tryToJoin(`192.0.2.1, ${rinsAddress}`), ['RATE_LIMITED'], 'a made-up address in front of the real one');
  // A phone on the same Wi-Fi needs no tunnel, and pretends to be Kai. Vite passes on where it
  // really is. 127.0.0.2 stands in for it, because only 127.0.0.1 and ::1 are trusted.
  // Socket.IO uses localAddress only for web sockets.
  await useUp(kaisAddress, { localAddress: '127.0.0.2', transports: ['websocket'] });
  assert.deepEqual(await tryToJoin(kaisAddress), ['ROOM_NOT_FOUND']);
});

test("nobody can read the project's files through the page", limit, async () => {
  const project = fileURLToPath(new URL('../..', import.meta.url)).replaceAll('\\', '/');
  // The sample stands in for the sheet with the real ratings, which is not in git.
  for (const file of ['server/data/characters.sample.csv', 'server/src/config/game.ts', '.env.example', 'client/src/main.tsx']) {
    const start = (await readFile(project + file, 'utf8')).slice(0, 40);
    const encoded = file.replaceAll('/', '%5c');
    for (const path of [`/@fs/${project}${file}`, `/@fs/${project}${file}?raw`, `/${file}`, `/../../${file}`, `/..%2f..%2f${file}`, `/..%5c..%5c${encoded}`]) {
      const { body } = await ask(path);
      assert.ok(!body.includes(start), `${path} gives away the file`);
    }
  }
});

test("only the phone mode opens under a tunnel's name", limit, async () => {
  assert.equal((await ask('/')).status, 200);
  assert.equal((await ask('/', { host: 'someone.example' })).status, 403);
  // npm run dev hands out the project's files, so it must never open for a stranger.
  assert.equal((await ask('/', { at: devPort })).status, 403);
});
