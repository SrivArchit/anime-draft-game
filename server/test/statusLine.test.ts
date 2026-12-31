// The status line of npm run dev:phone, and the connection checks it reads. It holds numbers
// only: never a name, a room code or an address.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MatchSaver } from '../src/rooms/matchSaver.ts';
import { describeStatus, startStatusLine } from '../src/statusLine.ts';
import { codeOf, done, makeRoom } from './sockets/players.ts';
import { socketTest } from './sockets/socketTest.ts';

const at = (time: string) => new Date(`2026-12-26T${time}`).getTime();
const gigabyte = 1024 ** 3;

test('the status line: each player, the server delay, the last save and the free memory', () => {
  const save = { tookMs: 420, endedAt: at('14:04:48'), ok: true };
  assert.equal(
    describeStatus({ checks: [310, null, 48, 52], delay: { averageMs: 8.6, worstMs: 15.9 }, saves: { last: save, failed: 0 }, freeBytes: 5.24 * gigabyte, now: at('14:05:00') }),
    '14:05 | Players: 48, 52, 310, ? ms | Server delay: 9 ms, worst 16 ms | Last save: 0.4 s, 12 s ago | Free memory: 5.2 GB',
  );
  const failed = { tookMs: 5_000, endedAt: at('14:04:57'), ok: false };
  assert.equal(
    describeStatus({ checks: [], delay: { averageMs: 0, worstMs: 0 }, saves: { last: failed, failed: 6 }, freeBytes: 0.8 * gigabyte, now: at('14:05:00') }),
    '14:05 | Players: none | Server delay: 0 ms, worst 0 ms | Last save: failed after 5.0 s, 3 s ago, 6 failed this minute | Free memory: 819 MB',
  );
  assert.match(describeStatus({ checks: [], delay: { averageMs: 1, worstMs: 2 }, saves: { last: null, failed: 0 }, freeBytes: gigabyte, now: at('09:00:00') }), /Last save: none yet/);
});

const quietSaver = { takeReport: () => ({ last: null, failed: 0 }) } as unknown as MatchSaver;

socketTest('a page checks its connection with or without a room, and the status line counts only players in a room', async (world) => {
  const { host, guests, roomCode } = await makeRoom(world, 'Archit', 'Rin');
  const outsider = await world.connect();
  assert.deepEqual(await host.client.ask('check_connection', { lastMs: null }), done);
  assert.deepEqual(await host.client.ask('check_connection', { lastMs: 48 }), done);
  assert.deepEqual(await outsider.ask('check_connection', { lastMs: 7 }), done, 'a page with no room may check too');
  for (const bad of [{}, { lastMs: -1 }, { lastMs: 1.5 }, { lastMs: '48' }, { lastMs: 48, name: 'Archit' }]) {
    assert.equal(codeOf(await outsider.ask('check_connection', bad)), 'INVALID_PAYLOAD');
  }

  const lines: string[] = [];
  const stop = startStatusLine({ io: world.server.io, saver: quietSaver, everyMs: 40, print: (line) => void lines.push(line) });
  await new Promise((resolve) => setTimeout(resolve, 100));
  stop();
  assert.ok(lines.length >= 1);
  const [line = ''] = lines;
  // Rin hasn't checked yet, and the page with no room isn't a player.
  assert.match(line, /\| Players: 48, \? ms \|/);
  for (const secret of ['Archit', 'Rin', roomCode, host.session.playerId, guests[0]?.session.playerId ?? '', '127.0.0.1', '::1']) {
    assert.ok(!line.includes(secret), `the status line holds ${secret}`);
  }
});
