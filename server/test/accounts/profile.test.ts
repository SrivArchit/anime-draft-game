import assert from 'node:assert/strict';
import { GoogleUnreachableError } from '../../src/accounts/googleCheck.ts';
import { hashToken } from '../../src/rooms/identity.ts';
import { accountTest, nameOf, nothingYet, signUp, strongPassword } from './accountTest.ts';

accountTest('the first time with Google asks for a username, and never joins an account by itself', async ({ browser, data }) => {
  await signUp(browser(), 'Rin');
  const mine = browser();
  assert.equal((await mine.post('google', { credential: 'good:111' })).code, 'NEEDS_USERNAME');
  assert.equal((await mine.post('google', { credential: 'good:111', username: 'rin' })).code, 'NAME_TAKEN');
  const { reply } = await mine.post('google', { credential: 'good:111', username: 'Kabir' });
  assert.ok(reply.ok);
  assert.deepEqual(reply.data, { account: { username: 'Kabir', picture: null, hasPassword: false, hasGoogle: true, ...nothingYet }, recoveryCode: null });
  // Next time it is enough, and another name with it changes nothing.
  assert.equal(nameOf(await browser().post('google', { credential: 'good:111', username: 'Someone' })), 'Kabir');
  assert.equal((await browser().post('google', { credential: 'bad' })).code, 'WRONG_GOOGLE');
  const kabir = data().accounts.find(({ username }) => username === 'Kabir');
  assert.deepEqual(Object.keys(kabir ?? {}).sort(), ['_id', 'createdAt', 'googleId', 'password', 'pictureId', 'recoveryHash', 'username', 'usernameKey']);
});

accountTest('Google is joined and taken away only from the profile, and never the last way in', async ({ browser }) => {
  const mine = browser();
  const connect = (credential: string, password = strongPassword) => mine.post('connect-google', { credential, password });
  assert.equal((await connect('good:111')).code, 'NOT_SIGNED_IN');
  await signUp(mine, 'Rin');
  const other = browser();
  await other.post('google', { credential: 'good:222', username: 'Kabir' });
  assert.equal((await connect('good:222')).code, 'GOOGLE_TAKEN');
  assert.ok((await connect('good:111')).reply.ok);
  assert.equal(nameOf(await browser().post('google', { credential: 'good:111' })), 'Rin');
  assert.ok((await mine.post('disconnect-google')).reply.ok);
  assert.equal((await browser().post('google', { credential: 'good:111' })).code, 'NEEDS_USERNAME');

  assert.equal((await other.post('disconnect-google')).code, 'LAST_WAY');
  const added = await other.post('password', { credential: 'good:222', password: strongPassword });
  assert.ok(added.reply.ok && added.reply.data.recoveryCode, 'the first password comes with a recovery code');
  assert.ok((await other.post('disconnect-google')).reply.ok);
  assert.equal(nameOf(await browser().post('sign-in', { username: 'Kabir', password: strongPassword })), 'Kabir');
});

accountTest('whoever sits at a signed-in device can’t add a way in of their own', async ({ browser, data, store }) => {
  const mine = browser();
  await signUp(mine, 'Rin');
  const connect = (password?: string) => mine.post('connect-google', { credential: 'good:666', password });
  assert.equal((await connect()).code, 'INVALID_REQUEST');
  assert.equal((await connect('a wrong guess')).code, 'WRONG_PASSWORD');
  // The owner's new password is saved while the old one is still being checked.
  const { connectGoogle } = store;
  store.connectGoogle = async (id, passwordHash, googleId) => {
    await store.setPassword(id, { ...data().accounts[0]!.password!, hash: 'the new one' });
    return connectGoogle(id, passwordHash, googleId);
  };
  assert.equal((await connect(strongPassword)).code, 'WRONG_PASSWORD');
  assert.equal((await browser().post('google', { credential: 'good:666' })).code, 'NEEDS_USERNAME');

  // The same for the first password of an account made with Google.
  const google = browser();
  await google.post('google', { credential: 'good:111', username: 'Kabir' });
  const add = (body: object) => google.post('password', { ...body, password: strongPassword });
  assert.equal((await add({})).code, 'INVALID_REQUEST');
  assert.equal((await add({ current: null })).code, 'INVALID_REQUEST');
  assert.equal((await add({ current: 'a guess' })).code, 'WRONG_PASSWORD');
  assert.equal((await add({ credential: 'bad' })).code, 'WRONG_GOOGLE');
  assert.equal((await add({ credential: 'good:666' })).code, 'WRONG_GOOGLE', 'another Google account');
  const kabir = () => data().accounts.find(({ username }) => username === 'Kabir');
  assert.deepEqual([kabir()?.password, kabir()?.recoveryHash], [null, null]);
  assert.ok((await add({ credential: 'good:111' })).reply.ok);
  // From now on, Google isn't enough for another password.
  assert.equal((await add({ credential: 'good:111' })).code, 'WRONG_PASSWORD');
});

accountTest('a recovery code also ends the way in of someone who connected their Google account', async ({ browser, data, store }) => {
  const mine = browser();
  const code = await signUp(mine, 'Rin');
  assert.ok((await mine.post('connect-google', { credential: 'good:666', password: strongPassword })).reply.ok);
  // They are just signing in with it while the owner uses the code.
  const { addSignIn } = store;
  const owner = browser();
  store.addSignIn = async (signIn) => {
    store.addSignIn = addSignIn;
    const { reply } = await owner.post('recover', { username: 'Rin', code, password: 'a whole new one' });
    assert.ok(reply.ok && reply.data.account?.hasGoogle === false);
    return addSignIn(signIn);
  };
  assert.equal((await browser().post('google', { credential: 'good:666' })).code, 'WRONG_SIGN_IN');
  assert.equal((await browser().post('google', { credential: 'good:666' })).code, 'NEEDS_USERNAME');
  assert.equal(data().signIns.length, 1);
  assert.equal(nameOf(await owner.get('/api/account')), 'Rin');
  assert.ok((await owner.post('connect-google', { credential: 'good:111', password: 'a whole new one' })).reply.ok, 'the owner can connect Google again');
});

accountTest('a new password needs the old one and signs out the other devices', async ({ browser }) => {
  const [mine, phone] = [browser(), browser()];
  await signUp(mine, 'Rin');
  await phone.post('sign-in', { username: 'Rin', password: strongPassword });
  assert.equal((await mine.post('password', { current: null, password: 'a whole new one' })).code, 'INVALID_REQUEST');
  assert.equal((await mine.post('password', { current: 'not the old one', password: 'a whole new one' })).code, 'WRONG_PASSWORD');
  assert.equal((await mine.post('password', { current: strongPassword, password: 'password1' })).code, 'WEAK_PASSWORD');
  assert.ok((await mine.post('password', { current: strongPassword, password: 'a whole new one' })).reply.ok);
  assert.equal(nameOf(await mine.get('/api/account')), 'Rin');
  assert.equal(nameOf(await phone.get('/api/account')), null);
});

accountTest('a new recovery code needs the password, ends the old code, and signs nobody out', async ({ browser, data }) => {
  const [mine, phone] = [browser(), browser()];
  const first = await signUp(mine, 'Rin');
  await phone.post('sign-in', { username: 'Rin', password: strongPassword });
  assert.equal((await browser().post('recovery-code', { password: strongPassword })).code, 'NOT_SIGNED_IN');
  assert.equal((await mine.post('recovery-code')).code, 'INVALID_REQUEST');
  assert.equal((await mine.post('recovery-code', { password: 'not the password' })).code, 'WRONG_PASSWORD');
  assert.equal(data().accounts[0]?.recoveryHash, hashToken(first), 'a wrong password changes nothing');

  const { reply, setCookie } = await mine.post('recovery-code', { password: strongPassword });
  assert.ok(reply.ok && reply.data.recoveryCode && reply.data.recoveryCode !== first);
  assert.equal(setCookie, null);
  assert.equal(nameOf(await phone.get('/api/account')), 'Rin');
  const recover = (code: string) => browser().post('recover', { username: 'Rin', code, password: 'a whole new one' });
  assert.equal((await recover(first)).code, 'WRONG_RECOVERY');
  assert.equal(nameOf(await recover(reply.data.recoveryCode)), 'Rin');
});

accountTest('no new recovery code without a password, nor for one that has just been changed', async ({ browser, data, store }) => {
  const google = browser();
  await google.post('google', { credential: 'good:111', username: 'Kabir' });
  assert.equal((await google.post('recovery-code', { password: strongPassword })).code, 'WRONG_PASSWORD');
  assert.equal(data().accounts[0]?.recoveryHash, null);

  // The owner's new password is saved while the old one is still being checked.
  const mine = browser();
  const code = await signUp(mine, 'Rin');
  const { renewRecovery } = store;
  store.renewRecovery = async (id, passwordHash, recoveryHash) => {
    await store.setPassword(id, { ...data().accounts.find(({ _id }) => _id === id)!.password!, hash: 'the new one' });
    return renewRecovery(id, passwordHash, recoveryHash);
  };
  assert.equal((await mine.post('recovery-code', { password: strongPassword })).code, 'WRONG_PASSWORD');
  assert.equal(data().accounts.find(({ username }) => username === 'Rin')?.recoveryHash, hashToken(code));
});

accountTest('guessing the password for a new recovery code has the same limit as signing in', async ({ browser }) => {
  const mine = browser();
  await signUp(mine, 'Rin');
  const tries = await Promise.all(Array.from({ length: 15 }, () => mine.post('recovery-code', { password: 'a wrong guess' })));
  assert.equal(tries.filter(({ code }) => code === 'WRONG_PASSWORD').length, 10);
  assert.equal((await mine.post('recovery-code', { password: strongPassword })).code, 'TOO_MANY_TRIES');
  assert.equal((await browser().post('sign-in', { username: 'Rin', password: strongPassword })).code, 'TOO_MANY_TRIES');
});

accountTest('sign out everywhere means every device', async ({ browser, data }) => {
  const [mine, phone] = [browser(), browser()];
  await signUp(mine, 'Rin');
  await phone.post('sign-in', { username: 'Rin', password: strongPassword });
  await phone.post('sign-out-everywhere');
  assert.equal(nameOf(await mine.get('/api/account')), null);
  assert.equal(data().signIns.length, 0);
});

accountTest('a picture is one of the game’s characters, and nothing else', async ({ browser }) => {
  const mine = browser();
  await signUp(mine, 'Rin');
  const { text } = await mine.get('/api/account/pictures');
  const { pictures } = (JSON.parse(text) as { data: { pictures: object[] } }).data;
  assert.equal(pictures.length, 24);
  assert.deepEqual(Object.keys(pictures[0]!), ['characterId', 'name', 'anime', 'imageUrl']);
  const { reply } = await mine.post('picture', { characterId: 'naruto-3' });
  assert.ok(reply.ok);
  assert.equal(reply.data.account?.picture?.name, 'Naruto 3');
  for (const characterId of ['naruto-99', '__proto__', 'https://evil.example/x.png']) assert.equal((await mine.post('picture', { characterId })).code, 'UNKNOWN_PICTURE');
  assert.equal((await mine.post('picture', { imageUrl: 'https://evil.example/x.png' })).code, 'INVALID_REQUEST');
  assert.ok((await mine.post('picture', { characterId: null })).reply.ok);
});

accountTest('deleting needs proof, and removes everything', async ({ browser, data }) => {
  const mine = browser();
  await signUp(mine, 'Rin');
  const kept = browser();
  await kept.post('google', { credential: 'good:222', username: 'Kabir' });
  assert.equal((await mine.post('delete', {})).code, 'INVALID_REQUEST');
  assert.equal((await mine.post('delete', { password: 'not the password' })).code, 'WRONG_PASSWORD');
  assert.equal((await mine.post('delete', { credential: 'good:222' })).code, 'WRONG_GOOGLE', 'someone else’s Google account');
  assert.equal((await browser().post('delete', { password: strongPassword })).code, 'NOT_SIGNED_IN');
  assert.equal(data().accounts.length, 2);
  const { cookie } = mine;
  assert.ok((await mine.post('delete', { password: strongPassword })).reply.ok);
  assert.deepEqual(data().accounts.map(({ username }) => username), ['Kabir']);
  assert.equal(data().signIns.length, 1);
  const thief = browser();
  thief.cookie = cookie;
  assert.equal(nameOf(await thief.get('/api/account')), null);
  assert.ok((await kept.post('delete', { credential: 'good:222' })).reply.ok);
  assert.deepEqual(data(), { accounts: [], signIns: [], xpEvents: [], dailies: [], questionStats: [], towerRuns: [] });
  await signUp(browser(), 'Rin'); // the name is free again
});

accountTest('when Google can’t be reached, the player is told to try again', async ({ browser, logs }) => {
  assert.equal((await browser().post('google', { credential: 'good:111' })).code, 'TRY_AGAIN');
  assert.deepEqual(logs, []);
}, { google: async () => Promise.reject(new GoogleUnreachableError('offline')) });
