import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readHost, SetupError } from '../src/config/env.ts';
import { startServer } from '../src/startServer.ts';
import { makeFileDatabase } from './restart/fileDatabase.ts';

test('the server takes connections only from this computer, unless HOST says otherwise', () => {
  const before = process.env.HOST;
  try {
    delete process.env.HOST;
    assert.equal(readHost(), '127.0.0.1');
    for (const host of ['0.0.0.0', '::', '192.168.1.5']) {
      process.env.HOST = host;
      assert.equal(readHost(), host);
    }
    // A name could be turned into another address than the one that was meant.
    for (const host of ['localhost', 'everyone', '127.0.0.1:4000']) {
      process.env.HOST = host;
      assert.throws(() => readHost(), SetupError);
    }
  } finally {
    if (before === undefined) delete process.env.HOST;
    else process.env.HOST = before;
  }
});

test('the server listens on its own address and no other', async (t) => {
  const database = makeFileDatabase(join(tmpdir(), 'anime-draft-no-matches'));
  const { port, shutDown } = await startServer({ host: '127.0.0.1', port: 0, database, trustedProxies: null });
  t.after(shutDown);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200);
  // A server that takes every address also answers on this one.
  await assert.rejects(fetch(`http://[::1]:${port}/api/health`));
});
