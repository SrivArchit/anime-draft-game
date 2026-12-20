// Loads the character sheet into MongoDB.
//
//   npm run characters:check    checks the sheet and changes nothing
//   npm run characters:import   uploads images and saves the characters
//   npm run characters:sample   loads the sample sheet, with no Cloudinary account needed

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readCloudinaryUrl, readMongoUri, SetupError } from '../src/config/env.ts';
import { minCategorySize } from '../src/config/game.ts';
import { errorText } from '../src/errorText.ts';
import { CharacterModel } from '../src/persistence/characterModel.ts';
import { connectDatabase, disconnectDatabase } from '../src/persistence/database.ts';
import { readCharacterSheet, type SheetCharacter } from './characterSheet.ts';
import { listImageFiles } from './imageFiles.ts';
import { createImageUploader } from './imageUploader.ts';
import { saveCharacters } from './saveCharacters.ts';

try {
  process.exitCode = await run();
} catch (error) {
  console.error(error instanceof SetupError ? `\n${error.message}\n` : errorText(error));
  process.exitCode = 1;
} finally {
  await disconnectDatabase();
}

async function run(): Promise<number> {
  const { values } = parseArgs({
    options: {
      check: { type: 'boolean', default: false },
      'no-upload': { type: 'boolean', default: false },
      file: { type: 'string', default: 'characters.csv' },
    },
  });

  const { characters, errors, notices } = readCharacterSheet(readSheetFile(values.file), listImageFiles());
  if (errors.length > 0) {
    console.error(`\nFound ${errors.length} problem(s) in ${values.file}. Nothing was saved.\n`);
    for (const error of errors) console.error(`  - ${error}`);
    return 1;
  }

  printAnimeCounts(characters);
  for (const notice of notices) console.log(`\n${notice}`);
  if (values.check) {
    console.log('\nThe sheet is valid. Nothing was saved, because this was only a check.');
    return 0;
  }

  const uploadImage = values['no-upload'] ? null : createImageUploader(readCloudinaryUrl());
  await connectDatabase(readMongoUri());
  if (uploadImage === null) await refuseToReplaceRealCharacters();

  console.log(`\nSaving ${characters.length} characters...`);
  const report = await saveCharacters(characters, uploadImage);
  console.log(`Added ${report.added.length}, updated ${report.updated.length}, unchanged ${report.unchanged}.`);
  if (report.deactivated.length > 0) {
    console.log(`Taken out of the game because they are not in this sheet: ${report.deactivated.join(', ')}.`);
  }
  if (report.failed.length > 0) {
    console.error(`\n${report.failed.length} image(s) could not be uploaded, so these characters were not saved:`);
    for (const [reason, failures] of Map.groupBy(report.failed, ({ reason }) => reason)) {
      console.error(`  - ${failures.map(({ name }) => name).join(', ')}: ${reason}`);
    }
    console.error('Fix their Img Src links or files and run the import again. Finished images are not uploaded twice.');
    return 1;
  }
  console.log('Restart the server to use the new characters.');
  return 0;
}

function readSheetFile(fileName: string): string {
  const path = fileURLToPath(new URL(`../data/${fileName}`, import.meta.url));
  if (!existsSync(path)) {
    throw new SetupError(
      `There is no server/data/${fileName}. In Google Sheets, choose File > Download > Comma Separated Values, ` +
        'then save the file there with that name.',
    );
  }
  return readFileSync(path, 'utf8');
}

function printAnimeCounts(characters: SheetCharacter[]): void {
  const counts = new Map<string, number>();
  for (const { anime } of characters) counts.set(anime, (counts.get(anime) ?? 0) + 1);

  console.log(`\n${characters.length} characters from ${counts.size} anime:`);
  for (const [anime, count] of [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    console.log(`  ${String(count).padStart(4)}  ${anime}${count >= minCategorySize ? '' : '  (Special Mentions)'}`);
  }
}

/** Stops the sample from overwriting characters that were imported properly. */
async function refuseToReplaceRealCharacters(): Promise<void> {
  if (await CharacterModel.exists({ 'image.publicId': { $ne: null } })) {
    throw new SetupError('The database already holds characters with uploaded images, so the sample was not loaded.');
  }
}
