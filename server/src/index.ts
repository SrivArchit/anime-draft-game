import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readDatabaseName, requireDatabaseName } from './config/databaseName.ts';
import { readAccounts, readAttributeWeights, readGoogle, readHandover, readHost, readMongoUri, readPort, readSecretTitle, readSiteAddress, readStatusLine, readTrustedProxies, SetupError } from './config/env.ts';
import { assertValidAttributes, attributes as configured, withWeights } from './config/game.ts';
import { errorText } from './errorText.ts';
import { createAccountIndexes, createMongoAccountStore } from './persistence/accountStore.ts';
import { loadCatalogue } from './persistence/characterCatalogue.ts';
import { connectDatabase, disconnectDatabase, isDatabaseConnected } from './persistence/database.ts';
import { createDailyIndexes, createMongoDailyStore } from './persistence/dailyStore.ts';
import { createFlagIndexes, createMongoFlagStore } from './persistence/flagStore.ts';
import { createMongoHolderStore } from './persistence/holderStore.ts';
import { createGameIndexes, createMongoMatchStore } from './persistence/matchStore.ts';
import { createMongoTowerStore, createTowerIndexes } from './persistence/towerStore.ts';
import { createMongoXpStore, createXpIndexes } from './persistence/xpStore.ts';
import { startServer, type Database } from './startServer.ts';

/** What npm run build makes. */
const pageFolder = fileURLToPath(new URL('../../client/dist/', import.meta.url));

// Without this, Node stops the server in the same way but prints the whole error.
process.on('uncaughtException', (error) => {
  console.error(errorText(error));
  process.exit(1);
});

try {
  await start();
} catch (error) {
  console.error(error instanceof SetupError ? `\n${error.message}\n` : errorText(error));
  process.exit(1);
}

async function start() {
  // A wrong setting stops the server here. Trying again would not fix it.
  const weights = readAttributeWeights();
  const attributes = withWeights(configured, weights);
  assertValidAttributes(attributes);
  const host = readHost();
  const port = readPort();
  const mongoUri = readMongoUri();
  const hasHandover = readHandover();
  if (hasHandover) requireDatabaseName(mongoUri);
  console.log(`Database: ${readDatabaseName(mongoUri)}.`);
  const trustedProxies = readTrustedProxies();
  const hasStatusLine = readStatusLine();
  const siteAddress = readSiteAddress();
  const secretTitle = readSecretTitle();
  const hasAccounts = readAccounts();
  const google = hasAccounts ? readGoogle() : null;
  // Google's library is loaded only by a server that uses it.
  const check = google && (await import('./accounts/google.ts')).createGoogleCheck(google.clientId);
  const accounts = hasAccounts ? { google: google && check && { ...google, check } } : null;

  const mongo: Database = {
    async connect() {
      await connectDatabase(mongoUri);
      await createGameIndexes();
      await createFlagIndexes();
      await createTowerIndexes();
      if (hasAccounts) {
        await createAccountIndexes();
        await createXpIndexes();
        await createDailyIndexes();
      }
    },
    disconnect: disconnectDatabase,
    isConnected: isDatabaseConnected,
    loadCatalogue,
    store: createMongoMatchStore(),
    flags: createMongoFlagStore(),
    tower: createMongoTowerStore(),
    accounts: createMongoAccountStore(),
    xp: createMongoXpStore(),
    daily: createMongoDailyStore(),
    holder: createMongoHolderStore(),
  };

  const server = await startServer({ host, port, database: mongo, attributes, trustedProxies, accounts, secretTitle, hasStatusLine, pageFolder, siteAddress, handover: hasHandover ? { end: () => process.exit(1) } : null });
  if (server.characterCount === 0) {
    console.warn('There are no characters yet. Run "npm run characters:sample" to load the sample.');
  }
  if (server.matchCount > 0) console.log(`Saved matches loaded: ${server.matchCount}.`);
  console.log(`Server ready on ${host}, port ${server.port}, with ${server.characterCount} characters.`);
  console.log(weights ? 'Attribute weights: yours, from .env.' : 'Attribute weights: all equal, because .env has none.');
  if (hasAccounts) console.log(`Accounts are on, ${google ? 'with' : 'without'} Google.`);
  if (existsSync(`${pageFolder}index.html`)) console.log('The built page, client/dist, is served too.');
  if (hasHandover) console.log('Handover is on: the next server gets the matches from this one.');
  if (hasStatusLine) console.log('A status line follows every minute. README.md says how to read it.');

  const stop = async () => {
    await server.shutDown();
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
