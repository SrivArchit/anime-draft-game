// /api/tower: checks each request, finds out who sent it, and calls the Tower's service. No
// rule about the game belongs here.

import {
  giveUpSchema,
  placeCardSchema,
  startFightSchema,
  startRunSchema,
  towerReplySchema,
  towerTokenHeader,
  towerTokenSchema,
  type TowerErrorCode,
  type TowerReply,
} from '@anime-draft/shared';
import express, { Router, type ErrorRequestHandler, type Request, type Response } from 'express';
import type { BlockList } from 'node:net';
import type { z } from 'zod';
import { readCookie } from '../accounts/cookie.ts';
import { isSafeForPasswords, readOwnPage } from '../accounts/ownPage.ts';
import { errorText } from '../errorText.ts';
import { findAddress } from '../sockets/clientAddress.ts';
import type { Climber, TowerResult, TowerService } from '../tower/towerService.ts';

type RouterOptions = { tower: TowerService; trustedProxies: BlockList | null };

/** Record makes TypeScript report any code that has no message. */
const problems: Record<TowerErrorCode, { status: number; message: string }> = {
  INVALID_REQUEST: { status: 400, message: 'That request was not valid.' },
  WRONG_PAGE: { status: 403, message: 'That request came from another page.' },
  NOT_SECURE: { status: 403, message: 'Signed in, the Tower doesn’t work on this address, because it isn’t encrypted. Open the game on an https address.' },
  NOT_SIGNED_IN: { status: 401, message: 'You’re no longer signed in. Sign in again, or climb as a guest.' },
  TOO_FEW_CHARACTERS: { status: 503, message: 'The game has too few characters for the Tower.' },
  TOO_MANY_RUNS: { status: 429, message: 'Too many climbs started from your network. Try again in a while.' },
  TOO_MANY_TRIES: { status: 429, message: 'Too many tries. Wait a while and try again.' },
  TRY_AGAIN: { status: 503, message: 'That didn’t work right now. Try again.' },
};

export function createTowerRouter({ tower, trustedProxies }: RouterOptions): Router {
  const router = Router();
  const addressOf = (request: Request) =>
    findAddress({ remoteAddress: request.socket.remoteAddress, forwardedFor: request.headers['x-forwarded-for'] }, trustedProxies).key;

  /** Null if the guest's token isn't one that our page makes. With a token, the cookie doesn't count. */
  function findClimber(request: Request): Climber | null {
    const address = addressOf(request);
    const header = request.headers[towerTokenHeader];
    if (header === undefined) return { address, signInToken: readCookie(request.headers)?.token ?? null };
    const token = towerTokenSchema.safeParse(header);
    return token.success ? { address, guestToken: token.data } : null;
  }

  function refuse(response: Response, code: TowerErrorCode): void {
    const { status, message } = problems[code];
    const reply: TowerReply = { ok: false, error: { code, message } };
    response.status(status).json(towerReplySchema.parse(reply));
  }

  const refuseInvalid = (request: Request, response: Response) => refuse(response, tower.allowRequest(addressOf(request)) ? 'INVALID_REQUEST' : 'TOO_MANY_TRIES');

  function answer(response: Response, result: TowerResult): void {
    if (!result.ok) return refuse(response, result.code);
    // The strict schema stops any field that isn't meant for the player.
    response.json(towerReplySchema.parse({ ok: true, data: { tower: result.tower } }));
  }

  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store'); // never kept by the browser or anything in between
    next();
  });

  router.get('/', async (request, response) => {
    const climber = findClimber(request);
    if (!climber) return refuseInvalid(request, response);
    answer(response, await tower.read(climber));
  });

  // Before anything else is read. A guest has no cookie that another network could steal, and
  // their token opens only this run, so they can also play on a plain http address in the Wi-Fi.
  router.post('/*path', (request, response, next) => {
    const page = readOwnPage(request.headers);
    if (!page) return refuse(response, 'WRONG_PAGE');
    if (request.headers[towerTokenHeader] === undefined && !isSafeForPasswords(page)) return refuse(response, 'NOT_SECURE');
    next();
  });
  router.use(express.json({ limit: '10kb' }));

  function post<T>(path: string, schema: z.ZodType<T>, act: (climber: Climber, payload: T) => Promise<TowerResult>): void {
    router.post(path, async (request, response) => {
      const climber = findClimber(request);
      const payload = schema.safeParse(request.body);
      if (!climber || !payload.success) return refuseInvalid(request, response);
      answer(response, await act(climber, payload.data));
    });
  }

  post('/start', startRunSchema, tower.start);
  post('/place', placeCardSchema, tower.place);
  post('/fight', startFightSchema, tower.fight);
  post('/give-up', giveUpSchema, tower.giveUp);

  // A broken or huge body lands here. What someone sent is never logged.
  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    const isAboutBody = typeof error === 'object' && error !== null && 'type' in error && 'status' in error;
    if (isAboutBody) return refuse(response, 'INVALID_REQUEST');
    console.error('A request about the Tower failed.', errorText(error));
    refuse(response, 'TRY_AGAIN');
  };
  router.use(handleError);

  return router;
}
