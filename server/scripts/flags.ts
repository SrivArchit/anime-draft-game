// npm run flags
// npm run flags -- --live   from the site, into files with -live in their names
//
// Writes two files, which Git ignores:
// - server/data/flags.csv: every pick that players said feels wrong, most-flagged first.
// - server/data/daily-questions.csv: where the players' answers to the daily questions differ
//   from the sheet. It isn't written while nobody has answered any.
// It reads only those and the characters' Ids and names, so no rating is read, written or
// printed. Nothing here changes a rating: a person reads the files and decides.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { SetupError } from '../src/config/env.ts';
import { attributes, clashLabels } from '../src/config/game.ts';
import { errorText } from '../src/errorText.ts';
import { CharacterModel } from '../src/persistence/characterModel.ts';
import { disconnectDatabase } from '../src/persistence/database.ts';
import type { SavedStats } from '../src/persistence/dailyStore.ts';
import type { Flag } from '../src/persistence/flagStore.ts';
import { connectTo } from './chooseDatabase.ts';
import { buildFlagRows, toCsv, toDailyCsv } from './flagReport.ts';

const pathTo = (name: string) => fileURLToPath(new URL(`../data/${name}`, import.meta.url));

try {
  const { live } = parseArgs({ options: { live: { type: 'boolean', default: false } } }).values;
  const [file, dailyFile] = live ? ['flags-live.csv', 'daily-questions-live.csv'] : ['flags.csv', 'daily-questions.csv'];
  await connectTo(live);
  const flags = await mongoose.connection
    .collection<Flag>('flags')
    .find({}, { projection: { _id: 0, characterId: 1, attributeKey: 1, direction: 1, gameId: 1, clash: 1 } })
    .toArray();
  const characters = await CharacterModel.find({}).select({ _id: 0, slug: 1, name: 1 }).lean();
  const names = new Map(characters.map(({ slug, name }) => [slug, name]));
  const rows = buildFlagRows(
    flags,
    names,
    attributes.map(({ key, name }) => ({ key, name })),
    clashLabels.map(({ key, name }) => ({ key, name })),
  );
  writeFileSync(pathTo(file), toCsv(rows));
  console.log(`Wrote ${rows.length} rows from ${flags.length} flags to server/data/${file}.`);

  const stats = await mongoose.connection.collection<SavedStats>('questionStats').find({}).toArray();
  if (stats.length > 0) {
    writeFileSync(pathTo(dailyFile), toDailyCsv(stats, names, attributes));
    console.log(`Wrote where the answers to the daily questions differ from the sheet to server/data/${dailyFile}.`);
  }
} catch (error) {
  console.error(error instanceof SetupError ? `\n${error.message}\n` : errorText(error));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
