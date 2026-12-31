import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { liveDatabase, readDatabaseName, withDatabase } from '../src/config/databaseName.ts';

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
