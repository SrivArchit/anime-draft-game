// /api/daily: checks each request, reads the cookie, and calls the daily service. No rule
// about the questions belongs here.

import {
  answerQuestionSchema,
  dailyReplySchema,
  feelsWrongSchema,
  nextQuestionSchema,
  type DailyErrorCode,
  type DailyReply,
} from '@anime-draft/shared';
import express, { Router, type ErrorRequestHandler, type Request, type Response } from 'express';
import type { BlockList } from 'node:net';
import type { z } from 'zod';
import { readCookie } from '../accounts/cookie.ts';
import { isSafeForPasswords, readOwnPage } from '../accounts/ownPage.ts';
import type { DailyResult, DailyService } from '../daily/dailyService.ts';
import { errorText } from '../errorText.ts';
import { findAddress } from '../sockets/clientAddress.ts';

type RouterOptions = { daily: DailyService; trustedProxies: BlockList | null };

/** Record makes TypeScript report any code that has no message. */
const problems: Record<DailyErrorCode, { status: number; message: string }> = {
  INVALID_REQUEST: { status: 400, message: 'That request was not valid.' },
  WRONG_PAGE: { status: 403, message: 'That request came from another page.' },
  NOT_SECURE: { status: 403, message: 'The daily questions don’t work on this address, because it isn’t encrypted. Open the game on an https address.' },
  NOT_SIGNED_IN: { status: 401, message: 'You’re no longer signed in. Sign in again.' },
  DAY_OVER: { status: 409, message: 'A new day has started, with new questions.' },
  NOT_ANSWERED: { status: 409, message: 'Only a question you answered can feel wrong.' },
  NO_QUESTIONS: { status: 503, message: 'There are too few characters for today’s questions.' },
  TOO_MANY_TRIES: { status: 429, message: 'Too many tries. Wait a while and try again.' },
  TRY_AGAIN: { status: 503, message: 'That didn’t work right now. Try again.' },
};

export function createDailyRouter({ daily, trustedProxies }: RouterOptions): Router {
  const router = Router();
  const addressOf = (request: Request) =>
    findAddress({ remoteAddress: request.socket.remoteAddress, forwardedFor: request.headers['x-forwarded-for'] }, trustedProxies).key;
  const tokenOf = (request: Request) => readCookie(request.headers)?.token ?? null;

  function refuse(response: Response, code: DailyErrorCode): void {
    const { status, message } = problems[code];
    const reply: DailyReply = { ok: false, error: { code, message } };
    response.status(status).json(dailyReplySchema.parse(reply));
  }

  function answer(response: Response, result: DailyResult): void {
    if (!result.ok) return refuse(response, result.code);
    // The strict schema stops any field that isn't meant for the player.
    response.json(dailyReplySchema.parse({ ok: true, data: { daily: result.daily } }));
  }

  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store'); // never kept by the browser or anything in between
    next();
  });

  router.get('/', async (request, response) => answer(response, await daily.read(addressOf(request), tokenOf(request))));

  // The same two checks as for every change to an account, and before anything else is read.
  router.post('/*path', (request, response, next) => {
    const page = readOwnPage(request.headers);
    if (!page) return refuse(response, 'WRONG_PAGE');
    if (!isSafeForPasswords(page)) return refuse(response, 'NOT_SECURE');
    next();
  });
  router.use(express.json({ limit: '10kb' }));

  function post<T>(path: string, schema: z.ZodType<T>, act: (address: string, token: string | null, payload: T) => Promise<DailyResult>): void {
    router.post(path, async (request, response) => {
      const payload = schema.safeParse(request.body);
      if (!payload.success) return refuse(response, daily.allowRequest(addressOf(request)) ? 'INVALID_REQUEST' : 'TOO_MANY_TRIES');
      answer(response, await act(addressOf(request), tokenOf(request), payload.data));
    });
  }

  post('/next', nextQuestionSchema, daily.next);
  post('/answer', answerQuestionSchema, daily.answer);
  post('/feels-wrong', feelsWrongSchema, daily.feelsWrong);

  // A broken or huge body lands here. As in accounts.ts, what someone sent is never logged.
  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    const isAboutBody = typeof error === 'object' && error !== null && 'type' in error && 'status' in error;
    if (isAboutBody) return refuse(response, 'INVALID_REQUEST');
    console.error('A request about the daily questions failed.', errorText(error));
    refuse(response, 'TRY_AGAIN');
  };
  router.use(handleError);

  return router;
}
