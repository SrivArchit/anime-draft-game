// What the look depends on: the kanji font, the picture links and the initials.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { attributes } from '../../server/src/config/game.ts';
import { kanjiFiles, makeKanjiFont } from '../scripts/kanjiFont.ts';
import { initialsOf, pictureUrl } from '../src/components/pictureUrl.ts';

test('the small font has exactly the kanji in the config', async () => {
  const { font, css } = await makeKanjiFont(attributes.map(({ kanji }) => kanji));
  const help = 'Run "npm run fonts:kanji".';
  assert.equal(await readFile(kanjiFiles.css, 'utf8'), css, help);
  assert.ok(font.equals(await readFile(kanjiFiles.font)), help);
});

test('a saved Cloudinary link gets the size and the crop that a page needs', () => {
  const start = 'https://res.cloudinary.com/demo/image/upload/';
  const end = 'v1734000000/anime-draft/characters/naruto-minato';
  const card = new RegExp(`^${start}c_fill,g_\\w+,w_480,h_640/f_auto,q_auto/${end}$`);
  const face = new RegExp(`^${start}c_thumb,g_face,z_0\\.\\d,w_400,h_400/f_auto,q_auto/${end}$`);
  // The first is what the import script saves.
  for (const saved of [`${start}c_limit,w_480/f_auto,q_auto/${end}`, start + end]) {
    assert.match(pictureUrl(saved, 'card'), card);
    assert.match(pictureUrl(saved, 'face'), face);
  }
  for (const other of ['https://placehold.co/480x640/png?text=Naruto', 'https://example.com/image/upload/v1/a.png']) {
    assert.equal(pictureUrl(other, 'card'), other);
  }
});

test('initials for a picture that is missing', () => {
  const names = {
    'Nico Robin': 'NR',
    'Tony Tony Chopper': 'TC',
    'Bertholdt Hoover (Colossal Titan)': 'BH',
    L: 'L',
    'Edward "Whitebeard" Newgate': 'EN',
    'élan Vital': 'ÉV',
    '***': '',
  };
  for (const [name, initials] of Object.entries(names)) assert.equal(initialsOf(name), initials);
});

test('no component sets a variable that a colour or font is named after', async () => {
  // Tailwind's bg-card reads var(--card). A card width saved as --card turned the cards see-through.
  const styles = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  const root = /:root \{([^}]*)\}/.exec(styles)?.[1] ?? '';
  const taken = [...root.matchAll(/(--[\w-]+):/g)].map(([, name]) => name);
  assert.ok(taken.includes('--card') && taken.includes('--purple'));
  const folder = new URL('../src/', import.meta.url);
  for (const file of await readdir(folder, { recursive: true })) {
    if (!/\.tsx?$/.test(file)) continue;
    const code = await readFile(new URL(file.replaceAll('\\', '/'), folder), 'utf8');
    for (const name of taken) {
      const set = new RegExp(`['"\`]${name}['"\`]\\s*:|${name}:\\s*[^;)]`);
      assert.doesNotMatch(code, set, `${file} sets ${name}, which a colour or font uses`);
    }
  }
});
