import { healthSchema, publicConfigSchema, type Health, type PublicConfig } from '@anime-draft/shared';
import express, { type ErrorRequestHandler } from 'express';
import { attributes, lobbyOptions, timing } from '../config/game.ts';
import { errorText } from '../errorText.ts';
import type { CharacterCatalogue } from '../persistence/characterCatalogue.ts';

type AppOptions = {
  catalogue: CharacterCatalogue;
  isDatabaseConnected: () => boolean;
};

export function createApp({ catalogue, isDatabaseConnected }: AppOptions) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_request, response) => {
    const connected = isDatabaseConnected();
    const health: Health = {
      status: connected ? 'ok' : 'degraded',
      database: connected ? 'connected' : 'disconnected',
      characters: catalogue.characters.length,
    };
    response.status(connected ? 200 : 503).json(healthSchema.parse(health));
  });

  app.get('/api/config', (_request, response) => {
    const config: PublicConfig = {
      // Copy fields by name. Spreading the whole attribute would leak its weight.
      attributes: attributes.map(({ key, name, description, kanji }) => ({ key, name, description, kanji })),
      animeCategories: catalogue.categories,
      lobbyOptions,
      reconnectSeconds: timing.graceMs / 1_000,
    };
    response.json(publicConfigSchema.parse(config));
  });

  app.use('/api', (_request, response) => {
    response.status(404).json({ error: { code: 'NOT_FOUND', message: 'There is no such endpoint.' } });
  });

  const handleError: ErrorRequestHandler = (error, _request, response, _next) => {
    console.error(errorText(error));
    response.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Something went wrong on the server.' } });
  };
  app.use(handleError);

  return app;
}
