// Loads the character sheet into MongoDB.
//
//   npm run characters:check    checks the sheet and changes nothing
//   npm run characters:check -- --estimate   also reads the database: what an import would upload, and roughly what it costs
//   npm run characters:import   uploads images and saves the characters
//   npm run characters:sample   loads the sample sheet, with no Cloudinary account needed
//   npm run characters:restore -- <file>   puts back a backup from server/data/backups
//
// One-time, for the renumbered sheet of December 2026 (see changeIds.ts):
//   npm run characters:check -- --change-ids    the dry run: shows every Id change, saves nothing
//   npm run characters:import -- --change-ids   backs up, changes the Ids, then imports

import { existsSync, readFileSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import mongoose from 'mongoose';
import { readCloudinaryUrl, readMongoUri, readPort, SetupError } from '../src/config/env.ts';
import { minCategorySize } from '../src/config/game.ts';
import { errorText } from '../src/errorText.ts';
import { CharacterModel, type CharacterRecord } from '../src/persistence/characterModel.ts';
import { connectDatabase, disconnectDatabase } from '../src/persistence/database.ts';
import { applyIdChange, planIdChange, type IdPlan } from './changeIds.ts';
import { readCharacterSheet, type SheetCharacter } from './characterSheet.ts';
import { checkBackup, mongoCharacterTable, readBackup, restoreBackup, writeBackup } from './characterTable.ts';
import { countUsedPositions, readFacePositions, type FacePositions } from './facePositions.ts';
import { fingerprintOf, isWebLink, listImageFiles } from './imageFiles.ts';
import { createCloudinary, publicIdOfUrl } from './imageUploader.ts';
import { planImage, saveCharacters, type SaveReport } from './saveCharacters.ts';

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
      'change-ids': { type: 'boolean', default: false },
      estimate: { type: 'boolean', default: false },
      restore: { type: 'string' },
    },
  });
  if (values.restore !== undefined) return restore(values.restore);
  const changeIds = values['change-ids'];
  if (changeIds && values['no-upload']) throw new SetupError('--change-ids is for your own sheet, not the sample.');

  const { characters, errors, notices } = readCharacterSheet(readSheetFile(values.file), listImageFiles());
  if (errors.length > 0) {
    console.error(`\nFound ${errors.length} problem(s) in ${values.file}. Nothing was saved.\n`);
    for (const error of errors) console.error(`  - ${error}`);
    return 1;
  }
  printAnimeCounts(characters);
  for (const notice of notices) console.log(`\n${notice}`);
  const facePositions = values['no-upload'] ? new Map<string, string>() : readFacePositions();
  await printFacePositions(characters, facePositions);
  if (values.check && !changeIds && !values.estimate) {
    console.log('\nThe sheet is valid. Nothing was saved, because this was only a check.');
    return 0;
  }

  // Read before connecting, so that a wrong setting stops the import before anything changes.
  const cloudinary = values.check || values['no-upload'] ? null : createCloudinary(readCloudinaryUrl());
  await connectDatabase(readMongoUri());
  if (values['no-upload']) await refuseToReplaceRealCharacters();

  if (changeIds) {
    const table = mongoCharacterTable();
    const saved = await table.readAll();
    const plan = planIdChange(saved, characters);
    printIdPlan(plan);
    if (plan.errors.length > 0) return 1;
    const isBusy = await reportWhatIsRunning();
    if (values.check) {
      const newId = new Map(plan.matched.map(({ from, to }) => [from, to]));
      const byNewId = new Map(saved.map((character) => [newId.get(character.slug) ?? character.slug, character as unknown as CharacterRecord]));
      await printUploadEstimate(characters, byNewId, facePositions);
      console.log('\nThis was a dry run. Nothing was saved to the database or Cloudinary.');
      return 0;
    }
    if (isBusy) return 1;
    const backup = writeBackup(saved);
    console.log(`\nBacked up all ${saved.length} characters to server/data/backups/${backup}.`);
    const { active, inactive } = checkBackup(backup, saved); // stops here if it doesn't match
    console.log(`Read the backup back: ${active + inactive} characters (${active} active, ${inactive} inactive), exactly as in the database.`);
    await applyIdChange(plan.moves, table);
    console.log(
      plan.moves.length > 0
        ? `Changed ${plan.moves.length} Ids in one transaction.`
        : 'The Ids were already changed, so the import carries on.',
    );
  }

  if (values.check) {
    const saved = (await CharacterModel.find().lean()) as unknown as CharacterRecord[];
    await printUploadEstimate(characters, new Map(saved.map((character) => [character.slug, character])), facePositions);
    console.log('\nThis was only an estimate. Nothing was saved to the database or Cloudinary.');
    return 0;
  }

  const images = cloudinary && { ...cloudinary, inUnfinishedMatches: await picturesInUnfinishedMatches() };
  console.log(`\nSaving ${characters.length} characters...`);
  const report = await saveCharacters(characters, images, facePositions);
  return printSaveReport(report);
}

function printSaveReport(report: SaveReport): number {
  console.log(`Added ${report.added.length}, updated ${report.updated.length}, unchanged ${report.unchanged}.`);
  if (report.deactivated.length > 0) {
    console.log(`Taken out of the game because they are not in this sheet: ${report.deactivated.join(', ')}.`);
  }
  if (report.reusedUploads > 0) {
    console.log(`Found ${report.reusedUploads} picture(s) that an earlier run had uploaded, so they were not uploaded again.`);
  }
  if (report.removedImages > 0) console.log(`Deleted ${report.removedImages} replaced picture(s) from Cloudinary.`);
  if (report.keptImages.length > 0) {
    console.log(
      `Kept the old pictures of ${report.keptImages.join(', ')} for now, because an unfinished match shows them. ` +
        'Import again after that match ends to delete them.',
    );
  }
  for (const failure of report.failedRemovals) console.error(`Could not delete the old picture of ${failure}`);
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

/** Old Id → new Id with names. Never ratings. */
function printIdPlan({ matched, moves, newCharacters, leftAlone, errors }: IdPlan): void {
  if (errors.length > 0) {
    console.error(`\nThe characters in the database don't match the sheet one to one. Nothing was changed.\n`);
    for (const error of errors) console.error(`  - ${error}`);
    return;
  }
  console.log('\nCharacters in the game, matched to the sheet by anime + name:\n');
  for (const { from, to, anime, name } of matched) {
    console.log(`  ${from.padStart(4)} → ${to.padEnd(4)} ${from === to ? '(same)' : '      '} ${anime} / ${name}`);
  }
  console.log(`\nMatched: ${matched.length}. Id changes: ${moves.length}. New characters: ${newCharacters.length}. Unmatched: 0.`);
  if (leftAlone.length > 0) {
    console.log(`Left as they are, already out of the game: ${leftAlone.length} (${leftAlone.map(({ name }) => name).join(', ')}).`);
  }
}

/** The Id change and a restore need a quiet database: no match in progress and no game server. */
async function reportWhatIsRunning(): Promise<boolean> {
  const unfinished = await mongoose.connection.collection('games').countDocuments({ status: 'in_progress' });
  const port = readPort();
  const serverRunning = await isListening(port);
  console.log(`\nUnfinished matches: ${unfinished}.`);
  console.log(`Game server on this computer (port ${port}): ${serverRunning ? 'running' : 'not running'}.`);
  const isBusy = unfinished > 0 || serverRunning;
  if (isBusy) console.error('Stop the game server and let every match finish first. Nothing was changed.');
  return isBusy;
}

// A function declaration, not a const, because run() starts at the top of this file before a const below would exist.
function isListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port, timeout: 1000 });
    const finish = (listening: boolean) => {
      socket.destroy();
      resolve(listening);
    };
    socket.on('connect', () => finish(true));
    socket.on('error', () => finish(false));
    socket.on('timeout', () => finish(false));
  });
}

/** Cloudinary names of the pictures in unfinished matches. Each saved match holds its characters' picture links. */
async function picturesInUnfinishedMatches(): Promise<Set<string>> {
  const games = await mongoose.connection.collection('games').find({ status: 'in_progress' }).toArray();
  const found = new Set<string>();
  JSON.stringify(games, (_key, value: unknown) => {
    const publicId = typeof value === 'string' ? publicIdOfUrl(value) : null;
    if (publicId !== null) found.add(publicId);
    return value;
  });
  return found;
}

/** How many face positions there are, and whether each belongs to a picture in the sheet. */
async function printFacePositions(sheet: SheetCharacter[], positions: FacePositions): Promise<void> {
  if (positions.size === 0) return;
  const { used, unused } = await countUsedPositions(sheet.map(({ imageSource }) => imageSource), positions);
  console.log(`\nFace positions in server/data/face-positions.json: ${positions.size}, for ${used} picture(s) in the sheet.`);
  if (unused > 0) console.log(`${unused} of them belong to no picture in the sheet any more, so the import ignores them.`);
}

/** For a dry run: what the import would upload and roughly what that costs. `current` is by the sheet's Id. */
async function printUploadEstimate(sheet: SheetCharacter[], current: ReadonlyMap<string, CharacterRecord>, facePositions: FacePositions): Promise<void> {
  let uploads = 0;
  let bytes = 0;
  let replaced = 0;
  let newPositions = 0;
  for (const character of sheet) {
    const saved = current.get(character.slug);
    const image = await planImage(character, saved, { facePositions });
    if ('keep' in image) continue;
    uploads += 1;
    if (saved?.image.publicId) replaced += 1;
    if (saved && fingerprintOf(saved.image.sourceUrl) === fingerprintOf(image.upload.sourceUrl)) newPositions += 1;
    if (!isWebLink(image.upload.from)) bytes += statSync(image.upload.from).size;
  }
  const megabytes = bytes / 1_000_000;
  // The page shows two cuts of every picture (card and face). Cloudinary makes each one
  // when it is first shown, once for each image format that browsers ask for, usually 1 or 2.
  const [fewest, most] = [uploads * 2, uploads * 4];
  console.log(`\nPictures to upload: ${uploads} (${megabytes.toFixed(1)} MB). Kept as they are: ${sheet.length - uploads}.`);
  if (newPositions > 0) console.log(`Of these, ${newPositions} are the same picture again, only with a new face position.`);
  console.log(`Old pictures that would be deleted after the save: ${replaced}.`);
  console.log('\nEstimated Cloudinary credits (1 credit = 1 GB stored, 1 GB delivered, or 1,000 transformations):');
  console.log(`  Storage: ${megabytes.toFixed(1)} MB, about ${(megabytes / 1000).toFixed(2)} credits.`);
  console.log(`  Transformations: ${fewest} to ${most}, about ${(fewest / 1000).toFixed(1)} to ${(most / 1000).toFixed(1)} credits, counted as the pictures are first shown.`);
  console.log('  Delivery depends on how much you play.');
}

async function restore(fileName: string): Promise<number> {
  const documents = readBackup(fileName); // checks the file before anything connects
  await connectDatabase(readMongoUri());
  if (await reportWhatIsRunning()) return 1;
  const table = mongoCharacterTable();
  const current = await table.readAll();
  if (current.length > 0) {
    console.log(`\nBacked up the current ${current.length} characters to server/data/backups/${writeBackup(current)} first.`);
  }
  await restoreBackup(documents, table);
  console.log(`Restored ${documents.length} characters from ${fileName} in one transaction.`);
  console.log('Pictures deleted from Cloudinary since that backup are not restored. Import again to upload them.');
  console.log('Restart the server to use them.');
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
