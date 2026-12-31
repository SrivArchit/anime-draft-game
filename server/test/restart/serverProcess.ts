// The real start-up code in a process of its own, with files in place of MongoDB.
// Tests start this, kill it and start it again.

import { startServer } from '../../src/startServer.ts';
import { makeFileDatabase, type Faults } from './fileDatabase.ts';

const [folder = '', port = '0', faults = '{}'] = process.argv.slice(2);
const database = makeFileDatabase(folder, JSON.parse(faults) as Faults);
// These tests play a whole match in a moment, which the real limits would stop.
const none = { max: Number.MAX_SAFE_INTEGER, perMs: 1 };
const limits = { eventsPerConnection: none, roomsPerAddress: none, joinsPerAddress: none, connectionsPerAddress: none, openPerAddress: Infinity, requestsPerAddress: none, matchesPerAddress: none };
const server = await startServer({ host: '127.0.0.1', port: Number(port), database, trustedProxies: null, retryMs: 200, limits });
console.log(`ready ${server.port}`);
