import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limits } from '../../src/config/game.ts';
import { startServer } from '../../src/startServer.ts';
import { makeFileDatabase } from './fileDatabase.ts';
import { everyoneLeft, everyoneReturned, firstOf, hasSession, setUp, timeLimit, waitFor } from './restartTest.ts';

const none = { max: Number.MAX_SAFE_INTEGER, perMs: 1 };

test('a hostel of 60 players on one address returns after a restart and can still join', timeLimit, async (t) => {
  const { folder, open, makeMatch } = await setUp(t);
  const database = makeFileDatabase(folder);

  // Opening 20 rooms at once would itself be limited, so only the second server has the real limits.
  const unlimited = { ...limits, eventsPerConnection: none, roomsPerAddress: none, joinsPerAddress: none };
  const first = await startServer({ host: '127.0.0.1', port: 0, database, trustedProxies: null, limits: unlimited });
  const rooms = await Promise.all(Array.from({ length: 20 }, () => makeMatch(first.port, 'Archit', 'Rin', 'Sora')));
  const everyone = rooms.flat();
  assert.equal(everyone.length, 60);
  const versions = everyone.map((page) => page.state().version);
  await first.shutDown();
  await everyoneLeft(everyone);

  const second = await startServer({ host: '127.0.0.1', port: first.port, database, trustedProxies: null });
  t.after(second.shutDown);
  assert.equal(second.matchCount, 20);
  await waitFor('all 60 to return', () =>
    everyone.every((page, index) => hasSession(page) && page.state().version > (versions[index] ?? 0)),
  );
  await everyoneReturned(everyone);

  // Every join attempt is still there: 30 get an answer, and only the next one is blocked.
  const perPage = limits.eventsPerConnection.max;
  const newcomers = [0, 1, 2, 3].map(() => open(second.port));
  const answers: (string | undefined)[] = [];
  for (let tries = 0; tries <= limits.joinsPerAddress.max; tries += 1) {
    const page = newcomers[Math.floor(tries / perPage)];
    assert.ok(page);
    answers.push((await page.ask('join_room', { roomCode: 'ZZZZZZ', username: 'Guest' })).error?.code);
  }
  assert.deepEqual(answers.slice(0, -1), Array(limits.joinsPerAddress.max).fill('ROOM_NOT_FOUND'));
  assert.equal(answers.at(-1), 'RATE_LIMITED');
  assert.ok(firstOf(everyone).socket.connected);
});
