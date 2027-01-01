// Signing up and in, the recovery code, the profile and Google's button in real Chrome, on
// the real start-up code with the real limits and the real password checks.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import type { Page } from 'playwright-core';
import { button, heading, phoneHost, sees, startChrome, startGameServer, startPage, until } from './browser.ts';
import { fill, inWindow, isGuest, openForm, openProfile, playsAs, press, saveCode, signIn, signUp, strongPassword } from './signingIn.ts';

const game = await startGameServer({ hasAccounts: true });
const gamePort = await game.start();
const port = await startPage(gamePort);
const home = `http://localhost:${port}`;
const { openWindow, problems } = await startChrome();
const limit = { timeout: 120_000 };

afterEach(() => assert.deepEqual(problems.splice(0), [], 'the browser console has errors'));

async function openPage(path = ''): Promise<Page> {
  const page = await (await openWindow()).newPage();
  await page.goto(home + path);
  await page.getByRole('heading', { level: 1 }).waitFor();
  return page;
}

const alert = (page: Page, text: string) => inWindow(page).getByRole('alert').getByText(text).waitFor();
const pathOf = (page: Page) => new URL(page.url()).pathname;
const focused = (page: Page) => page.evaluate(() => document.activeElement?.id || document.activeElement?.textContent);

/** Everything the page's own code could read later. */
const readStorage = (page: Page) => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));

test('a new player signs up, saves the recovery code, and stays signed in', limit, async () => {
  const page = await openPage();
  // Google comes first, and only the link opens the form.
  await button(page, 'Sign in').click();
  await button(page, 'Continue with Google').waitFor();
  assert.equal(await page.locator('input[type=password]').count(), 0);
  await sees(page, 'The game keeps only an ID from Google, not your name, email or photo.');
  await press(page, 'Use a username and password');
  assert.equal(await focused(page), 'account-username', 'with a mouse, the first field is ready');
  await press(page, 'Use Google instead');
  await button(page, 'Continue with Google').waitFor();
  await press(page, 'Use a username and password');
  await press(page, 'Create an account');
  await sees(page, 'The game has no email address, so only the recovery code can replace a forgotten password. Google needs neither.');
  await press(page, 'Create account');
  assert.equal(await inWindow(page).getByRole('alert').count(), 2, 'both fields say what is missing');
  await fill(page, { Username: 'Rin', Password: 'password1' });
  await press(page, 'Create account');
  await alert(page, 'That password is too easy to guess. Choose another one.');
  await press(page, 'Show password');
  assert.equal(await inWindow(page).getByLabel('Password', { exact: true }).getAttribute('type'), 'text');
  await fill(page, { Password: strongPassword });
  await inWindow(page).getByLabel('Password', { exact: true }).press('Enter');

  // The code shows only once, so only its own button closes the window.
  await heading(page, 'Save your recovery code').waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 5);
  assert.equal(await inWindow(page).isVisible(), true);
  await sees(page, 'You can also connect Google on your profile.');
  const code = await saveCode(page);
  assert.match(code, /^([A-HJKMNP-Z2-9]{4}-){3}[A-HJKMNP-Z2-9]{4}$/);
  await playsAs(page, 'Rin');
  assert.equal(await page.getByLabel('Your name').count(), 0, 'the account has the name');

  await page.reload();
  await playsAs(page, 'Rin');
  assert.equal(await inWindow(page).count(), 0);
  const stored = await readStorage(page);
  for (const secret of [strongPassword, code, code.replaceAll('-', '')]) assert.ok(!stored.includes(secret), 'the page kept a secret');
  const [cookie] = await page.context().cookies(home);
  assert.deepEqual([cookie?.httpOnly, cookie?.sameSite], [true, 'Lax']);
  assert.ok(!stored.includes(cookie!.value), 'the page can read the cookie');

  // Nothing but a visible link closes the window on a phone.
  const touch = await (await openWindow({ isTouch: true })).newPage();
  await touch.goto(home);
  for (const steps of [[], ['Use a username and password'], ['Use a username and password', 'Create an account']]) {
    await button(touch, 'Sign in').tap();
    for (const step of steps) await inWindow(touch).getByRole('button', { name: step }).tap();
    await heading(touch, steps[1] ?? 'Sign in').waitFor();
    await inWindow(touch).getByRole('button', { name: 'Close', exact: true }).tap();
    await inWindow(touch).waitFor({ state: 'hidden' });
    assert.equal(await focused(touch), 'Sign in');
  }

  // The name is taken now, also in other letters.
  const other = await openPage();
  await openForm(other);
  await press(other, 'Create an account');
  await fill(other, { Username: 'RIN', Password: strongPassword });
  await press(other, 'Create account');
  await alert(other, 'That name is taken. Choose another one.');
  await other.keyboard.press('Escape');
  await inWindow(other).waitFor({ state: 'hidden' });
  assert.equal(await focused(other), 'Sign in', 'the focus goes back to where it was');
});

test('a lost password: the code sets a new one, works once, and signs out every other device', limit, async () => {
  const [phone, laptop] = [await openPage(), await openPage()];
  const code = await signUp(phone, 'Mei');
  await signIn(laptop, 'mei'); // capital letters don't matter
  await playsAs(laptop, 'Mei');

  await openProfile(phone, 'Mei');
  await button(phone, 'Sign out').click();
  await isGuest(phone);
  assert.equal(pathOf(phone), '/');

  const recover = async (typed: string, password: string) => {
    if (!(await inWindow(phone).isVisible())) await openForm(phone);
    if (await inWindow(phone).getByRole('button', { name: 'Forgot your password?' }).isVisible()) await press(phone, 'Forgot your password?');
    await fill(phone, { Username: 'Mei', 'Recovery code': typed, 'New password': password });
    await press(phone, 'Save new password');
  };
  await recover('K7MP', 'nine quiet lanterns');
  await alert(phone, 'A recovery code has 16 letters and numbers, in groups of four.');
  await recover(code.toLowerCase().replaceAll('-', ' '), 'nine quiet lanterns');
  const next = await saveCode(phone);
  assert.notEqual(next, code);
  await playsAs(phone, 'Mei');

  await laptop.reload();
  await isGuest(laptop);
  await signIn(laptop, 'Mei');
  await alert(laptop, 'That username and password don’t go together.');
  await signIn(laptop, 'Mei', 'nine quiet lanterns');
  await playsAs(laptop, 'Mei');

  await openProfile(phone, 'Mei');
  await button(phone, 'Sign out').click();
  await isGuest(phone);
  await recover(code, 'three slow turtles');
  await alert(phone, 'That username and recovery code don’t go together.');
});

test('the profile: a picture, a new password, a new recovery code, and signing out everywhere', limit, async () => {
  const [page, other] = [await openPage(), await openPage()];
  const code = await signUp(page, 'Kai');
  await signIn(other, 'Kai');
  await playsAs(other, 'Kai');

  // A phone's Back button closes the profile instead of leaving the game.
  await openProfile(page, 'Kai');
  assert.equal(pathOf(page), '/profile');
  await page.goBack();
  await playsAs(page, 'Kai');
  await page.goForward();
  await button(page, 'Choose a picture').click();
  await press(page, 'Tony Tony Chopper 12');
  await inWindow(page).waitFor({ state: 'hidden' });
  await sees(page, 'Now it’s Tony Tony Chopper 12.');
  await page.reload();
  await sees(page, 'Now it’s Tony Tony Chopper 12.');
  await button(page, 'Change picture').click();
  assert.equal(await inWindow(page).getByRole('button', { name: 'Tony Tony Chopper 12', exact: true }).getAttribute('aria-pressed'), 'true');
  await press(page, 'Use no picture');
  await button(page, 'Choose a picture').waitFor();

  await button(page, 'Change password').click();
  await fill(page, { 'Current password': 'not the right one', 'New password': 'nine quiet lanterns' });
  await press(page, 'Save password');
  await alert(page, 'That isn’t your current password.');
  await fill(page, { 'Current password': strongPassword });
  await press(page, 'Save password');
  await sees(page, 'Your password is changed. Every other device is signed out.');
  await other.reload();
  await isGuest(other);
  await signIn(other, 'Kai', 'nine quiet lanterns');
  await playsAs(other, 'Kai');

  // A lost recovery code: the profile gives a new one, and the old one stops working.
  await button(page, 'New recovery code').click();
  await press(page, 'Get a new code');
  await alert(page, 'Enter your password.');
  await fill(page, { 'Your password': strongPassword });
  await press(page, 'Get a new code');
  await alert(page, 'That isn’t your current password.');
  await fill(page, { 'Your password': 'nine quiet lanterns' });
  await press(page, 'Get a new code');
  const next = await saveCode(page);
  assert.notEqual(next, code);
  assert.equal(await focused(page), 'New recovery code', 'the focus goes back to where it was');
  assert.ok(!(await readStorage(page)).includes(next), 'the page kept the code');
  await other.reload();
  await playsAs(other, 'Kai');
  const lost = await openPage();
  await openForm(lost);
  await press(lost, 'Forgot your password?');
  await fill(lost, { Username: 'Kai', 'Recovery code': code, 'New password': 'three slow turtles' });
  await press(lost, 'Save new password');
  await alert(lost, 'That username and recovery code don’t go together.');

  await button(page, 'Sign out everywhere').click();
  await isGuest(page);
  await other.reload();
  await isGuest(other);
  // Nobody is signed in, so there is no profile.
  await other.goto(`${home}/profile`);
  await isGuest(other);
  await until('the start page’s own address', async () => pathOf(other) === '/');
});

test('deleting the account needs the password, and then nothing is left', limit, async () => {
  const page = await openPage();
  await signUp(page, 'Usopp');
  await openProfile(page, 'Usopp');
  await button(page, 'Delete my account').click();
  await press(page, 'Delete my account');
  await alert(page, 'Enter your password.');
  await fill(page, { 'Your password': 'not the right one' });
  await press(page, 'Delete my account');
  await alert(page, 'That isn’t your current password.');
  await fill(page, { 'Your password': strongPassword });
  await press(page, 'Delete my account');
  await isGuest(page);
  assert.equal(await inWindow(page).count(), 0);
  assert.ok(!(await readStorage(page)).includes('Usopp'));
  assert.deepEqual(await page.context().cookies(home), []);
  await signIn(page, 'Usopp');
  await alert(page, 'That username and password don’t go together.');
});

test('on the plain Wi-Fi address nobody can type a password, and everyone can still play', limit, async () => {
  const page = await (await openWindow({ isTouch: true })).newPage();
  await page.goto(`http://${phoneHost}:${port}`);
  await button(page, 'Sign in').click();
  await heading(page, 'You can’t sign in here').waitFor();
  assert.equal(await focused(page), 'account-title', 'on a phone, no keyboard opens');
  assert.equal(await page.locator('input[type=password]').count(), 0);
  await press(page, 'Got it');
  await page.getByLabel('Your name').fill('Guest');
  await button(page, 'Create room').click();
  await heading(page, 'Lobby').waitFor();
});

test('while the server is away, signing in says so, and afterwards everyone is still signed in', limit, async () => {
  const [page, guest] = [await openPage(), await openPage()];
  await signUp(page, 'Brook');
  await button(guest, 'Sign in').click();
  await game.kill();
  await signIn(guest, 'Brook');
  await alert(guest, 'The server didn’t answer. Try again.');
  await page.reload();
  await page.locator('[data-player]').getByText('Brook').waitFor(); // this browser remembers the name
  await game.start(gamePort);
  await signIn(guest, 'Brook');
  await playsAs(guest, 'Brook');
  await button(page, 'Create room').click();
  await heading(page, 'Lobby').waitFor();
  await sees(page.getByRole('listitem').first(), 'Brook');
});

// --- Google -------------------------------------------------------------------------------

/** A window where Google's button gives this credential. "good:sanji" is Google's account "sanji". */
async function openWithGoogle(credential: string): Promise<Page> {
  const window = await openWindow();
  await window.addInitScript((given) => Object.assign(window, { googleCredential: given }), credential);
  const page = await window.newPage();
  await page.goto(home);
  await page.getByRole('heading', { level: 1 }).waitFor();
  return page;
}

async function connectGoogle(page: Page, password = strongPassword): Promise<void> {
  await button(page, 'Connect Google').click();
  await fill(page, { 'Your password': password });
  await press(page, 'Continue with Google');
  await inWindow(page).getByText('Google has confirmed that it’s you.').waitFor();
  await press(page, 'Connect Google');
}

test('Google asks for a username the first time, and is joined and taken away in the profile', limit, async () => {
  const page = await openWithGoogle('good:sanji');
  await button(page, 'Sign in').click();
  await button(page, 'Continue with Google').waitFor();
  // Google's frame is light. With our page's dark scheme, the browser paints a white box behind it.
  assert.equal(await inWindow(page).locator('[data-google]').evaluate((holder) => getComputedStyle(holder).colorScheme), 'light');
  await press(page, 'Continue with Google');
  await heading(page, 'Choose a username').waitFor();
  await press(page, 'Close');
  await isGuest(page);
  await button(page, 'Sign in').click();
  await press(page, 'Continue with Google');
  await heading(page, 'Choose a username').waitFor();
  await fill(page, { Username: 'Sanji' });
  await press(page, 'Create account');
  await playsAs(page, 'Sanji');
  assert.equal(await inWindow(page).count(), 0, 'without a password there is no recovery code');

  await openProfile(page, 'Sanji');
  await sees(page, 'Your only way in');
  assert.equal(await button(page, 'New recovery code').count(), 0, 'nothing to recover without a password');
  assert.equal(await button(page, 'Disconnect').count(), 0);
  await button(page, 'Add a password').click();
  await fill(page, { 'New password': strongPassword });
  await press(page, 'Save password');
  await alert(page, 'Confirm with Google first.');
  await page.evaluate(() => Object.assign(window, { googleCredential: 'good:nami' }));
  await press(page, 'Continue with Google');
  await press(page, 'Save password');
  await alert(page, 'Use the Google account that belongs to this player.');
  await page.evaluate(() => Object.assign(window, { googleCredential: 'good:sanji' }));
  await press(page, 'Continue with Google');
  await press(page, 'Save password');
  await saveCode(page);
  await sees(page, 'Your password is saved.');
  assert.equal(await focused(page), 'Change password', 'the same button, with its new name');
  await button(page, 'Disconnect').click();
  await sees(page, 'Google is disconnected.');
  await connectGoogle(page, 'not the right one');
  await alert(page, 'That isn’t your current password.');
  await fill(page, { 'Your password': strongPassword });
  await press(page, 'Connect Google');
  await sees(page, 'Google is connected.');

  // The next time, one click is enough.
  await button(page, 'Sign out').click();
  await isGuest(page);
  await button(page, 'Sign in').click();
  await press(page, 'Continue with Google');
  await playsAs(page, 'Sanji');

  // Nobody else can join the same Google account.
  const other = await openWithGoogle('good:sanji');
  await signUp(other, 'Zoro');
  await openProfile(other, 'Zoro');
  await connectGoogle(other);
  await alert(other, 'That Google account already belongs to another player.');
  await press(other, 'Cancel');

  // Google is enough to delete the account, but only the last click does it.
  await openProfile(page, 'Sanji');
  await button(page, 'Delete my account').click();
  await press(page, 'Continue with Google');
  await sees(page, 'Google has confirmed that it’s you.');
  await press(page, 'Delete my account');
  await isGuest(page);
});

test('a recovery code disconnects Google, and a changed password says to look at it', limit, async () => {
  const page = await openWithGoogle('good:thief');
  const code = await signUp(page, 'Jinbe');
  await openProfile(page, 'Jinbe');
  await connectGoogle(page);
  await sees(page, 'Google is connected.');
  await button(page, 'Change password').click();
  await fill(page, { 'Current password': strongPassword, 'New password': 'nine quiet lanterns' });
  await press(page, 'Save password');
  await sees(page, 'If you didn’t connect Google yourself, disconnect it.');

  const owner = await openPage();
  await openForm(owner);
  await press(owner, 'Forgot your password?');
  await sees(owner, 'If Google was connected, this disconnects it. You can connect it again on your profile.');
  await fill(owner, { Username: 'Jinbe', 'Recovery code': code, 'New password': 'three slow turtles' });
  await press(owner, 'Save new password');
  await saveCode(owner);
  await openProfile(owner, 'Jinbe');
  await button(owner, 'Connect Google').waitFor();
  await page.reload();
  await isGuest(page);
  await button(page, 'Sign in').click();
  await press(page, 'Continue with Google');
  await heading(page, 'Choose a username').waitFor(); // it belongs to nobody any more
});

test('without Google’s script, the username and password still work', limit, async () => {
  const window = await openWindow();
  await window.route('https://accounts.google.com/**', (route) => route.abort());
  const page = await window.newPage();
  const asked: string[] = [];
  page.on('request', (request) => void asked.push(new URL(request.url()).host));
  await page.goto(home);
  await page.getByRole('heading', { level: 1 }).waitFor();
  await until('the start page', async () => (await button(page, 'Sign in').count()) === 1);
  assert.ok(!asked.includes('accounts.google.com'), 'Google hears nothing of anyone who doesn’t sign in');
  await button(page, 'Sign in').click();
  await sees(page, 'Google’s button didn’t load. Check your connection, then open this again.');
  await openForm(page);
  await press(page, 'Create an account');
  await fill(page, { Username: 'Franky', Password: strongPassword });
  await press(page, 'Create account');
  await saveCode(page);
  await playsAs(page, 'Franky');
});
