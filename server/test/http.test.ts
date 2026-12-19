import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/http/app.ts';
import { buildCatalogue } from '../src/persistence/characterCatalogue.ts';

const catalogue = buildCatalogue([
  {
    slug: 'death-note-light-yagami',
    name: 'Light Yagami',
    title: 'The Tester',
    anime: 'Death Note',
    imageUrl: 'https://example.com/light.png',
    ratings: { strength: 32, iq: 99 },
    ratingVersion: 1,
  },
]);

async function startApp(t: TestContext, databaseConnected: boolean) {
  const server = createServer(createApp({ catalogue, isDatabaseConnected: () => databaseConnected }));
  await new Promise<void>((resolve) => server.listen(0, resolve));
  t.after(() => server.close());
  return `http://localhost:${(server.address() as AddressInfo).port}`;
}

test('GET /api/config never contains ratings or weights', async (t) => {
  const response = await fetch(`${await startApp(t, true)}/api/config`);
  const body = await response.text();
  assert.equal(response.status, 200);
  assert.match(body, /"battleIq"/);
  assert.doesNotMatch(body, /rating|weight/i);
});

test('GET /api/health reports a lost database', async (t) => {
  const response = await fetch(`${await startApp(t, false)}/api/health`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: 'degraded', database: 'disconnected', characters: 1 });
});

test('unknown endpoints return a JSON error', async (t) => {
  const response = await fetch(`${await startApp(t, true)}/api/characters`);
  assert.equal(response.status, 404);
  assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'NOT_FOUND');
});
