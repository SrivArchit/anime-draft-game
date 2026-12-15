// The real start-up code in a process of its own, with files in place of MongoDB.
// Tests start this, kill it and start it again.

import { startServer } from '../../src/startServer.ts';
import { makeFileDatabase, type Faults } from './fileDatabase.ts';

const [folder = '', port = '0', faults = '{}'] = process.argv.slice(2);
const database = makeFileDatabase(folder, JSON.parse(faults) as Faults);
const server = await startServer({ port: Number(port), database, retryMs: 200 });
console.log(`ready ${server.port}`);
