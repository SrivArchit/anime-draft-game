// npm run dev:phone starts the game server and the page together. The page waits here until
// the game server answers, so nobody who opens the link early gets a page that can't connect,
// and the terminal has no "connection refused" lines while the server loads its matches.

import { existsSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

// The same port as the server and vite.config.ts. Nothing from .env is printed.
const envFile = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
const health = `http://127.0.0.1:${process.env.PORT?.trim() || '4000'}/api/health`;

/** The server opens its port only once its matches are loaded, so any answer means it is ready. */
async function isReady(): Promise<boolean> {
  try {
    await fetch(health, { signal: AbortSignal.timeout(2_000) });
    return true;
  } catch {
    return false;
  }
}

if (!(await isReady())) {
  console.log('Waiting for the game server before starting the page…');
  while (!(await isReady())) await wait(500);
}
console.log('The game server is ready. Starting the page.');
