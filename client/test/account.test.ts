// Who is signed in, with a stand-in for the server.

import type { Account, AccountErrorCode, PublicConfig } from '@anime-draft/shared';
import { formatRecoveryCode, newPasswordSchema, recoveryCodeSchema } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createAccountStore, noReply, retryMs } from '../src/account/accountStore.ts';
import { checkFilled, checkNewName, checkNewPassword, checkRecoveryCode } from '../src/account/checkAccount.ts';

const rin: Account = {
  ...{ username: 'Rin', picture: null, hasPassword: true, hasGoogle: false },
  level: { level: 1, rank: 'rookie', xp: 20, from: 0, to: 50 },
  title: null,
  titles: [],
  record: [{ mode: 'normal', matches: 1, wins: 0 }],
  tower: { bestFloor: 0, runs: 0 },
};
/** What the server calls its ranks and titles. */
const named: Pick<NonNullable<PublicConfig['accounts']>, 'ranks' | 'titles' | 'daily'> = {
  ranks: [{ key: 'rookie', name: 'Rookie' }],
  titles: [{ key: 'by-a-hair', name: 'By a Hair', how: 'Win by less than 1 point.' }],
  daily: { questions: 5, seconds: 15, xpPerRight: 10, xpForAll: 20 },
};
const archit: Account = { ...rin, username: 'Archit' };
const code = 'K7MPQ2ABW4XYZ9CD';
const key = 'anime-draft-account';

const answerWith = (account: Account | null, recoveryCode: string | null = null) => ({ ok: true, data: { account, recoveryCode } });
const refuseWith = (reason: AccountErrorCode) => ({ ok: false, error: { code: reason, message: `The server says ${reason}.` } });
const nextMoment = () => new Promise((resolve) => setImmediate(resolve));

/** The test plays the server: it answers each request when it wants to. */
function setUp({ saved = null, storage = new Map<string, string>() }: { saved?: Account | null; storage?: Map<string, string> } = {}) {
  if (saved) storage.set(key, JSON.stringify(saved));
  const sent: { path: string; body: unknown; answer: (reply: unknown) => Promise<void>; fail: () => Promise<void> }[] = [];
  let connections = 0;
  const store = createAccountStore({
    storage: {
      getItem: (name) => storage.get(name) ?? null,
      setItem: (name, value) => void storage.set(name, value),
      removeItem: (name) => void storage.delete(name),
    },
    fetch: (async (address: string, options: RequestInit = {}) =>
      new Promise((resolve, reject) => {
        assert.equal(options.method === 'POST', options.body !== undefined);
        sent.push({
          path: address.replace('/api/account', ''),
          body: options.body === undefined ? null : JSON.parse(String(options.body)),
          answer: (reply) => (resolve({ json: async () => reply } as Response), nextMoment() as Promise<void>),
          fail: () => (reject(new TypeError('Failed to fetch')), nextMoment() as Promise<void>),
        });
      })) as typeof fetch,
    onNewCookie: () => void (connections += 1),
  });
  return { store, sent, storage, connections: () => connections };
}

/** A page on a server with accounts, after its first answer. */
async function setUpWith(account: Account | null) {
  const all = setUp();
  all.store.learn({ googleClientId: null, ...named });
  await all.sent[0]!.answer(answerWith(account));
  return all;
}

test('with accounts off, the page asks nothing and forgets what it remembered', () => {
  const { store, sent, storage } = setUp({ saved: rin });
  store.learn(undefined);
  assert.deepEqual([sent.length, storage.size], [0, 0]);
  assert.deepEqual(store.read(), { isOn: false, account: null, isChecked: false, googleClientId: null, recoveryCode: null });
  assert.equal(store.isGuest(), false, 'then every request to the game stays as it always was');
});

test('the last account shows at once, and the server then decides', async () => {
  const { store, sent, storage, connections } = setUp({ saved: rin });
  assert.deepEqual([store.read().isOn, store.read().account, store.read().isChecked], [true, rin, false]);
  store.learn({ googleClientId: 'an-id.apps.googleusercontent.com', ...named });
  assert.equal(store.read().googleClientId, 'an-id.apps.googleusercontent.com');
  assert.equal(store.isGuest(), false, 'nobody knows yet');
  await sent[0]!.answer(answerWith(null));
  assert.deepEqual([store.read().account, store.isGuest(), storage.size], [null, true, 0]);
  assert.equal(connections(), 0, 'the game’s connection read the same cookie');
});

test('something broken in the storage is no account', () => {
  for (const broken of ['{', '{}', '"Rin"', JSON.stringify({ ...rin, isAdmin: true })]) {
    assert.equal(setUp({ storage: new Map([[key, broken]]) }).store.read().account, null);
  }
});

test('signing in and out connects the game again, and the password is saved nowhere', async () => {
  const { store, sent, storage, connections } = await setUpWith(null);
  const signingIn = store.actions.signIn('Rin', 'seven green umbrellas');
  assert.deepEqual([sent[1]!.path, sent[1]!.body], ['/sign-in', { username: 'Rin', password: 'seven green umbrellas' }]);
  await sent[1]!.answer(answerWith(rin));
  assert.deepEqual(await signingIn, { ok: true });
  assert.deepEqual([store.read().account, store.isGuest(), connections()], [rin, false, 1]);
  assert.deepEqual([...storage], [[key, JSON.stringify(rin)]]);

  const signingOut = store.actions.signOut();
  await sent[2]!.answer(answerWith(null));
  assert.deepEqual(await signingOut, { ok: true });
  assert.deepEqual([store.read().account, store.isGuest(), connections(), storage.size], [null, true, 2, 0]);
});

test('a refused or unanswered request changes nothing, and says why', async () => {
  const { store, sent, connections } = await setUpWith(null);
  const wrong = store.actions.signIn('Rin', 'not the one');
  await sent[1]!.answer(refuseWith('WRONG_SIGN_IN'));
  assert.deepEqual(await wrong, { ok: false, code: 'WRONG_SIGN_IN', message: 'The server says WRONG_SIGN_IN.' });
  const lost = store.actions.signIn('Rin', 'seven green umbrellas');
  await sent[2]!.fail();
  assert.deepEqual(await lost, { ok: false, code: null, message: noReply });
  const strange = store.actions.signIn('Rin', 'seven green umbrellas');
  await sent[3]!.answer('<html>the tunnel is down</html>');
  assert.deepEqual(await strange, { ok: false, code: null, message: noReply });
  assert.deepEqual([store.read().account, connections()], [null, 0]);
});

test('a new recovery code stays until the player has it', async () => {
  const { store, sent, storage } = await setUpWith(null);
  void store.actions.signUp('Rin', 'seven green umbrellas');
  await sent[1]!.answer(answerWith(rin, code));
  assert.equal(store.read().recoveryCode, code);
  // The connection starts again, which asks who is signed in. That answer has no code.
  store.learn({ googleClientId: null, ...named });
  await sent[2]!.answer(answerWith(rin));
  assert.equal(store.read().recoveryCode, code);
  assert.ok(![...storage.values()].join().includes(code), 'the code is never saved');
  store.actions.forgetRecoveryCode();
  assert.equal(store.read().recoveryCode, null);
});

test('a new recovery code from the profile shows once, and needs no new connection', async () => {
  const { store, sent, connections } = await setUpWith(rin);
  const asking = store.actions.renewRecoveryCode('seven green umbrellas');
  assert.deepEqual([sent[1]!.path, sent[1]!.body], ['/recovery-code', { password: 'seven green umbrellas' }]);
  await sent[1]!.answer(answerWith(rin, code));
  assert.deepEqual(await asking, { ok: true });
  assert.deepEqual([store.read().recoveryCode, store.read().account, connections()], [code, rin, 0]);
});

test('choosing a title sends it, and none at all takes it away', async () => {
  const { store, sent, storage, connections } = await setUpWith(rin);
  const titled: Account = { ...rin, titles: ['by-a-hair'], title: 'by-a-hair' };
  const choosing = store.actions.chooseTitle('by-a-hair');
  assert.deepEqual([sent[1]!.path, sent[1]!.body], ['/title', { title: 'by-a-hair' }]);
  await sent[1]!.answer(answerWith(titled));
  assert.deepEqual(await choosing, { ok: true });
  assert.deepEqual([store.read().account, storage.get(key)], [titled, JSON.stringify(titled)]);
  void store.actions.chooseTitle(null);
  assert.deepEqual(sent[2]!.body, { title: null });
  assert.equal(connections(), 0, 'the same cookie');
});

test('an account remembered from before there were levels is no account until the server answers', async () => {
  const { level, title, titles, record, ...old } = rin;
  const { store, sent } = setUp({ storage: new Map([[key, JSON.stringify(old)]]) });
  assert.deepEqual([store.read().isOn, store.read().account], [false, null]);
  store.learn({ googleClientId: null, ...named });
  assert.equal(store.isGuest(), false, 'the server has not said so yet');
  await sent[0]!.answer(answerWith(rin));
  assert.deepEqual(store.read().account, rin);
});

test('a sign-in that ended elsewhere shows as signed out', async () => {
  const { store, sent, connections } = await setUpWith(rin);
  const choosing = store.actions.choosePicture('gin-ichimaru');
  await sent[1]!.answer(refuseWith('NOT_SIGNED_IN'));
  assert.deepEqual(await choosing, { ok: false, code: 'NOT_SIGNED_IN', message: 'The server says NOT_SIGNED_IN.' });
  assert.deepEqual([store.read().account, store.isGuest(), connections()], [null, true, 1]);
});

test('an older answer never undoes a newer one', async () => {
  const { store, sent } = await setUpWith(null);
  void store.load(); // still on its way when the player signs in
  void store.actions.signIn('Rin', 'seven green umbrellas');
  await sent[2]!.answer(answerWith(rin));
  await sent[1]!.answer(answerWith(null));
  assert.deepEqual(store.read().account, rin);
});

test('signing in or out in another tab reaches this one, and connects it again', async () => {
  const { store, sent, connections } = await setUpWith(rin);
  void store.load();
  await sent[1]!.answer(answerWith(rin));
  assert.equal(connections(), 0, 'nothing changed');
  void store.load();
  await sent[2]!.answer(answerWith(archit));
  assert.deepEqual([store.read().account, connections()], [archit, 1]);
});

test('without an answer, the page keeps what it knows and asks again', async (context: TestContext) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const { store, sent } = setUp({ saved: rin });
  store.learn({ googleClientId: null, ...named });
  await sent[0]!.fail();
  assert.deepEqual([store.read().account, store.read().isChecked], [rin, false]);
  context.mock.timers.tick(retryMs - 1);
  assert.equal(sent.length, 1);
  context.mock.timers.tick(1);
  assert.equal(sent.length, 2);
  await sent[1]!.answer(refuseWith('TRY_AGAIN'));
  context.mock.timers.tick(retryMs);
  await sent[2]!.answer(answerWith(rin));
  assert.equal(store.read().isChecked, true);
  context.mock.timers.tick(10 * retryMs);
  assert.equal(sent.length, 3, 'an answer ends it');
});

test('the list of pictures is null when it doesn’t arrive', async () => {
  const { store, sent } = await setUpWith(rin);
  const picture = { characterId: 'gin-ichimaru', name: 'Gin Ichimaru', anime: 'Bleach', imageUrl: 'https://example.com/a.png' };
  const first = store.actions.loadPictures();
  await sent[1]!.answer({ ok: true, data: { pictures: [picture] } });
  assert.deepEqual(await first, [picture]);
  for (const reply of [refuseWith('TOO_MANY_TRIES'), { ok: true, data: { pictures: [{ ...picture, rating: 'secret' }] } }]) {
    const next = store.actions.loadPictures();
    await sent.at(-1)!.answer(reply);
    assert.equal(await next, null);
  }
});

// --- The forms -----------------------------------------------------------------------

test('the forms accept and refuse the same as the server, and say why', () => {
  for (const password of ['1234567', '12345678', ' '.repeat(8), 'x'.repeat(128), 'x'.repeat(129), '']) {
    assert.equal(checkNewPassword(password) === null, newPasswordSchema.safeParse(password).success, JSON.stringify(password));
  }
  assert.equal(checkNewPassword('short'), 'Use at least 8 characters.');
  assert.equal(checkNewPassword('x'.repeat(129)), 'Use at most 128 characters.');

  for (const text of [code, formatRecoveryCode(code), ' k7mp q2ab w4xy z9cd ', 'K7MP-Q2AB', '', `${code}X`, code.replace('K', '0')]) {
    assert.equal(checkRecoveryCode(text) === null, recoveryCodeSchema.safeParse(text).success, text);
  }
  assert.match(checkRecoveryCode('K7MP') ?? '', /16 letters and numbers/);
  assert.equal(formatRecoveryCode(code), 'K7MP-Q2AB-W4XY-Z9CD');

  assert.equal(checkNewName('A'), 'Your name must have 2 to 16 characters.');
  assert.equal(checkNewName('Rin'), null);
  assert.deepEqual([checkFilled('  ', 'username'), checkFilled('x', 'username')], ['Enter your username.', null]);
});

// --- Changing the look must not touch the requests -----------------------------------

const source = fileURLToPath(new URL('../src/', import.meta.url));
const filesIn = (folder: string) =>
  readdirSync(source + folder).map((name) => ({ name, text: readFileSync(`${source}${folder}/${name}`, 'utf8') }));

test('pages, components and the sky use only useAccount.ts, useDaily.ts and useTower.ts from those three folders', () => {
  for (const { name, text } of [...filesIn('pages'), ...filesIn('components'), ...filesIn('scene')]) {
    for (const [, file = ''] of text.matchAll(/from '[^']*\/account\/([^']+)'/g)) assert.equal(file, 'useAccount.ts', name);
    for (const [, file = ''] of text.matchAll(/from '[^']*\/daily\/([^']+)'/g)) assert.equal(file, 'useDaily.ts', name);
    for (const [, file = ''] of text.matchAll(/from '[^']*\/tower\/([^']+)'/g)) assert.equal(file, 'useTower.ts', name);
  }
});

test('the folders for the account, the daily questions and the Tower have no HTML and no styles, and never log anything', () => {
  for (const { name, text } of [...filesIn('account'), ...filesIn('daily'), ...filesIn('tower')]) {
    assert.ok(name.endsWith('.ts'), name);
    assert.doesNotMatch(text, /className|\.css|\/components\/|\/pages\/|console\./, name);
  }
});
