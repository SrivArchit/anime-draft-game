// npm run flags
//
// Writes server/data/flags.csv: every pick that players said feels wrong, most-flagged
// first. Git ignores the file. It reads only the flags and the characters' Ids and
// names, so no rating is read, written or printed. Flags never change a rating: a
// person reads this file and decides.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { readMongoUri, SetupError } from '../src/config/env.ts';
import { attributes, clashLabels } from '../src/config/game.ts';
import { errorText } from '../src/errorText.ts';
import { CharacterModel } from '../src/persistence/characterModel.ts';
import { connectDatabase, disconnectDatabase } from '../src/persistence/database.ts';
import type { Flag } from '../src/persistence/flagStore.ts';
import { buildFlagRows, toCsv } from './flagReport.ts';

const file = fileURLToPath(new URL('../data/flags.csv', import.meta.url));

try {
  await connectDatabase(readMongoUri());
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
  writeFileSync(file, toCsv(rows));
  console.log(`Wrote ${rows.length} rows from ${flags.length} flags to server/data/flags.csv.`);
} catch (error) {
  console.error(error instanceof SetupError ? `\n${error.message}\n` : errorText(error));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}
