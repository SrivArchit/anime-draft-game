// Every screen about accounts, for the pictures and the layout checks. Nobody here is in a
// room, so each screen has steps instead: what a player clicks to get there.

import {
  accountReplySchema,
  dailyReplySchema,
  picturesReplySchema,
  towerReplySchema,
  type Account,
  type AccountErrorCode,
  type AccountPicture,
  type Daily,
  type ErrorCode,
  type PublicConfig,
  type Tower,
} from '@anime-draft/shared';
import type { BrowserContext, Page } from 'playwright-core';
import { dailyCount, dailySettings, ranks, titles } from '../../server/src/config/game.ts';
import { button, heading, until } from './browser.ts';
import { roomCode, type Screen } from './madeUpRooms.ts';

/** What the stand-in server says while such a screen is open. */
export type AccountsOnScreen = {
  /** Who is signed in. Null is a guest. */
  account: Account | null;
  hasGoogle?: boolean;
  /** Its answer to everything that the steps send. Without it, everything works. */
  refuses?: AccountErrorCode;
  /** The answer to Create room and Join room. */
  refusesRoom?: ErrorCode;
  /** The daily questions when the page asks for them, and after whatever a step sends. Without one of them, that request fails. */
  daily?: { now?: Daily; then?: Daily };
  /** The same for the Tower. */
  tower?: { now?: Tower; then?: Tower };
  path?: string;
  /** The page has a plain http address, as on the same Wi-Fi. */
  isOnWifi?: boolean;
  steps?: (page: Page) => Promise<void>;
};

const problems: Partial<Record<AccountErrorCode | ErrorCode, string>> = {
  WRONG_SIGN_IN: 'That username and password don’t go together.',
  NAME_TAKEN: 'That name is taken. Choose another one.',
  WEAK_PASSWORD: 'That password is too easy to guess. Choose another one.',
  WRONG_RECOVERY: 'That username and recovery code don’t go together.',
  WRONG_PASSWORD: 'That isn’t your current password.',
  TOO_MANY_TRIES: 'Too many tries. Wait a while and try again.',
  IN_ROOM: 'You’re still in a room, maybe in another tab. Leave it first.',
  NEEDS_USERNAME: 'Choose a username to finish.',
  USERNAME_TAKEN: 'Someone in that room already has that name.',
  ACCOUNT_IN_ROOM: 'You’re already in that room, in another tab or on another device.',
};

const madeUpPicture = (name: string, anime: string, index: number): AccountPicture => ({
  characterId: `made-up-${index}`,
  name,
  anime,
  imageUrl: `https://res.cloudinary.com/demo/image/upload/c_limit,w_480/f_auto,q_auto/v1/${index}`,
});
export const pictures = ['Attack on Titan', 'Bleach', 'Dragon Ball', 'Hunter x Hunter', 'Special Mentions'].flatMap((anime, row) =>
  Array.from({ length: row === 4 ? 3 : 24 }, (_, index) => madeUpPicture(`${anime} character ${index + 1}`, anime, row * 24 + index)),
);

export const signedIn: Account = {
  ...{ username: 'Archit', picture: pictures[30]!, hasPassword: true, hasGoogle: false },
  level: { level: 7, rank: 'challenger', xp: 1_230, from: 1_050, to: 1_400 },
  title: 'by-a-hair',
  titles: ['no-mercy', 'by-a-hair'],
  record: [
    { mode: 'normal', matches: 21, wins: 9 },
    { mode: 'team-duel', matches: 8, wins: 5 },
    { mode: 'mega-draft', matches: 3, wins: 1 },
    { mode: 'bid-war', matches: 0, wins: 0 },
  ],
  tower: { bestFloor: 7, runs: 12 },
};
/** Everything earned, with the largest numbers that fit a long time of playing. */
const veteran: Account = {
  ...signedIn,
  level: { level: 50, rank: 'mythic', xp: 63_700, from: 61_250, to: 63_750 },
  title: 'broke-billionaire',
  titles: titles.map(({ key }) => key),
  record: signedIn.record.map(({ mode }) => ({ mode, matches: 1_234, wins: 1_018 })),
  tower: { bestFloor: 10, runs: 1_234 },
};
/** The widest name that can happen, on an account without a picture or a finished match. */
const longName: Account = {
  ...{ ...signedIn, username: 'WWWWWWWWWWWWWWWW', picture: null },
  level: { level: 1, rank: 'rookie', xp: 0, from: 0, to: 50 },
  title: null,
  titles: [],
  record: signedIn.record.map(({ mode }) => ({ mode, matches: 0, wins: 0 })),
  tower: { bestFloor: 0, runs: 0 },
};
const recoveryCode = 'WWMQQ8ABWMXYZ9CD';
/** Not the real one, and as long as it may be. */
export const testSecretTitle = 'Crown of Test Towers';

const clientId = 'made-up.apps.googleusercontent.com';

/** The part of /api/config about accounts, with the server's own ranks and titles. */
export const makeAccountsConfig = (hasGoogle = false): PublicConfig['accounts'] => ({
  googleClientId: hasGoogle ? clientId : null,
  ranks: ranks.map(({ key, name }) => ({ key, name })),
  titles: titles.map(({ key, name, how }) => ({ key, name, how })),
  daily: { questions: dailyCount, seconds: dailySettings.seconds, xpPerRight: dailySettings.xpPerRight, xpForAll: dailySettings.xpForAll },
});

/** Plays the server for /api/account and /api/daily, by the screen that is open. */
export async function serveAccounts(window: BrowserContext, read: () => AccountsOnScreen | undefined): Promise<void> {
  await window.route('**/api/account**', (route) => respond(route));
  await window.route('**/api/account/**', (route) => respond(route));
  await window.route('**/api/daily**', (route) => respondDaily(route));
  await window.route('**/api/daily/**', (route) => respondDaily(route));
  await window.route('**/api/tower**', (route) => respondTower(route));
  await window.route('**/api/tower/**', (route) => respondTower(route));

  type Route = Parameters<Parameters<BrowserContext['route']>[1]>[0];
  async function respondDaily(route: Route): Promise<void> {
    const { now, then } = read()?.daily ?? {};
    const daily = route.request().method() === 'GET' ? now : then;
    if (daily) return route.fulfill({ json: dailyReplySchema.parse({ ok: true, data: { daily } }) });
    const error = { code: 'TRY_AGAIN', message: 'That didn’t work right now. Try again.' };
    return route.fulfill({ status: 503, json: dailyReplySchema.parse({ ok: false, error }) });
  }

  async function respondTower(route: Route): Promise<void> {
    const { now, then } = read()?.tower ?? {};
    const tower = route.request().method() === 'GET' ? now : then;
    if (tower) return route.fulfill({ json: towerReplySchema.parse({ ok: true, data: { tower } }) });
    const error = { code: 'TRY_AGAIN', message: 'That didn’t work right now. Try again.' };
    return route.fulfill({ status: 503, json: towerReplySchema.parse({ ok: false, error }) });
  }

  async function respond(route: Route): Promise<void> {
    const { account = null, refuses } = read() ?? {};
    const path = new URL(route.request().url()).pathname.replace('/api/account', '');
    if (path === '/pictures') return route.fulfill({ json: picturesReplySchema.parse({ ok: true, data: { pictures } }) });
    const isQuestion = route.request().method() === 'GET';
    if (refuses && !isQuestion) {
      const error = { code: refuses, message: problems[refuses] ?? refuses };
      return route.fulfill({ status: 400, json: accountReplySchema.parse({ ok: false, error }) });
    }
    // Only signing up and choosing a new password make a code.
    const makesCode = path === '/sign-up' || path === '/recover';
    const data = { account: isQuestion ? account : (account ?? signedIn), recoveryCode: makesCode ? recoveryCode : null };
    return route.fulfill({ json: accountReplySchema.parse({ ok: true, data }) });
  }
}

/** The answer to create_room and join_room while such a screen is open. */
export const refuseRoom = (code: ErrorCode) => ({ ok: false, error: { code, message: problems[code] ?? code } });

const openSignIn = async (page: Page) => {
  await button(page, 'Sign in').click();
  await page.getByRole('dialog').waitFor();
};
const openSignUp = async (page: Page) => {
  await openSignIn(page);
  await button(page, 'Create an account').click();
  await heading(page, 'Create an account').waitFor();
};
/** Where Google's button works, it comes before the form. */
const openForm = async (page: Page) => {
  await openSignIn(page);
  await button(page, 'Use a username and password').click();
};
const inWindow = (page: Page) => page.getByRole('dialog');
const send = (page: Page, name: string) => inWindow(page).getByRole('button', { name, exact: true }).click();
const alerts = (page: Page, count: number) => until(`${count} problems`, async () => (await page.getByRole('alert').count()) === count);

async function fill(page: Page, fields: Record<string, string>): Promise<void> {
  for (const [label, text] of Object.entries(fields)) await inWindow(page).getByLabel(label, { exact: true }).fill(text);
}

const screens: ({ name: string } & AccountsOnScreen)[] = [
  // --- The start page ---
  { name: 'account-landing-guest', account: null },
  { name: 'account-landing', account: signedIn },
  { name: 'account-landing-invite', account: signedIn, path: `/room/${roomCode}` },
  { name: 'account-landing-long-name', account: longName },
  {
    name: 'account-landing-name-in-use',
    account: longName,
    refusesRoom: 'USERNAME_TAKEN',
    path: `/room/${roomCode}`,
    steps: async (page) => {
      await button(page, 'Join room').click();
      await alerts(page, 1);
    },
  },
  {
    name: 'account-landing-as-guest',
    account: longName,
    refusesRoom: 'USERNAME_TAKEN',
    path: `/room/${roomCode}`,
    steps: async (page) => {
      await button(page, 'Join room').click();
      await button(page, 'Play as a guest').click();
      await page.getByLabel('Your name').waitFor();
    },
  },
  // --- Signing in ---
  { name: 'account-sign-in', account: null, steps: openSignIn },
  { name: 'account-sign-in-google', account: null, hasGoogle: true, steps: async (page) => (await openSignIn(page), await button(page, 'Continue with Google').waitFor()) },
  { name: 'account-sign-in-form', account: null, hasGoogle: true, steps: openForm },
  {
    name: 'account-sign-in-wrong',
    account: null,
    refuses: 'WRONG_SIGN_IN',
    steps: async (page) => {
      await openSignIn(page);
      await fill(page, { Username: 'Archit', Password: 'not the right one' });
      await send(page, 'Sign in');
      await alerts(page, 1);
    },
  },
  { name: 'account-sign-up', account: null, steps: openSignUp },
  { name: 'account-sign-up-google', account: null, hasGoogle: true, steps: async (page) => (await openForm(page), await button(page, 'Create an account').click(), await heading(page, 'Create an account').waitFor()) },
  {
    name: 'account-sign-up-empty',
    account: null,
    steps: async (page) => {
      await openSignUp(page);
      await send(page, 'Create account');
      await alerts(page, 2);
    },
  },
  {
    name: 'account-sign-up-weak',
    account: null,
    refuses: 'WEAK_PASSWORD',
    steps: async (page) => {
      await openSignUp(page);
      await fill(page, { Username: 'Archit', Password: 'password1' });
      await send(page, 'Create account');
      await alerts(page, 1);
    },
  },
  {
    name: 'account-recovery-code',
    account: null,
    hasGoogle: true,
    steps: async (page) => {
      await openForm(page);
      await button(page, 'Create an account').click();
      await fill(page, { Username: 'Archit', Password: 'seven purple kites' });
      await send(page, 'Create account');
      await page.locator('[data-code]').waitFor();
    },
  },
  {
    name: 'account-recover',
    account: null,
    hasGoogle: true,
    refuses: 'WRONG_RECOVERY',
    steps: async (page) => {
      await openForm(page);
      await send(page, 'Forgot your password?');
      await fill(page, { Username: 'Archit', 'Recovery code': 'K7MP-Q2AB-W4XY-Z9CD', 'New password': 'seven purple kites' });
      await send(page, 'Save new password');
      await alerts(page, 1);
    },
  },
  {
    name: 'account-choose-name',
    account: null,
    hasGoogle: true,
    refuses: 'NEEDS_USERNAME',
    steps: async (page) => {
      await openSignIn(page);
      await button(page, 'Continue with Google').click();
      await heading(page, 'Choose a username').waitFor();
    },
  },
  // --- For everyone ---
  { name: 'account-privacy', account: null, path: '/privacy' },
  { name: 'account-privacy-google', account: signedIn, hasGoogle: true, path: '/privacy', steps: async (page) => void (await page.getByText('Google draws its own').waitFor()) },
  { name: 'account-not-here', account: null, isOnWifi: true, steps: openSignIn },
  // --- The profile ---
  { name: 'account-profile', account: signedIn, path: '/profile' },
  { name: 'account-profile-all-titles', account: veteran, path: '/profile' },
  { name: 'account-profile-secret-title', account: { ...veteran, title: 'secret', titles: [...veteran.titles, 'secret'], secretTitle: testSecretTitle }, path: '/profile' },
  { name: 'account-profile-long-name', account: { ...longName, hasGoogle: true }, hasGoogle: true, path: '/profile' },
  { name: 'account-profile-google', account: signedIn, hasGoogle: true, path: '/profile', steps: async (page) => void (await button(page, 'Connect Google').waitFor()) },
  { name: 'account-profile-google-only', account: { ...signedIn, hasPassword: false, hasGoogle: true }, path: '/profile' },
  {
    name: 'account-picture',
    account: signedIn,
    path: '/profile',
    steps: async (page) => {
      await button(page, 'Change picture').click();
      await page.locator('[data-pictures]').waitFor();
    },
  },
  {
    name: 'account-password',
    account: signedIn,
    refuses: 'WRONG_PASSWORD',
    path: '/profile',
    steps: async (page) => {
      await button(page, 'Change password').click();
      await fill(page, { 'Current password': 'not the right one', 'New password': 'seven purple kites' });
      await send(page, 'Save password');
      await alerts(page, 1);
    },
  },
  {
    name: 'account-password-first',
    account: { ...signedIn, hasPassword: false, hasGoogle: true },
    hasGoogle: true,
    path: '/profile',
    steps: async (page) => {
      await button(page, 'Add a password').click();
      await inWindow(page).getByRole('button', { name: 'Continue with Google' }).waitFor();
    },
  },
  {
    name: 'account-connect-google',
    account: signedIn,
    hasGoogle: true,
    refuses: 'WRONG_PASSWORD',
    path: '/profile',
    steps: async (page) => {
      await button(page, 'Connect Google').click();
      await fill(page, { 'Your password': 'not the right one' });
      await send(page, 'Continue with Google');
      await send(page, 'Connect Google');
      await alerts(page, 1);
    },
  },
  {
    name: 'account-password-changed',
    account: { ...signedIn, hasGoogle: true },
    path: '/profile',
    steps: async (page) => {
      await button(page, 'Change password').click();
      await fill(page, { 'Current password': 'the old one', 'New password': 'seven purple kites' });
      await send(page, 'Save password');
      await inWindow(page).waitFor({ state: 'hidden' });
    },
  },
  {
    name: 'account-new-code',
    account: signedIn,
    refuses: 'WRONG_PASSWORD',
    path: '/profile',
    steps: async (page) => {
      await button(page, 'New recovery code').click();
      await fill(page, { 'Your password': 'not the right one' });
      await send(page, 'Get a new code');
      await alerts(page, 1);
    },
  },
  {
    name: 'account-delete',
    account: signedIn,
    refuses: 'IN_ROOM',
    path: '/profile',
    steps: async (page) => {
      await button(page, 'Delete my account').click();
      await fill(page, { 'Your password': 'seven purple kites' });
      await send(page, 'Delete my account');
      await alerts(page, 1);
    },
  },
  {
    name: 'account-delete-google',
    account: { ...signedIn, hasGoogle: true },
    hasGoogle: true,
    path: '/profile',
    steps: async (page) => {
      await button(page, 'Delete my account').click();
      await inWindow(page).getByRole('button', { name: 'Continue with Google' }).waitFor();
    },
  },
];

/** In the form that the pictures use. */
export const accountScreens: Screen[] = screens.map(({ name, ...accounts }) => ({ name, accounts }));
