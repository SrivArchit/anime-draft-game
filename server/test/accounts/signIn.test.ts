import assert from 'node:assert/strict';
import { accountSettings, ranks, titles } from '../../src/config/game.ts';
import { formatRecoveryCode, publicConfigSchema, recoveryCodeSchema } from '@anime-draft/shared';
import { createPasswords } from '../../src/accounts/passwords.ts';
import { replaceRecoveryCode } from '../../src/accounts/recoveryCode.ts';
import { hashToken } from '../../src/rooms/identity.ts';
import { accountTest, nameOf, nothingYet, quickPasswords, signUp, strongPassword } from './accountTest.ts';

const wifi = 'http://192.168.1.5:5173';
const online = 'https://game.example';

accountTest('signing up keeps a player signed in, and only hashes are saved', async ({ browser, data }) => {
  const mine = browser();
  assert.equal(nameOf(await mine.get('/api/account')), null);
  const { reply, setCookie } = await mine.post('sign-up', { username: ' Rin ', password: strongPassword });
  assert.ok(reply.ok);
  assert.deepEqual(reply.data.account, { username: 'Rin', picture: null, hasPassword: true, hasGoogle: false, ...nothingYet });
  assert.match(reply.data.recoveryCode ?? '', /^[A-HJKMNP-Z2-9]{16}$/);
  assert.match(setCookie ?? '', /^anime-draft-local=.*HttpOnly; SameSite=Lax/);
  assert.equal(nameOf(await mine.get('/api/account')), 'Rin');

  const [account] = data().accounts;
  const saved = JSON.stringify(data());
  assert.ok(account?.password && !saved.includes('purple') && !saved.includes(reply.data.recoveryCode ?? '-'));
  assert.equal(account.recoveryHash, hashToken(reply.data.recoveryCode ?? ''));
  assert.equal(data().signIns[0]?._id, hashToken(mine.cookie.split('=')[1] ?? ''));

  await mine.post('sign-out');
  assert.equal(mine.cookie, '');
  assert.equal(data().signIns.length, 0);
  assert.equal(nameOf(await mine.post('sign-in', { username: 'RIN', password: strongPassword })), 'Rin');
});

accountTest('over https the cookie is Secure and bound to its address', async ({ browser }) => {
  const mine = browser(online);
  const { setCookie } = await mine.post('sign-up', { username: 'Rin', password: strongPassword });
  assert.match(setCookie ?? '', /^__Host-anime-draft=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/);
  assert.equal(nameOf(await mine.get('/api/account')), 'Rin');
});

accountTest('there is no sign-in over plain http on the Wi-Fi address', async ({ browser, data }) => {
  const phone = browser(wifi);
  for (const path of ['sign-up', 'sign-in', 'google', 'recover', 'delete']) {
    assert.equal((await phone.post(path, { username: 'Rin', password: strongPassword })).code, 'NOT_SECURE', path);
  }
  assert.equal(data().accounts.length, 0);
});

accountTest('names follow the players’ rules and are unique, also in look-alike letters', async ({ browser }) => {
  await signUp(browser(), 'Rin');
  for (const name of ['rin', 'ＲＩＮ', 'R\u200Bin']) assert.equal((await browser().post('sign-up', { username: name, password: strongPassword })).code, 'NAME_TAKEN', name);
  for (const name of ['R', 'You', 'x'.repeat(17), '...']) assert.equal((await browser().post('sign-up', { username: name, password: strongPassword })).code, 'INVALID_REQUEST', name);
  for (const password of ['short', 'x'.repeat(129), 7]) assert.equal((await browser().post('sign-up', { username: 'Kabir', password })).code, 'INVALID_REQUEST');
  for (const password of ['password1', 'kabir123']) assert.equal((await browser().post('sign-up', { username: 'Kabir', password })).code, 'WEAK_PASSWORD');
  // Ten at the same moment: the database lets one through.
  const all = await Promise.all(Array.from({ length: 10 }, () => browser().post('sign-up', { username: 'Meera', password: strongPassword })));
  assert.equal(all.filter(({ status }) => status === 200).length, 1);
});

accountTest('a made-up, changed, ended or stolen-from-the-database cookie is a guest', async ({ browser, data, store }) => {
  const mine = browser();
  await signUp(mine, 'Rin');
  const { cookie } = mine;
  const token = cookie.split('=')[1] ?? '';
  const other = browser();
  const fakes = { 'made up': 'b'.repeat(43), changed: `${token.slice(0, -2)}__`, 'the saved hash': hashToken(token).slice(0, 43), empty: '', long: `${token}${token}` };
  for (const [name, fake] of Object.entries(fakes)) {
    other.cookie = `anime-draft-local=${fake}`;
    assert.equal(nameOf(await other.get('/api/account')), null, name);
    other.cookie = `anime-draft-local=${fake}`;
    assert.equal((await other.post('picture', { characterId: null })).code, 'NOT_SIGNED_IN', name);
  }
  other.cookie = cookie;
  assert.equal((await other.get('/api/account', { host: 'game.example' })).setCookie, null, 'the cookie without Secure counts only on this computer');
  // Ended, though MongoDB hasn't deleted it yet.
  await store.extendSignIn(hashToken(token), new Date(Date.now() - 1));
  assert.equal(nameOf(await other.get('/api/account')), null);
  assert.equal(data().signIns.length, 1);
});

accountTest('a visit makes the sign-in longer, at most once a day', async ({ browser, data, store }) => {
  const mine = browser();
  await signUp(mine, 'Rin');
  const [signIn] = data().signIns;
  assert.equal((await mine.get('/api/account')).setCookie, null);
  await store.extendSignIn(signIn!._id, new Date(Date.now() + accountSettings.signInMs - 2 * 24 * 60 * 60_000));
  assert.ok((await mine.get('/api/account')).setCookie);
  assert.ok((data().signIns[0]?.endsAt.getTime() ?? 0) > Date.now() + accountSettings.signInMs - 60_000);
});

accountTest('another website can’t do anything with a player’s cookie', async ({ browser, data }) => {
  const mine = browser(online);
  await signUp(mine, 'Rin');
  const origins = ['https://evil.example', 'https://game.example.evil.example', 'https://evilgame.example', 'http://game.example:81', 'null', ''];
  for (const origin of origins) {
    for (const path of ['sign-out', 'sign-out-everywhere', 'picture', 'delete', 'sign-up', 'sign-in']) {
      assert.equal((await mine.post(path, { password: strongPassword }, { origin })).code, 'WRONG_PAGE', `${path} from "${origin}"`);
    }
    if (origin !== '') await assert.rejects(mine.connect({}, { origin }), `a socket from ${origin}`);
  }
  // A form on another page can send text, but not JSON.
  assert.equal((await mine.post('sign-out', '{}', { 'content-type': 'text/plain' })).code, 'INVALID_REQUEST');
  assert.equal(data().signIns.length, 1);
  assert.equal(data().accounts.length, 1);
  (await mine.connect()).close();
});

accountTest('a wrong name and a wrong password get the same answer', async ({ browser }) => {
  await signUp(browser(), 'Rin');
  const google = browser();
  await google.post('google', { credential: 'good:111', username: 'Kabir' });
  const wrong = await Promise.all(['Rin', 'Nobody', 'Kabir'].map((username) => browser().post('sign-in', { username, password: 'not the password' })));
  assert.equal(new Set(wrong.map(({ status, text }) => `${status} ${text}`)).size, 1);
  assert.equal(wrong[0]?.code, 'WRONG_SIGN_IN');
  const codes = await Promise.all(['Rin', 'Nobody', 'Kabir'].map((username) => browser().post('recover', { username, code: 'ABCDEFGHJKMNPQRS', password: 'a whole new one' })));
  assert.equal(new Set(codes.map(({ text }) => text)).size, 1);
});

const viaProxy = { trustedProxy: '127.0.0.1' };
accountTest('ten wrong tries stop one address, and the owner can still sign in from another', async ({ browser }) => {
  const from = (address: string) => ({ 'x-forwarded-for': address });
  await signUp(browser(), 'Rin');
  const guess = (address: string, password = 'a wrong guess') => browser().post('sign-in', { username: 'Rin', password }, from(address));
  // All at the same moment, so that none has an answer before the others arrive.
  const flood = await Promise.all(Array.from({ length: 40 }, () => guess('203.0.113.7')));
  assert.equal(flood.filter(({ code }) => code === 'WRONG_SIGN_IN').length, 10);
  assert.equal(flood.filter(({ code }) => code === 'TOO_MANY_TRIES').length, 30);
  assert.equal((await guess('203.0.113.7', strongPassword)).code, 'TOO_MANY_TRIES', 'not even the right one');
  assert.equal(nameOf(await guess('198.51.100.4', strongPassword)), 'Rin');
  // Addresses that a guesser adds in front change nothing.
  assert.equal((await guess('1.2.3.4, 203.0.113.7')).code, 'TOO_MANY_TRIES');
}, viaProxy);

accountTest('a made-up forwarded address counts for nothing without a trusted proxy', async ({ browser }) => {
  const tries = [];
  for (let n = 0; n < 12; n += 1) tries.push(await browser().post('sign-in', { username: 'Rin', password: 'a wrong guess' }, { 'x-forwarded-for': `203.0.113.${n}` }));
  assert.equal(tries.at(-1)?.code, 'TOO_MANY_TRIES');
});

accountTest('the right password never counts as a wrong try, and one address can’t go through many names', async ({ browser }) => {
  await signUp(browser(), 'Rin');
  for (let n = 0; n < 20; n += 1) assert.equal(nameOf(await browser().post('sign-in', { username: 'Rin', password: strongPassword })), 'Rin');
  const codes = [];
  for (let n = 0; n < 61; n += 1) codes.push((await browser().post('sign-in', { username: `Name ${n}`, password: 'a wrong guess' })).code);
  assert.deepEqual([codes[59], codes[60]], ['WRONG_SIGN_IN', 'TOO_MANY_TRIES']);
});

accountTest('an account keeps only its newest 10 sign-ins, and other accounts keep theirs', async ({ browser, data }) => {
  const other = browser();
  await signUp(other, 'Kabir');
  const devices = Array.from({ length: 13 }, () => browser());
  const [first, ...rest] = devices;
  await signUp(first!, 'Rin');
  for (const device of rest) {
    await new Promise((resolve) => setTimeout(resolve, 2)); // so that no two begin in the same millisecond
    assert.equal(nameOf(await device.post('sign-in', { username: 'Rin', password: strongPassword })), 'Rin');
  }
  assert.equal(data().signIns.length, 11);
  const names = [];
  for (const device of [...devices, other]) names.push(nameOf(await device.get('/api/account')));
  assert.deepEqual(names, [...Array(3).fill(null), ...Array(10).fill('Rin'), 'Kabir']);
});

accountTest('20 right passwords are the most for one account, wherever one is asked for and from any address', async ({ browser, data }) => {
  const mine = browser();
  await signUp(mine, 'Rin');
  await signUp(browser(), 'Kabir');
  let n = 0;
  const from = () => ({ 'x-forwarded-for': `203.0.113.${(n += 1)}` });
  const signIn = (password: string, username = 'Rin') => browser().post('sign-in', { username, password }, from());
  const second = 'a whole new one';

  // One for each place that asks for the password, and wrong ones in between, which don't count here.
  assert.ok((await mine.post('recovery-code', { password: strongPassword }, from())).reply.ok);
  assert.ok((await mine.post('password', { current: strongPassword, password: second }, from())).reply.ok);
  for (let tries = 0; tries < 5; tries += 1) assert.equal((await signIn('a wrong guess')).code, 'WRONG_SIGN_IN');
  // Many at once, so that none has an answer before the others arrive.
  const flood = await Promise.all(Array.from({ length: 30 }, () => signIn(second)));
  assert.equal(flood.filter(({ reply }) => reply.ok).length, 18);
  assert.equal(flood.filter(({ code }) => code === 'TOO_MANY_TRIES').length, 12);

  // Now nothing is checked. A wrong password gets the same answer as the right one.
  const { recoveryHash } = data().accounts.find(({ username }) => username === 'Rin')!;
  const [right, wrong] = [await signIn(second), await signIn('a wrong guess')];
  assert.deepEqual([right.code, wrong.text], ['TOO_MANY_TRIES', right.text]);
  mine.cookie = flood.findLast(({ setCookie }) => setCookie)!.setCookie!.split(';')[0]!;
  assert.equal(nameOf(await mine.get('/api/account')), 'Rin');
  for (const [path, body] of [['recovery-code', { password: second }], ['password', { current: second, password: 'yet another one' }], ['delete', { password: second }]] as const) {
    assert.equal((await mine.post(path, body, from())).code, 'TOO_MANY_TRIES', path);
  }
  assert.equal(data().accounts.find(({ username }) => username === 'Rin')?.recoveryHash, recoveryHash, 'a refused try changes nothing');
  assert.equal(nameOf(await signIn(strongPassword, 'Kabir')), 'Kabir', 'other accounts have their own count');
}, viaProxy);

accountTest('whoever knows the password can’t stop the owner from setting a new one with the recovery code', async ({ browser }) => {
  let code = await signUp(browser(), 'Rin');
  const signIn = (password: string) => browser().post('sign-in', { username: 'Rin', password });
  for (let n = 0; n < 20; n += 1) await signIn(strongPassword);
  assert.equal((await signIn(strongPassword)).code, 'TOO_MANY_TRIES');
  const recover = () => browser().post('recover', { username: 'Rin', code, password: 'a whole new one' });
  // The codes have the same limit of their own, because every right one gives another.
  for (let n = 0; n < 20; n += 1) {
    const { reply } = await recover();
    assert.ok(reply.ok && reply.data.recoveryCode, `code ${n + 1}`);
    code = reply.data.recoveryCode;
  }
  assert.equal((await recover()).code, 'TOO_MANY_TRIES');
});

accountTest('sign-ups are limited for each address', async ({ browser }) => {
  const results = [];
  for (let n = 0; n < 21; n += 1) results.push((await browser().post('sign-up', { username: `Player ${n}`, password: strongPassword })).code);
  assert.deepEqual([results[19], results[20]], [null, 'TOO_MANY_TRIES']);
});

accountTest('a full line for password checks says "Try again in a moment"', async ({ browser }) => {
  const tries = await Promise.all(Array.from({ length: 9 }, (_, n) => browser().post('sign-in', { username: `Name ${n}`, password: 'a wrong guess' })));
  assert.equal(tries.filter(({ code }) => code === 'WRONG_SIGN_IN').length, 3);
  const busy = tries.filter(({ code }) => code === 'BUSY');
  assert.equal(busy.length, 6);
  assert.match(busy[0]?.text ?? '', /Try again in a moment/);
}, { passwords: createPasswords({ ...accountSettings, scrypt: { N: 2 ** 15, r: 8, p: 1 }, passwordsAtOnce: 1, passwordsWaiting: 2 }) });

accountTest('a recovery code works once, sets a new password and signs out every device', async ({ browser, data }) => {
  const mine = browser();
  const code = await signUp(mine, 'Rin');
  const written = `${code.slice(0, 4)}-${code.slice(4, 8)} ${code.slice(8)}`.toLowerCase();
  const recover = () => browser().post('recover', { username: 'rin', code: written, password: 'a whole new one' });
  const both = await Promise.all([recover(), recover()]);
  const [worked, failed] = both[0]!.reply.ok ? both : both.toReversed();
  assert.ok(worked?.reply.ok && worked.reply.data.recoveryCode && worked.reply.data.recoveryCode !== code);
  assert.equal(failed?.code, 'WRONG_RECOVERY');
  assert.equal(nameOf(await mine.get('/api/account')), null, 'the old device is signed out');
  assert.equal(data().signIns.length, 1);
  assert.equal((await browser().post('sign-in', { username: 'Rin', password: strongPassword })).code, 'WRONG_SIGN_IN');
  assert.equal(nameOf(await browser().post('sign-in', { username: 'Rin', password: 'a whole new one' })), 'Rin');
});

accountTest('a new code from the script replaces the lost one', async ({ browser, store }) => {
  const lost = await signUp(browser(), 'Rin Okumura');
  assert.equal(await replaceRecoveryCode(store, 'Nobody'), null);
  const made = await replaceRecoveryCode(store, 'rin  okumura');
  assert.equal(made?.username, 'Rin Okumura');
  assert.match(formatRecoveryCode(made.code), /^(\w{4}-){3}\w{4}$/);
  assert.equal(recoveryCodeSchema.parse(formatRecoveryCode(made.code)), made.code);
  const recover = async (code: string) => (await browser().post('recover', { username: 'Rin Okumura', code, password: 'a whole new one' })).code;
  assert.deepEqual([await recover(lost), await recover(made.code), await recover(made.code)], ['WRONG_RECOVERY', null, 'WRONG_RECOVERY']);
});

accountTest('someone who is just signing in with the old password doesn’t stay signed in after a new one', async ({ browser, data, store }) => {
  const mine = browser();
  const code = await signUp(mine, 'Rin');
  const { addSignIn } = store;
  const ways = {
    recovering: () => browser().post('recover', { username: 'Rin', code, password: 'a whole new one' }),
    'a new password': async () => {
      const other = browser();
      await other.post('sign-in', { username: 'Rin', password: 'a whole new one' });
      return other.post('password', { current: 'a whole new one', password: 'another new one' });
    },
  };
  let old = strongPassword;
  for (const [name, change] of Object.entries(ways)) {
    // The thief's password was right when it was checked, and then the owner changes it.
    let goOn: (() => void) | null = null;
    store.addSignIn = async (signIn) => {
      store.addSignIn = addSignIn;
      await new Promise<void>((resolve) => (goOn = resolve));
      return addSignIn(signIn);
    };
    const thief = browser();
    const slow = thief.post('sign-in', { username: 'Rin', password: old });
    while (goOn === null) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.ok((await change()).reply.ok, name);
    (goOn as () => void)();
    assert.equal((await slow).code, 'WRONG_SIGN_IN', name);
    assert.equal(thief.cookie, '');
    assert.equal(data().signIns.length, 1, name);
    old = 'a whole new one';
  }
});

accountTest('without the database, signing in says "Try again" and guests can still play', async ({ browser, database, store, logs }) => {
  const mine = browser();
  await signUp(mine, 'Rin');
  database.isConnected = false;
  for (const answer of [await mine.get('/api/account'), await mine.post('sign-in', { username: 'Rin', password: strongPassword })]) {
    assert.equal(answer.code, 'TRY_AGAIN');
    assert.equal(answer.setCookie, null, 'the player stays signed in');
  }
  const player = await mine.connect();
  assert.equal((await player.ask('create_room', { username: 'Rin' })).error?.code, 'ACCOUNT_NOT_CHECKED');
  assert.ok((await player.ask('create_room', { username: 'Rin', asGuest: true })).ok);
  database.isConnected = true;
  // A query that fails is logged by its name only.
  store.findByKey = async (key) => Promise.reject(Object.assign(new Error(`secret ${key}`), { name: 'MongoError' }));
  assert.equal((await browser().post('sign-in', { username: 'Rin', password: strongPassword })).code, 'TRY_AGAIN');
  assert.ok(logs.some((line) => line.startsWith('An account request failed.')));
});

accountTest('a broken or huge request leaves no password in the log', async ({ browser, logs }) => {
  const broken = ['{"username":"Rin","password":"hunter2hunter2', '{"password": hunter2hunter2}', `{"password":"${'hunter2hunter2'.repeat(1_000)}"}`, '[]', 'null', '"hunter2hunter2"', '{"username":"Rin","password":"hunter2hunter2","extra":1}'];
  for (const body of broken) {
    const { code, text } = await browser().post('sign-in', body);
    assert.equal(code, 'INVALID_REQUEST');
    assert.ok(!text.includes('hunter2'));
  }
  assert.ok(!logs.join('\n').includes('hunter2'));
});

accountTest('with accounts off, nothing says that there could be any', async ({ browser, port, logs }) => {
  const mine = browser();
  mine.cookie = `anime-draft-local=${'a'.repeat(43)}`;
  const config = await mine.get('/api/config');
  assert.ok(!config.text.includes('accounts'));
  assert.equal((await mine.get('/api/account')).status, 404);
  assert.equal((await mine.post('sign-up', { username: 'Rin', password: strongPassword })).status, 404);
  // As before: any page may connect, and a cookie means nothing.
  const player = await mine.connect({}, { origin: 'https://evil.example' });
  assert.ok((await player.ask('create_room', { username: 'Rin' })).ok);
  assert.ok(port > 0);
  assert.deepEqual(logs, []);
}, { accounts: false });

accountTest('the page learns that accounts are on, and Google’s ID only where its button works', async ({ browser }) => {
  const configAt = async (address: string) => publicConfigSchema.parse(JSON.parse((await browser(address).get('/api/config')).text)).accounts;
  const here = await configAt('http://localhost:5173');
  assert.equal(here?.googleClientId, 'made-up.apps.googleusercontent.com');
  assert.equal((await configAt('https://made-up-words.trycloudflare.com'))?.googleClientId, null);
  assert.deepEqual([here?.ranks.length, here?.titles.length], [ranks.length, titles.length], 'it also says what ranks and titles there are');
});

accountTest('one address can’t send endless requests', async ({ browser }) => {
  const mine = browser();
  const answers = await Promise.all(Array.from({ length: 12 }, () => mine.get('/api/account')));
  assert.equal(answers.filter(({ code }) => code === 'TOO_MANY_TRIES').length, 2);
  assert.equal((await mine.get('/api/account/pictures')).code, 'TOO_MANY_TRIES');
}, { limits: { requestsPerAddress: { max: 10, perMs: 60_000 } }, passwords: quickPasswords() });
