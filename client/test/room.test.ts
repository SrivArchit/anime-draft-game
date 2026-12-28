import { usernameSchema } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isOnlyThisComputer, pathTo, readInviteCode } from '../src/room/address.ts';
import { checkCreate, checkJoin } from '../src/room/checkEntry.ts';
import { secondsLeft } from '../src/room/countdown.ts';

test('the countdown follows the time that passed, and stops at 0', () => {
  assert.equal(secondsLeft(15_000, 1_000, 1_000), 15);
  assert.equal(secondsLeft(15_000, 1_000, 1_001), 15);
  assert.equal(secondsLeft(15_000, 1_000, 2_000), 14);
  assert.equal(secondsLeft(15_000, 1_000, 61_000), 0); // a tab that slept for a minute
});

test('an invite link gives its room code, and other addresses give none', () => {
  assert.equal(readInviteCode('/room/K7MPQ2'), 'K7MPQ2');
  assert.equal(readInviteCode('/room/k7mpq2/'), 'K7MPQ2');
  for (const path of ['/', '/room/', '/room/K7M', '/room/K7MPQ2/x', '/K7MPQ2']) assert.equal(readInviteCode(path), '');
  assert.deepEqual([pathTo('K7MPQ2'), pathTo(null)], ['/room/K7MPQ2', '/']);
});

test('only an address of this computer gets the warning about the invite link', () => {
  for (const name of ['localhost', '127.0.0.1', '[::1]']) assert.equal(isOnlyThisComputer(name), true);
  for (const name of ['192.168.29.106', 'two-words.trycloudflare.com', 'anime.example', 'localhost.example']) assert.equal(isOnlyThisComputer(name), false);
});

test('the form accepts and refuses the same names as the server, and says why', () => {
  for (const name of ['Rin', ' Rin ', 'अर्चित', 'A', '', 'x'.repeat(17), '--', 'a\nb', 'a‮b', 'Tony Tony Choppe', 'You', 'yOU']) {
    assert.equal(checkCreate(name).username === null, usernameSchema.safeParse(name).success, JSON.stringify(name));
  }
  assert.equal(checkCreate('A').username, 'Your name must have 2 to 16 characters.');
  assert.equal(checkCreate('--').username, 'Your name must contain a letter or a number.');
  assert.equal(checkCreate('a\nb').username, 'Your name must not contain control characters or line breaks.');
  assert.equal(checkCreate('you').username, 'Your name can’t be “You”, because the game already calls you that.');
  assert.deepEqual(checkJoin(' k7mpq2 ', 'Rin'), { username: null, roomCode: null });
  assert.match(checkJoin('K7M', 'Rin').roomCode ?? '', /6 letters and numbers/);
});

// --- Phase 5b must be able to change the look without touching the connection ---

const source = fileURLToPath(new URL('../src/', import.meta.url));
const filesIn = (folder: string) =>
  readdirSync(source + folder).map((name) => ({ name, text: readFileSync(`${source}${folder}/${name}`, 'utf8') }));

test('pages and components use only useRoom.ts for the connection, the session and the state', () => {
  for (const { name, text } of [...filesIn('pages'), ...filesIn('components')]) {
    for (const [, file = ''] of text.matchAll(/from '[^']*\/room\/([^']+)'/g)) assert.equal(file, 'useRoom.ts', name);
    assert.doesNotMatch(text, /socket|sessionStorage|localStorage|fetch\(|token/i, name);
  }
});

test('the room folder has no HTML and no styles', () => {
  for (const { name, text } of filesIn('room')) {
    assert.ok(name.endsWith('.ts'), name);
    assert.doesNotMatch(text, /className|\.css|\/components\/|\/pages\//, name);
  }
});
