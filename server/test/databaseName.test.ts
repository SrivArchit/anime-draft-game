import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { liveDatabase, readDatabaseName, requireDatabaseName, withDatabase } from '../src/config/databaseName.ts';

const user = 'mongodb+srv://archer:s3cret%2F@cluster0.abcde.mongodb.net';

test('the name is read from every form of the address', () => {
  assert.equal(readDatabaseName(`${user}/anime-draft?retryWrites=true&w=majority`), 'anime-draft');
  assert.equal(readDatabaseName(`${user}/anime-draft`), 'anime-draft');
  for (const none of [user, `${user}/`, `${user}/?w=majority`, `${user}?w=majority`]) assert.equal(readDatabaseName(none), 'test');
  assert.equal(readDatabaseName('mongodb://a:b@one:27017,two:27017/games?replicaSet=x'), 'games');
});

test('--live changes only the name', () => {
  assert.equal(withDatabase(`${user}/anime-draft?retryWrites=true`, liveDatabase), `${user}/anime-draft-live?retryWrites=true`);
  assert.equal(withDatabase(`${user}?w=majority`, liveDatabase), `${user}/anime-draft-live?w=majority`);
  assert.equal(withDatabase(user, liveDatabase), `${user}/anime-draft-live`);
});

test('with a handover, an address without a name is refused, and nothing of it is repeated', () => {
  for (const none of [user, `${user}/`, `${user}/?w=majority`, `${user}?w=majority`]) {
    assert.throws(() => requireDatabaseName(none), (error: Error) => /needs \/anime-draft-live before the question mark/.test(error.message) && !/archer|s3cret|cluster0/.test(error.message));
  }
  requireDatabaseName(`${user}/anime-draft-live?w=majority`);
});

/** Starts the real server with an address where nothing answers, and returns what it says first. */
function startServer(mongoUri: string, handover: string): Promise<{ text: string; code: number | null }> {
  const server = spawn(process.execPath, [fileURLToPath(new URL('../src/index.ts', import.meta.url))], { env: { ...process.env, MONGODB_URI: mongoUri, HANDOVER: handover } });
  let text = '';
  const listen = (data: Buffer) => {
    text += data.toString();
    if (/Database: /.test(text)) server.kill(); // it got past the check, and would now try to connect forever
  };
  server.stdout.on('data', listen);
  server.stderr.on('data', listen);
  return new Promise((resolve) => server.once('close', (code) => resolve({ text, code })));
}

test('the server doesn’t start with a handover and no database name, and otherwise as before', { timeout: 30_000 }, async () => {
  const [refused, named, atHome] = await Promise.all([
    startServer('mongodb://127.0.0.1:1/?w=majority', 'on'),
    startServer('mongodb://127.0.0.1:1/anime-draft-live?w=majority', 'on'),
    startServer('mongodb://127.0.0.1:1/?w=majority', 'off'),
  ]);
  assert.equal(refused.code, 1);
  assert.match(refused.text, /needs \/anime-draft-live before the question mark/);
  assert.doesNotMatch(refused.text, /Database: |127\.0\.0\.1/);
  assert.match(named.text, /Database: anime-draft-live\./);
  assert.match(atHome.text, /Database: test\./);
});

test('an address with a mistake in it never ends up in a message', () => {
  for (const wrong of ['mongodb+srv://archer:s3/cret@cluster0.net/anime-draft', 'mongodb+srv://archer:s3cret@host/two words', 'nonsense s3cret']) {
    assert.throws(() => readDatabaseName(wrong), (error: Error) => /no clear database name/.test(error.message) && !/s3|cret|archer|words/.test(error.message));
  }
});

test('the sample can’t be loaded with --live, and nothing connects first', () => {
  const script = fileURLToPath(new URL('../scripts/import-characters.ts', import.meta.url));
  // An address where nothing answers. The refusal has to come before anyone tries it.
  const env = { ...process.env, MONGODB_URI: 'mongodb://127.0.0.1:1/never' };
  const { status, stdout, stderr } = spawnSync(process.execPath, [script, '--file', 'characters.sample.csv', '--no-upload', '--live'], { env, encoding: 'utf8' });
  assert.equal(status, 1);
  assert.match(stderr, /can’t be loaded with --live/);
  assert.equal(stdout, '');
});
