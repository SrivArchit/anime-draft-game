import {
  healthSchema,
  publicConfigSchema,
  readShowcaseCategories,
  showcaseSchema,
  type Health,
  type PublicConfig,
  type Showcase,
} from '@anime-draft/shared';
import express, { type ErrorRequestHandler } from 'express';
import { randomInt as cryptoRandomInt } from 'node:crypto';
import type { BlockList } from 'node:net';
import { attributes, clashLabels, dailyCount, dailySettings, lobbyOptions, ranks, reactions, timing, titles } from '../config/game.ts';
import { modes } from '../domain/modes/index.ts';
import { winRules } from '../domain/winRules/index.ts';
import type { RandomInt } from '../domain/match.ts';
import type { AccountService } from '../accounts/accountService.ts';
import type { DailyService } from '../daily/dailyService.ts';
import { errorText } from '../errorText.ts';
import type { CharacterCatalogue } from '../persistence/characterCatalogue.ts';
import { findAddress } from '../sockets/clientAddress.ts';
import { addressLimitMessage } from '../sockets/outgoing.ts';
import type { AddressLimiter } from '../sockets/rateLimiter.ts';
import type { TowerService } from '../tower/towerService.ts';
import { createAccountRouter } from './accounts.ts';
import { createDailyRouter } from './daily.ts';
import { createPageRouter } from './page.ts';
import { createTowerRouter } from './tower.ts';

type AppOptions = {
  catalogue: CharacterCatalogue;
  isDatabaseConnected: () => boolean;
  /** Null while accounts are off. Then nothing here says that there could be any. */
  accounts?: AccountsOnPage | null;
  /** The Tower is there with and without accounts. Only tests leave it out. */
  tower?: { service: TowerService; trustedProxies: BlockList | null } | null;
  /** The folder with the built page. Without one, or while it is empty, the server has only /api. */
  pageFolder?: string | null;
  /** The site's own address, for the picture of a shared link. */
  siteAddress?: string | null;
  /** Counts the requests to the three addresses below, for each address they come from. Missing means no limit. */
  requests?: { limiter: AddressLimiter; trustedProxies: BlockList | null } | null;
  /** Only tests pass this. */
  randomInt?: RandomInt;
};

export type AccountsOnPage = {
  service: AccountService;
  daily: DailyService;
  trustedProxies: BlockList | null;
  /** Null without a Google client ID. */
  google: GoogleButton | null;
};

/** `addresses`: where Google allows the button, such as http://localhost:5173. */
export type GoogleButton = { clientId: string; addresses: string[] };

/** More than the landing page or the lobby shows at once, so that they have others to change to. */
const showcaseSize = 12;

export function createApp({ catalogue, isDatabaseConnected, accounts = null, tower = null, pageFolder = null, siteAddress = null, requests = null, randomInt = cryptoRandomInt }: AppOptions) {
  const app = express();
  app.disable('x-powered-by');

  if (requests) {
    const { limiter, trustedProxies } = requests;
    app.use(['/api/health', '/api/config', '/api/showcase'], ({ socket, headers }, response, next) => {
      const { key } = findAddress({ remoteAddress: socket.remoteAddress, forwardedFor: headers['x-forwarded-for'] }, trustedProxies);
      if (limiter.allow(key)) return next();
      response.status(429).json({ error: { code: 'RATE_LIMITED', message: addressLimitMessage } });
    });
  }

  app.get('/api/health', (_request, response) => {
    const connected = isDatabaseConnected();
    const health: Health = {
      status: connected ? 'ok' : 'degraded',
      database: connected ? 'connected' : 'disconnected',
      characters: catalogue.characters.length,
    };
    response.status(connected ? 200 : 503).json(healthSchema.parse(health));
  });

  app.get('/api/config', (request, response) => {
    const config: PublicConfig = {
      // Copy fields by name. Spreading the whole attribute would leak its weight.
      attributes: attributes.map(({ key, name, description, kanji, short, clashNote }) => ({
        key,
        name,
        description,
        kanji,
        short,
        clashNote: clashNote ?? null,
      })),
      animeCategories: catalogue.categories,
      modes: modes.map(({ key, name, description, seats, fillsEverySeat, players, hasVote, minPool, cards }) => ({
        key,
        name,
        description,
        seats: [...seats],
        fillsEverySeat,
        minPlayers: players.min,
        maxPlayers: players.max,
        hasVote,
        minPool,
        lookSeconds: cards.from === 'open' ? cards.lookSeconds : null,
      })),
      winRules: winRules.map(({ key, name, description, notice }) => ({ key, name, description, notice })),
      // Only the names. The gaps that decide a label stay on the server.
      clashLabels: clashLabels.map(({ key, name, phrase }) => ({ key, name, phrase })),
      reactions: { emoji: [...reactions.emoji], gapSeconds: reactions.gapMs / 1_000 },
      lobbyOptions,
      reconnectSeconds: timing.graceMs / 1_000,
      rematchSeatSeconds: timing.resultsSeatMs / 1_000,
      voteSeconds: timing.voteMs / 1_000,
      ...(accounts
        ? {
            accounts: {
              googleClientId: findGoogleButton(accounts.google, request.headers.host),
              ranks: ranks.map(({ key, name }) => ({ key, name })),
              titles: titles.map(({ key, name, how }) => ({ key, name, how })),
              daily: { questions: dailyCount, seconds: dailySettings.seconds, xpPerRight: dailySettings.xpPerRight, xpForAll: dailySettings.xpForAll },
            },
          }
        : {}),
    };
    response.json(publicConfigSchema.parse(config));
  });

  app.get('/api/showcase', (request, response) => {
    // The lobby asks for the anime that its room has ticked. The landing page asks for all.
    const chosen = readShowcaseCategories(request.query.categories);
    const visible = catalogue.characters.filter(
      ({ isHidden, categoryKey }) => !isHidden && (chosen === null || chosen.has(categoryKey)),
    );
    const showcase: Showcase = {
      // Copy fields by name. The whole character would leak its ratings.
      characters: takeRandom(visible, showcaseSize, randomInt).map(({ slug, name, anime, imageUrl }) => ({
        characterId: slug,
        name,
        anime,
        imageUrl,
      })),
    };
    response.json(showcaseSchema.parse(showcase));
  });

  if (accounts) {
    const { service, daily, trustedProxies } = accounts;
    app.use('/api/account', createAccountRouter({ accounts: service, trustedProxies }));
    app.use('/api/daily', createDailyRouter({ daily, trustedProxies }));
  }
  if (tower) app.use('/api/tower', createTowerRouter({ tower: tower.service, trustedProxies: tower.trustedProxies }));

  app.use('/api', (_request, response) => {
    response.status(404).json({ error: { code: 'NOT_FOUND', message: 'There is no such endpoint.' } });
  });

  const page = pageFolder && createPageRouter(pageFolder, siteAddress);
  if (page) app.use(page);

  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    console.error(errorText(error));
    response.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Something went wrong on the server.' } });
  };
  app.use(handleError);

  return app;
}

/** Google's button works only on the addresses that its settings list, so elsewhere the page doesn't show it. */
const findGoogleButton = (google: GoogleButton | null, host = ''): string | null =>
  google?.addresses.some((address) => new URL(address).host === host.toLowerCase()) ? google.clientId : null;

/** Up to `count` different items, in a random order. */
function takeRandom<Item>(items: readonly Item[], count: number, randomInt: RandomInt): Item[] {
  const left = [...items];
  const taken: Item[] = [];
  while (taken.length < count && left.length > 0) taken.push(...left.splice(randomInt(left.length), 1));
  return taken;
}
