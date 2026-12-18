// npm run fonts:kanji. Run it after changing a kanji in server/src/config/game.ts.

import { writeFile } from 'node:fs/promises';
import { attributes } from '../../server/src/config/game.ts';
import { kanjiFiles, makeKanjiFont } from './kanjiFont.ts';

const kanji = attributes.map((attribute) => attribute.kanji);
const { font, css } = await makeKanjiFont(kanji);
await writeFile(kanjiFiles.font, font);
await writeFile(kanjiFiles.css, css);
console.log(`Saved ${kanji.length} kanji (${kanji.join(' ')}) in a font of ${(font.length / 1_024).toFixed(1)} KB.`);
