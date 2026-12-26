import { readHost, readMongoUri, readPort, readStatusLine, readTrustedProxies, SetupError } from './config/env.ts';
import { assertValidAttributes, attributes } from './config/game.ts';
import { errorText } from './errorText.ts';
import { loadCatalogue } from './persistence/characterCatalogue.ts';
import { connectDatabase, disconnectDatabase, isDatabaseConnected } from './persistence/database.ts';
import { createFlagIndexes, createMongoFlagStore } from './persistence/flagStore.ts';
import { createGameIndexes, createMongoMatchStore } from './persistence/matchStore.ts';
import { startServer, type Database } from './startServer.ts';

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
  assertValidAttributes(attributes);
  const host = readHost();
  const port = readPort();
  const mongoUri = readMongoUri();
  const trustedProxies = readTrustedProxies();
  const hasStatusLine = readStatusLine();

  const mongo: Database = {
    async connect() {
      await connectDatabase(mongoUri);
      await createGameIndexes();
      await createFlagIndexes();
    },
    disconnect: disconnectDatabase,
    isConnected: isDatabaseConnected,
    loadCatalogue,
    store: createMongoMatchStore(),
    flags: createMongoFlagStore(),
  };

  const server = await startServer({ host, port, database: mongo, trustedProxies, hasStatusLine });
  if (server.characterCount === 0) {
    console.warn('There are no characters yet. Run "npm run characters:sample" to load the sample.');
  }
  if (server.matchCount > 0) console.log(`Saved matches loaded: ${server.matchCount}.`);
  console.log(`Server ready on ${host}, port ${server.port}, with ${server.characterCount} characters.`);
  if (hasStatusLine) console.log('A status line follows every minute. README.md says how to read it.');

  const stop = async () => {
    await server.shutDown();
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
