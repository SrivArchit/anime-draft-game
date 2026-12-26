// Every error code and every ending, as the page shows it. A stand-in for the
// server answers with each one in turn, because some can't happen by clicking.

import { errorCodeSchema, sessionEndedSchema } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { Server } from 'socket.io';
import { errorMessages } from '../../server/src/sockets/outgoing.ts';
import { button, heading, sees, startChrome, startPage } from './browser.ts';

let nextCode: keyof typeof errorMessages | null = null;
let nextEnding = '';
const http = createServer((_request, response) => response.writeHead(503).end());
const io = new Server(http);
io.on('connection', (socket) => {
  if (socket.handshake.auth.token) socket.emit('session_ended', { reason: nextEnding });
  // A quick answer, so the page never says "Slow connection".
  socket.on('check_connection', (_payload, reply) => reply({ ok: true, data: {} }));
  socket.on('create_room', (_payload, reply) => {
    if (nextCode) reply({ ok: false, error: { code: nextCode, message: errorMessages[nextCode] } });
  });
});
await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
after(() => io.close());

const pagePort = await startPage((http.address() as AddressInfo).port);
const { openWindow } = await startChrome();
const home = `http://localhost:${pagePort}`;
const limit = { timeout: 60_000 };

test('every error code shows its text, and no answer has a text too', limit, async () => {
  const page = await (await openWindow()).newPage();
  await page.goto(home);
  await page.getByLabel('Your name').fill('Archit');

  for (const code of errorCodeSchema.options) {
    nextCode = code;
    await button(page, 'Create room').click();
    // This one shows nothing. In a match, the new state already shows the server's pick.
    if (code === 'TURN_ENDED') continue;
    await sees(page, errorMessages[code]);
    assert.ok(errorMessages[code].length > 10);
  }

  nextCode = null;
  await button(page, 'Create room').click();
  await sees(page, "The server didn’t answer. Try again.");
  await page.close();
});

test('every ending has its own text, and a way back to the start', limit, async () => {
  const window = await openWindow();
  const session = { roomCode: 'K7MPQ2', playerId: 'p_aaaaaaaaaa', token: 'a'.repeat(43) };
  const texts = new Set<string>();
  const { reason: reasons } = sessionEndedSchema.shape;

  for (const reason of reasons.options) {
    nextEnding = reason;
    const page = await window.newPage();
    await page.goto(home);
    await page.evaluate((saved) => sessionStorage.setItem('anime-draft-session', saved), JSON.stringify(session));
    await page.reload();
    await heading(page, "You’re no longer in this room").waitFor();
    texts.add(await page.getByRole('main').innerText());
    assert.equal(await page.evaluate(() => sessionStorage.length), 0, 'the session must be deleted');
    await button(page, 'Back to start').click();
    await heading(page, 'Anime Attribute Draft').waitFor();
    await page.close();
  }
  assert.equal(texts.size, reasons.options.length, 'each reason has its own text');
  assert.ok([...texts].some((text) => text.includes("We couldn’t find your seat. The room may have closed.")));
});
