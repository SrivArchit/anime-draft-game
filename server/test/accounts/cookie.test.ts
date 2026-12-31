import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearCookie, readCookie, writeCookie } from '../../src/accounts/cookie.ts';
import { isSafeForPasswords, mayConnect, readOwnPage } from '../../src/accounts/ownPage.ts';
import { readAccounts, readGoogle, SetupError } from '../../src/config/env.ts';

const token = 'a'.repeat(43);

test('the cookie is HttpOnly and Lax, and Secure everywhere except on this computer', () => {
  assert.equal(writeCookie({ token, isSecure: true }, 60_000), `__Host-anime-draft=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=60; Secure`);
  assert.equal(writeCookie({ token, isSecure: false }, 60_000), `anime-draft-local=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=60`);
  assert.match(clearCookie(true), /^__Host-anime-draft=; .*Max-Age=0; Secure$/);
});

test('only a cookie that this server could have set is read', () => {
  const read = (cookie: string, host = 'game.example') => readCookie({ cookie, host })?.token ?? null;
  assert.equal(read(`other=1; __Host-anime-draft=${token}; more=2`), token);
  assert.equal(read(`anime-draft-local=${token}`, 'localhost:5173'), token);
  assert.equal(read(`anime-draft-local=${token}`), null, 'the one without Secure counts only on this computer');
  for (const wrong of ['', 'x', `x__Host-anime-draft=${token}`, `__Host-anime-draft=${token}b`, '__Host-anime-draft=', `__Host-anime-draft="${token}"`]) assert.equal(read(wrong), null);
});

test('the page must have the address that was called', () => {
  const isOwn = (origin: string | undefined, host: string | undefined) => readOwnPage({ ...(origin === undefined ? {} : { origin }), ...(host === undefined ? {} : { host }) }) !== null;
  assert.ok(isOwn('https://game.example', 'game.example'));
  assert.ok(isOwn('https://game.example', 'game.example:443'));
  assert.ok(isOwn('https://made-up-words.trycloudflare.com', 'made-up-words.trycloudflare.com'));
  assert.ok(isOwn('http://localhost:5173', 'localhost:5173'));
  const others = ['https://evil.example', 'https://game.example.evil.example', 'https://evilgame.example', 'https://game.example:8443', 'https://game.example@evil.example', 'https://game.example/', 'null', '', 'game.example', 'file://', 'javascript:alert(1)', 'https://GAME.example.', 'chrome-extension://game.example', undefined];
  for (const origin of others) assert.ok(!isOwn(origin, 'game.example'), String(origin));
  assert.ok(!isOwn('https://game.example', undefined));
  assert.ok(!isOwn('http://localhost:3000', 'localhost:5173'), 'another program on this computer');
});

test('a socket without an Origin is a plain GET from our own page, never a WebSocket', () => {
  assert.ok(mayConnect({ host: 'game.example' }));
  assert.ok(!mayConnect({ host: 'game.example', upgrade: 'websocket' }));
  assert.ok(mayConnect({ host: 'game.example', origin: 'https://game.example', upgrade: 'websocket' }));
  assert.ok(!mayConnect({ host: 'game.example', origin: 'https://evil.example' }));
});

test('no password goes over plain http, except inside this computer', () => {
  for (const safe of ['https://game.example', 'http://localhost:5173', 'http://127.0.0.1:5173']) assert.ok(isSafeForPasswords(new URL(safe)), safe);
  for (const open of ['http://192.168.1.5:5173', 'http://game.example', 'http://localhost.evil.example', 'http://127.evil.example']) assert.ok(!isSafeForPasswords(new URL(open)), open);
});

test('only ACCOUNTS=on turns accounts on, and Google needs its ID', () => {
  const names = ['ACCOUNTS', 'GOOGLE_CLIENT_ID', 'GOOGLE_ADDRESSES'] as const;
  const before = names.map((name) => process.env[name]);
  try {
    for (const name of names) delete process.env[name];
    assert.equal(readAccounts(), false);
    for (const value of ['', 'off', 'yes', 'true', 'ON', '1']) assert.equal(((process.env.ACCOUNTS = value), readAccounts()), false, value);
    process.env.ACCOUNTS = 'on';
    assert.equal(readAccounts(), true);
    assert.equal(readGoogle(), null);
    process.env.GOOGLE_CLIENT_ID = '12-ab.apps.googleusercontent.com';
    process.env.GOOGLE_ADDRESSES = 'http://localhost:5173, https://Game.example/';
    assert.deepEqual(readGoogle(), { clientId: '12-ab.apps.googleusercontent.com', addresses: ['http://localhost:5173', 'https://game.example'] });
    process.env.GOOGLE_ADDRESSES = 'game.example';
    assert.throws(() => readGoogle(), SetupError);
    process.env.GOOGLE_CLIENT_ID = 'a secret by mistake';
    assert.throws(() => readGoogle(), (error) => error instanceof SetupError && !error.message.includes('mistake'));
  } finally {
    names.forEach((name, index) => {
      if (before[index] === undefined) delete process.env[name];
      else process.env[name] = before[index];
    });
  }
});
