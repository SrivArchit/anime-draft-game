// The full display font has thousands of kanji and is 2.5 MB. Players only need the
// few that the attributes use, so this makes a small font with exactly those.

import { readFile } from 'node:fs/promises';
import subsetFont from 'subset-font';

const fullFont = new URL('../fonts/DelaGothicOne-Regular.ttf', import.meta.url);
const folder = new URL('../src/fonts/', import.meta.url);

export const kanjiFiles = { font: new URL('dela-gothic-kanji.woff2', folder), css: new URL('kanji.css', folder) };

export async function makeKanjiFont(kanji: string[]): Promise<{ font: Buffer; css: string }> {
  const font = await subsetFont(await readFile(fullFont), kanji.join(''), { targetFormat: 'woff2' });
  const range = kanji.map((character) => `U+${character.codePointAt(0)?.toString(16).toUpperCase()}`).sort();
  const css = `/* Made by "npm run fonts:kanji". Don't edit it by hand. */
@font-face {
  font-family: 'Dela Gothic One';
  font-weight: 400;
  font-display: swap;
  src: url('./dela-gothic-kanji.woff2') format('woff2');
  unicode-range: ${range.join(', ')};
}
`;
  return { font, css };
}
