import { createServer } from 'node:http';
import { readMongoUri, readPort, SetupError } from './config/env.ts';
import { assertValidAttributes, attributes } from './config/game.ts';
import { createApp } from './http/app.ts';
import { loadCatalogue } from './persistence/characterCatalogue.ts';
import { connectDatabase, disconnectDatabase, isDatabaseConnected } from './persistence/database.ts';
import { createGameIndexes, createMongoMatchStore } from './persistence/matchStore.ts';
import { createMatchSaver } from './rooms/matchSaver.ts';
import { createSocketServer, scheduleWithTimeout } from './sockets/socketServer.ts';

try {
  await start();
} catch (error) {
  console.error(error instanceof SetupError ? `\n${error.message}\n` : error);
  process.exit(1);
}

async function start() {
  assertValidAttributes(attributes);
  const port = readPort();

  await connectDatabase(readMongoUri());
  await createGameIndexes();
  const catalogue = await loadCatalogue();
  if (catalogue.characters.length === 0) {
    console.warn('There are no characters yet. Run "npm run characters:sample" to load the sample.');
  }

  const httpServer = createServer(createApp({ catalogue, isDatabaseConnected }));
  const saver = createMatchSaver({ store: createMongoMatchStore(), now: Date.now, schedule: scheduleWithTimeout });
  const { io } = createSocketServer(httpServer, { catalogue, saver });

  httpServer.once('error', (error: NodeJS.ErrnoException) => {
    const inUse = error.code === 'EADDRINUSE';
    console.error(inUse ? `\nPort ${port} is already in use. Close the other program or change PORT in .env.\n` : error);
    process.exit(1);
  });
  httpServer.listen(port, () => {
    console.log(`Server ready on http://localhost:${port} with ${catalogue.characters.length} characters.`);
  });

  const stop = async () => {
    await io.close(); // also closes the HTTP server
    await disconnectDatabase();
    process.exit(0);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
