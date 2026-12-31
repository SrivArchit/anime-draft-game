import { liveDatabase, readDatabaseName, withDatabase } from '../src/config/databaseName.ts';
import { readMongoUri } from '../src/config/env.ts';
import { connectDatabase } from '../src/persistence/database.ts';

/**
 * Connects a script to the database in .env, or with --live to the site's own one in the same
 * cluster. It says which one before it connects.
 */
export async function connectTo(isLive: boolean): Promise<void> {
  const own = readMongoUri();
  const uri = isLive ? withDatabase(own, liveDatabase) : own;
  console.log(`\nDatabase: ${readDatabaseName(uri)}${isLive ? ' (the site)' : ''}.`);
  await connectDatabase(uri);
}
