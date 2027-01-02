// The file store in this folder must never reach a real server. A server that
// used it by mistake would look healthy and lose every match.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const serverFolder = fileURLToPath(new URL('../../', import.meta.url));
const sourceFolder = join(serverFolder, 'src');

function readCode(folder: string) {
  const names = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts'));
  return names.map((name) => {
    const path = join(folder, name);
    return { path, name: relative(serverFolder, path).split(sep).join('/'), text: readFileSync(path, 'utf8') };
  });
}

const source = readCode(sourceFolder);
const tests = readCode(join(serverFolder, 'test'));

test('the real server never imports anything from the tests', () => {
  assert.ok(source.length > 10, 'expected to find the source files');
  for (const { path, name, text } of source) {
    // Finds both import ... from './x.ts' and import('./x.ts').
    for (const [, target = ''] of text.matchAll(/(?:from|import)\s*\(?\s*['"`](\.[^'"`]*)['"`]/g)) {
      const imported = resolve(dirname(path), target);
      assert.ok(imported.startsWith(sourceFolder + sep), `${name} imports ${target}`);
    }
    assert.doesNotMatch(text, /import\s*\(\s*[^'"`\s]/, `${name} imports a file whose name is worked out while running`);
  }
});

test('the real server has no setting that chooses its database or its limits', () => {
  const settings = source.flatMap(({ text }) => [...text.matchAll(/\bread\('([A-Z_]+)'/g)].map(([, name]) => name));
  // STATUS_LINE only prints a line a minute. It changes nothing in the game.
  assert.deepEqual(settings.sort(), ['ACCOUNTS', 'ATTRIBUTE_WEIGHTS', 'CLOUDINARY_URL', 'GOOGLE_ADDRESSES', 'GOOGLE_CLIENT_ID', 'HANDOVER', 'HOST', 'MONGODB_URI', 'PORT', 'SECRET_TITLE', 'SITE_ADDRESS', 'STATUS_LINE', 'TRUSTED_PROXY']);

  const readers = source.filter(({ text }) => /process\.(env|argv)/.test(text)).map(({ name }) => name);
  assert.deepEqual(readers, ['src/config/env.ts'], 'only this file may read settings');
});

test('only index.ts starts the real server, with MongoDB and the real limits', () => {
  const starters = source.filter(({ text }) => /await startServer\(/.test(text));
  assert.deepEqual(starters.map(({ name }) => name), ['src/index.ts']);
  const stores = starters.flatMap(({ text }) => text.match(/\bstore:.*/g) ?? []);
  assert.deepEqual(stores, ['store: createMongoMatchStore(),']);
  for (const { text } of starters) assert.doesNotMatch(text, /\blimits\b/, 'a real server always has the real limits');
});

test('besides the test files, only their own helper and one process use the file store', () => {
  const users = tests.filter(({ text }) => /\bmakeFileDatabase\(/.test(text)).map(({ name }) => name);
  const others = users.filter((name) => !name.endsWith('.test.ts') && name !== 'test/restart/fileDatabase.ts');
  // accountTest.ts runs inside the account tests, and serverProcess.ts is started by the restart tests.
  assert.deepEqual(others.sort(), ['test/accounts/accountTest.ts', 'test/restart/serverProcess.ts']);
});
