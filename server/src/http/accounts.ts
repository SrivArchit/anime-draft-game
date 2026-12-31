// /api/account: checks each request, reads and sets the cookie, and calls the account
// service. No rule about accounts belongs here.

import {
  accountReplySchema,
  changePasswordSchema,
  choosePictureSchema,
  chooseTitleSchema,
  connectGoogleSchema,
  deleteAccountSchema,
  emptyRequestSchema,
  googleSignInSchema,
  newRecoveryCodeSchema,
  picturesReplySchema,
  recoverSchema,
  signInSchema,
  signUpSchema,
  type AccountErrorCode,
  type AccountReply,
  type PicturesReply,
} from '@anime-draft/shared';
import express, { Router, type ErrorRequestHandler, type Request, type Response } from 'express';
import type { BlockList } from 'node:net';
import type { z } from 'zod';
import type { AccountResult, AccountService } from '../accounts/accountService.ts';
import { clearCookie, readCookie, writeCookie } from '../accounts/cookie.ts';
import { isSafeForPasswords, readOwnPage } from '../accounts/ownPage.ts';
import { accountSettings } from '../config/game.ts';
import { errorText } from '../errorText.ts';
import { findAddress } from '../sockets/clientAddress.ts';

type RouterOptions = { accounts: AccountService; trustedProxies: BlockList | null };

/** Record makes TypeScript report any code that has no message. */
const problems: Record<AccountErrorCode, { status: number; message: string }> = {
  INVALID_REQUEST: { status: 400, message: 'That request was not valid.' },
  WRONG_PAGE: { status: 403, message: 'That request came from another page.' },
  NOT_SECURE: { status: 403, message: 'Signing in doesn’t work on this address, because it isn’t encrypted. Open the game on an https address.' },
  NOT_SIGNED_IN: { status: 401, message: 'You’re no longer signed in. Sign in again.' },
  WRONG_SIGN_IN: { status: 401, message: 'That username and password don’t go together.' },
  WRONG_PASSWORD: { status: 401, message: 'That isn’t your current password.' },
  WRONG_RECOVERY: { status: 401, message: 'That username and recovery code don’t go together.' },
  WEAK_PASSWORD: { status: 400, message: 'That password is too easy to guess. Choose another one.' },
  NAME_TAKEN: { status: 409, message: 'That name is taken. Choose another one.' },
  NEEDS_USERNAME: { status: 409, message: 'Choose a username to finish.' },
  WRONG_GOOGLE: { status: 401, message: 'That didn’t work with Google. Try again.' },
  GOOGLE_TAKEN: { status: 409, message: 'That Google account already belongs to another player.' },
  LAST_WAY: { status: 409, message: 'Add a password first. Otherwise you couldn’t sign in any more.' },
  UNKNOWN_PICTURE: { status: 400, message: 'That picture isn’t available.' },
  TITLE_NOT_EARNED: { status: 409, message: 'You haven’t earned that title yet.' },
  IN_ROOM: { status: 409, message: 'You’re still in a room, maybe in another tab. Leave it first.' },
  TOO_MANY_TRIES: { status: 429, message: 'Too many tries. Wait a while and try again.' },
  BUSY: { status: 503, message: 'Many people are signing in right now. Try again in a moment.' },
  TRY_AGAIN: { status: 503, message: 'That didn’t work right now. Try again.' },
};

export function createAccountRouter({ accounts, trustedProxies }: RouterOptions): Router {
  const router = Router();
  const addressOf = (request: Request) =>
    findAddress({ remoteAddress: request.socket.remoteAddress, forwardedFor: request.headers['x-forwarded-for'] }, trustedProxies).key;
  const tokenOf = (request: Request) => readCookie(request.headers)?.token ?? null;

  function refuse(response: Response, code: AccountErrorCode): void {
    const { status, message } = problems[code];
    const reply: AccountReply = { ok: false, error: { code, message } };
    response.status(status).json(accountReplySchema.parse(reply));
  }

  /** `isSecure`: whether the browser reached us over https, which decides the cookie's name. */
  function answer(response: Response, result: AccountResult, isSecure: boolean): void {
    if (!result.ok) return refuse(response, result.code);
    const { account, token, recoveryCode = null } = result;
    // Checked first. The strict schema stops any field that isn't meant for the player.
    const reply = accountReplySchema.parse({ ok: true, data: { account, recoveryCode } });
    if (token === null) response.append('Set-Cookie', clearCookie(isSecure));
    else if (token !== undefined) response.append('Set-Cookie', writeCookie({ token, isSecure }, accountSettings.signInMs));
    response.json(reply);
  }

  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store'); // never kept by the browser or anything in between
    next();
  });

  // --- Reading. It changes nothing, and other websites can't see the answer --------------

  router.get('/', async (request, response) => {
    const cookie = readCookie(request.headers);
    answer(response, await accounts.read(addressOf(request), cookie?.token ?? null), cookie?.isSecure ?? false);
  });

  router.get('/pictures', (request, response) => {
    if (!accounts.allowRequest(addressOf(request))) return refuse(response, 'TOO_MANY_TRIES');
    const reply: PicturesReply = { ok: true, data: { pictures: accounts.listPictures() } };
    response.json(picturesReplySchema.parse(reply));
  });

  // --- Changing something. Only from our own page, and never over plain http --------------

  router.post('/*path', (request, response, next) => {
    const page = readOwnPage(request.headers);
    if (!page) return refuse(response, 'WRONG_PAGE');
    if (!isSafeForPasswords(page)) return refuse(response, 'NOT_SECURE');
    response.locals.isSecure = page.protocol === 'https:';
    next();
  });
  // Only after those checks, so that nobody else can make the server read anything.
  router.use(express.json({ limit: '10kb' }));

  function post<T>(path: string, schema: z.ZodType<T>, act: (address: string, payload: T, token: string | null) => Promise<AccountResult>): void {
    router.post(path, async (request, response) => {
      const payload = schema.safeParse(request.body);
      if (!payload.success) {
        return refuse(response, accounts.allowRequest(addressOf(request)) ? 'INVALID_REQUEST' : 'TOO_MANY_TRIES');
      }
      answer(response, await act(addressOf(request), payload.data, tokenOf(request)), response.locals.isSecure === true);
    });
  }

  post('/sign-up', signUpSchema, (address, payload) => accounts.signUp(address, payload));
  post('/sign-in', signInSchema, (address, payload) => accounts.signIn(address, payload));
  post('/google', googleSignInSchema, (address, payload) => accounts.signInWithGoogle(address, payload));
  post('/recover', recoverSchema, (address, payload) => accounts.recover(address, payload));
  post('/sign-out', emptyRequestSchema, (address, _payload, token) => accounts.signOut(address, token));
  post('/sign-out-everywhere', emptyRequestSchema, (address, _payload, token) => accounts.signOutEverywhere(address, token));
  post('/picture', choosePictureSchema, (address, payload, token) => accounts.choosePicture(address, token, payload));
  post('/title', chooseTitleSchema, (address, payload, token) => accounts.chooseTitle(address, token, payload));
  post('/password', changePasswordSchema, (address, payload, token) => accounts.changePassword(address, token, payload));
  post('/recovery-code', newRecoveryCodeSchema, (address, payload, token) => accounts.renewRecoveryCode(address, token, payload));
  post('/connect-google', connectGoogleSchema, (address, payload, token) => accounts.connectGoogle(address, token, payload));
  post('/disconnect-google', emptyRequestSchema, (address, _payload, token) => accounts.disconnectGoogle(address, token));
  post('/delete', deleteAccountSchema, (address, payload, token) => accounts.deleteAccount(address, token, payload));

  // A broken or huge body lands here. Node quotes a broken one in its error text, and there
  // can be a password in it, so such an error is never logged.
  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    const isAboutBody = typeof error === 'object' && error !== null && 'type' in error && 'status' in error;
    if (isAboutBody) return refuse(response, 'INVALID_REQUEST');
    console.error('An account request failed.', errorText(error));
    refuse(response, 'TRY_AGAIN');
  };
  router.use(handleError);

  return router;
}
