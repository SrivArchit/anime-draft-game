import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/http/app.ts';
import { limits } from '../src/config/game.ts';
import { buildCatalogue } from '../src/persistence/characterCatalogue.ts';
import { readProxyList } from '../src/sockets/clientAddress.ts';
import { createAddressLimiter } from '../src/sockets/rateLimiter.ts';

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

async function startApp(t: TestContext, databaseConnected: boolean, characters = catalogue) {
  const server = createServer(createApp({ catalogue: characters, isDatabaseConnected: () => databaseConnected }));
  await new Promise<void>((resolve) => server.listen(0, resolve));
  t.after(() => server.close());
  return `http://localhost:${(server.address() as AddressInfo).port}`;
}

test('one address may ask for the three public addresses 300 times a minute, all together', async (t) => {
  let now = 0;
  const requests = { limiter: createAddressLimiter(limits.requestsPerAddress, () => now), trustedProxies: readProxyList('127.0.0.1, ::1') };
  const server = createServer(createApp({ catalogue, isDatabaseConnected: () => true, requests }));
  await new Promise<void>((resolve) => server.listen(0, resolve));
  t.after(() => server.close());
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  const ask = async (path: string, address = '203.0.113.5') => {
    const response = await fetch(url + path, { headers: { 'X-Forwarded-For': address } });
    return { status: response.status, body: await response.text() };
  };
  const paths = ['/api/health', '/api/config', '/api/showcase'];
  for (let round = 0; round < 100; round += 1) {
    const answers = await Promise.all(paths.map((path) => ask(path)));
    assert.deepEqual(answers.map(({ status }) => status), [200, 200, 200]);
  }
  for (const path of paths) {
    const { status, body } = await ask(path);
    assert.equal(status, 429);
    assert.match(body, /"RATE_LIMITED"/);
    assert.equal((await ask(path, '203.0.113.6')).status, 200, 'another address has its own count');
  }
  assert.equal((await ask('/api/nothing')).status, 404, 'only those three count');
  now += limits.requestsPerAddress.perMs;
  assert.equal((await ask('/api/config')).status, 200);
});

test('GET /api/config never contains ratings or weights', async (t) => {
  const response = await fetch(`${await startApp(t, true)}/api/config`);
  const body = await response.text();
  assert.equal(response.status, 200);
  assert.match(body, /"battleIq"/);
  assert.doesNotMatch(body, /rating|weight/i);
});

test('GET /api/showcase returns 12 random characters, and only what the landing page shows', async (t) => {
  const light = catalogue.characters[0]!;
  const many = buildCatalogue(Array.from({ length: 60 }, (_, index) => ({ ...light, slug: `light-${index}`, name: `Light ${index}` })));
  const url = `${await startApp(t, true, many)}/api/showcase`;

  const orders = [];
  for (let visit = 0; visit < 2; visit += 1) {
    const response = await fetch(url);
    const body = await response.text();
    assert.equal(response.status, 200);
    assert.doesNotMatch(body, /rating|weight|title|tester|strength/i);
    const { characters } = JSON.parse(body) as { characters: { characterId: string }[] };
    for (const character of characters) {
      assert.deepEqual(Object.keys(character).sort(), ['anime', 'characterId', 'imageUrl', 'name']);
    }
    const ids = characters.map(({ characterId }) => characterId);
    assert.equal(new Set(ids).size, 12);
    orders.push(ids);
  }
  // The same 12 out of 60 in the same order would be a chance of one in 10 to the power of 21.
  assert.notDeepEqual(orders[0], orders[1]);
});

test('GET /api/showcase never returns a hidden character', async (t) => {
  const light = catalogue.characters[0]!;
  const some = buildCatalogue(
    Array.from({ length: 12 }, (_, index) => ({ ...light, slug: `light-${index}`, name: `Light ${index}`, isHidden: index < 5 })),
  );
  assert.equal(some.characters.length, 12, 'matches still use them');
  const response = await fetch(`${await startApp(t, true, some)}/api/showcase`);
  const { characters } = (await response.json()) as { characters: { characterId: string }[] };
  assert.deepEqual(characters.map(({ characterId }) => characterId).sort(), [5, 6, 7, 8, 9, 10, 11].map((index) => `light-${index}`).sort());
});

test('GET /api/showcase?categories= has only the anime that the lobby ticked', async (t) => {
  const light = catalogue.characters[0]!;
  const make = (anime: string, count: number, hidden = 0) =>
    Array.from({ length: count }, (_, index) => ({
      ...light,
      slug: `${anime.toLowerCase()}-${index}`,
      name: `${anime} ${index}`,
      anime,
      isHidden: index < hidden,
    }));
  // Monster has too few characters for its own button, so it is in Special Mentions.
  const many = buildCatalogue([...make('Naruto', 12, 2), ...make('Bleach', 12), ...make('Monster', 3)]);
  const base = await startApp(t, true, many);
  const idsFor = async (query: string) => {
    const response = await fetch(`${base}/api/showcase${query}`);
    assert.equal(response.status, 200);
    const { characters } = (await response.json()) as { characters: { characterId: string }[] };
    return characters.map(({ characterId }) => characterId).sort();
  };
  const naruto = Array.from({ length: 10 }, (_, index) => `naruto-${index + 2}`).sort(); // without the 2 hidden

  assert.deepEqual(await idsFor('?categories=naruto'), naruto);
  assert.deepEqual(await idsFor('?categories=special-mentions'), ['monster-0', 'monster-1', 'monster-2']);
  const both = await idsFor('?categories=naruto,special-mentions');
  assert.equal(both.length, 12);
  assert.ok(both.every((id) => naruto.includes(id) || id.startsWith('monster-')), 'no Bleach, no hidden');
  assert.deepEqual(await idsFor('?categories=naruto,no-such-anime'), naruto, 'an unknown key is ignored');

  // A list that can't be read gives nobody, never every anime.
  for (const broken of ['?categories=', '?categories=,', '?categories=naruto&categories=bleach', `?categories=${'a'.repeat(2_001)}`]) {
    assert.deepEqual(await idsFor(broken), [], broken.slice(0, 40));
  }
  assert.equal((await idsFor('')).length, 12, 'without the list, every anime');
});

test('GET /api/showcase returns what there is when the game has few characters', async (t) => {
  const response = await fetch(`${await startApp(t, true)}/api/showcase`);
  assert.deepEqual(await response.json(), {
    characters: [
      {
        characterId: 'death-note-light-yagami',
        name: 'Light Yagami',
        anime: 'Death Note',
        imageUrl: 'https://example.com/light.png',
      },
    ],
  });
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
