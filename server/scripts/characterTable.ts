// The characters collection for the Id change, backups and restore.
// Backups hold the ratings, so they are only ever written to a file, never printed.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { SetupError } from '../src/config/env.ts';
import { CharacterModel } from '../src/persistence/characterModel.ts';
import type { CharacterTable, StoredDocument } from './changeIds.ts';

/** Git ignores everything in server/data except the sample sheet. */
export const backupsFolder = fileURLToPath(new URL('../data/backups/', import.meta.url));

/**
 * Extended JSON keeps MongoDB's own types, such as ObjectId and Date, so a restore is exact.
 * It is read back in relaxed mode, so numbers come back as plain numbers, the way MongoDB gives them.
 */
const { EJSON } = mongoose.mongo.BSON;

/** The real collection. Uses the database that mongoose is connected to. */
export function mongoCharacterTable(): CharacterTable {
  const characters = CharacterModel.collection;
  return {
    // The plain collection, not the model, so the ratings come too. They are hidden from normal queries.
    readAll: async () => (await characters.find({}).toArray()) as unknown as StoredDocument[],
    inTransaction: async (work) => {
      const session = await mongoose.startSession();
      try {
        // withTransaction runs the work again only after a short network fault, and then from the start.
        await session.withTransaction(() =>
          work({
            changeIds: async (changes) => {
              const result = await characters.bulkWrite(
                changes.map(({ from, to }) => ({ updateOne: { filter: { slug: from }, update: { $set: { slug: to } } } })),
                { session, ordered: true },
              );
              if (result.matchedCount !== changes.length) {
                throw new Error(`Only ${result.matchedCount} of ${changes.length} characters were found to change their Id.`);
              }
            },
            replaceAll: async (documents) => {
              await characters.deleteMany({}, { session });
              if (documents.length > 0) await characters.insertMany(documents as never[], { session });
            },
          }),
        );
      } finally {
        await session.endSession();
      }
    },
  };
}

/** Writes every character, ratings included, to a new file and returns its name. Never overwrites one. */
export function writeBackup(documents: StoredDocument[], now = new Date(), folder = backupsFolder): string {
  mkdirSync(folder, { recursive: true });
  const name = `characters-${now.toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(join(folder, name), EJSON.stringify(documents, undefined, 1, { relaxed: false }), { flag: 'wx' });
  return name;
}

/** Reads a backup made by writeBackup. Checks its shape, but never prints its contents. */
export function readBackup(name: string, folder = backupsFolder): StoredDocument[] {
  const parsed: unknown = EJSON.parse(readFileSync(join(folder, name), 'utf8'), { relaxed: true });
  const isCharacter = (value: unknown): value is StoredDocument =>
    typeof value === 'object' &&
    value !== null &&
    ['slug', 'name', 'anime'].every((field) => typeof (value as Record<string, unknown>)[field] === 'string') &&
    typeof (value as Record<string, unknown>).ratings === 'object';
  if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every(isCharacter)) {
    throw new Error(`${name} is not a character backup.`);
  }
  return parsed;
}

/**
 * Reads a backup back and checks that it holds exactly these characters, field for field.
 * Returns how many are in the game and how many are out of it.
 */
export function checkBackup(name: string, documents: StoredDocument[], folder = backupsFolder): { active: number; inactive: number } {
  const backup = readBackup(name, folder);
  if (!isDeepStrictEqual(backup, documents)) {
    throw new SetupError(`The backup ${name} doesn't match the database, so nothing was changed.`);
  }
  const inactive = backup.filter(({ isActive }) => isActive === false).length;
  return { active: backup.length - inactive, inactive };
}

/** Puts the database back exactly as the backup was, in one transaction. */
export async function restoreBackup(documents: StoredDocument[], table: CharacterTable): Promise<void> {
  await table.inTransaction(({ replaceAll }) => replaceAll(documents));
}
