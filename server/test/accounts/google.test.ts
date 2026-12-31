// Google's real library with a key of our own in place of Google's.

import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { createGoogleCheck } from '../../src/accounts/google.ts';
import { GoogleUnreachableError } from '../../src/accounts/googleCheck.ts';

const clientId = 'made-up.apps.googleusercontent.com';
const makeKey = () => generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const google = makeKey();
const stranger = makeKey();

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
function makeToken(changes: object = {}, { key = google.privateKey, kid = 'k1', alg = 'RS256' } = {}): string {
  const now = Math.floor(Date.now() / 1_000);
  const claims = { iss: 'https://accounts.google.com', aud: clientId, sub: '1029384756', email: 'someone@example.com', iat: now, exp: now + 3_600, ...changes };
  const text = `${encode({ alg, kid, typ: 'JWT' })}.${encode(claims)}`;
  return `${text}.${createSign('RSA-SHA256').update(text).sign(key, 'base64url')}`;
}

const check = createGoogleCheck(clientId, async () => ({ k1: google.publicKey }));

test('a real token gives only the account ID', async () => {
  assert.equal(await check(makeToken()), '1029384756');
});

test('every other token is refused', async () => {
  const hour = 3_600;
  const now = Math.floor(Date.now() / 1_000);
  const [head, body, signature] = makeToken().split('.') as [string, string, string];
  const otherBody = encode({ ...(JSON.parse(Buffer.from(body, 'base64url').toString()) as object), sub: '666' });
  const wrong = {
    'for another app': makeToken({ aud: 'other.apps.googleusercontent.com' }),
    'made by someone else': makeToken({ iss: 'https://evil.example' }),
    expired: makeToken({ iat: now - 2 * hour, exp: now - hour }),
    'from the future': makeToken({ iat: now + hour, exp: now + 2 * hour }),
    'signed with another key': makeToken({}, { key: stranger.privateKey }),
    'with an unknown key': makeToken({}, { kid: 'k2' }),
    'with a changed account': `${head}.${otherBody}.${signature}`,
    'with no signature': `${encode({ alg: 'none', kid: 'k1' })}.${body}.`,
    'without an account': makeToken({ sub: undefined }),
    'not a token': 'hello',
    'a prototype name as its key': makeToken({}, { kid: '__proto__' }),
  };
  for (const [name, token] of Object.entries(wrong)) assert.equal(await check(token), null, name);
});

test('when Google can’t be reached, the token isn’t called wrong, and nothing of it is in the error', async () => {
  const offline = createGoogleCheck(clientId, async () => Promise.reject(new Error('no network')));
  await assert.rejects(offline(makeToken()), (error) => error instanceof GoogleUnreachableError && !String(error.stack).includes('someone@example.com'));
});
