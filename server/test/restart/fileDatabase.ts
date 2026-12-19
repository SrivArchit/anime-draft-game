// A small stand-in for MongoDB that keeps each match in a file, so it survives
// when the server process is killed. Only the files in this folder use it.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { deserialize, serialize } from 'node:v8';
import { attributes } from '../../src/config/game.ts';
import type { CharacterCatalogue } from '../../src/persistence/characterCatalogue.ts';
import { findExpiry, type SavedMatch } from '../../src/persistence/savedMatch.ts';
import type { Database } from '../../src/startServer.ts';

export type Faults = {
  /** How many times connecting fails before it works. */
  failConnects?: number;
  /** How many times reading the matches fails before it works. */
  failLoads?: number;
  loadDelayMs?: number;
  saveDelayMs?: number;
};

// Written out, because importing buildCatalogue would load Mongoose in every test process.
export const catalogue: CharacterCatalogue = {
  categories: [{ key: 'naruto', name: 'Naruto', characterCount: 24 }],
  characters: Array.from({ length: 24 }, (_, index) => ({
    slug: `naruto-${index}`,
    name: `Naruto ${index}`,
    title: 'The Tester',
    anime: 'Naruto',
    categoryKey: 'naruto',
    imageUrl: 'https://example.com/a.png',
    ratings: Object.fromEntries(attributes.map(({ key }, column) => [key, 30 + index * 2 + column])),
    ratingVersion: 1,
  })),
};

const readMatch = (file: string) => deserialize(readFileSync(file)) as SavedMatch;

/** v8's serialize keeps dates as dates, which JSON would not. */
export function readMatches(folder: string): SavedMatch[] {
  if (!existsSync(folder)) return [];
  const files = readdirSync(folder).filter((name) => name.endsWith('.match'));
  return files.map((name) => readMatch(join(folder, name)));
}

/** Renaming is one step, so a process killed halfway through never leaves half a match. MongoDB promises the same. */
function writeMatch(folder: string, record: SavedMatch): void {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${record._id}.match`);
  writeFileSync(`${file}.part`, serialize(record));
  renameSync(`${file}.part`, file);
}

export function makeFileDatabase(folder: string, faults: Faults = {}): Database {
  const { failConnects = 0, failLoads = 0, loadDelayMs = 0, saveDelayMs = 0 } = faults;
  let connects = 0;
  let loads = 0;
  const find = (id: string) => {
    const file = join(folder, `${id}.match`);
    return existsSync(file) ? readMatch(file) : undefined;
  };

  return {
    async connect() {
      connects += 1;
      if (connects <= failConnects) throw new Error('the database is unreachable on purpose');
    },
    disconnect: async () => {},
    isConnected: () => true,
    loadCatalogue: async () => catalogue,
    store: {
      async load(finishedAfter) {
        await wait(loadDelayMs);
        loads += 1;
        if (loads <= failLoads) throw new Error('the query failed on purpose');
        return readMatches(folder).filter(
          ({ status, completedAt }) =>
            status === 'in_progress' || (status === 'finished' && completedAt !== null && completedAt >= finishedAfter),
        );
      },
      async save(record) {
        if (saveDelayMs > 0) await wait(saveDelayMs);
        const stored = find(record._id);
        if (!stored || stored.version < record.version) writeMatch(folder, record);
      },
      async markAbandoned({ gameId, version, time }) {
        const stored = find(gameId);
        if (stored?.status !== 'in_progress') return;
        const ended = { updatedAt: new Date(time), completedAt: new Date(time), expiresAt: findExpiry(time) };
        writeMatch(folder, { ...stored, ...ended, status: 'abandoned', endReason: 'abandoned', turn: null, version });
      },
    },
  };
}
