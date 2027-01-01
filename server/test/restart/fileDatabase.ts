// A small stand-in for MongoDB that keeps each match in a file, so it survives
// when the server process is killed. Only tests use it.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { deserialize, serialize } from 'node:v8';
import { attributes } from '../../src/config/game.ts';
import type { CharacterCatalogue } from '../../src/persistence/characterCatalogue.ts';
import type { Flag, FlagKey } from '../../src/persistence/flagStore.ts';
import { deletedName, findExpiry, type SavedMatch } from '../../src/persistence/savedMatch.ts';
import type { Database } from '../../src/startServer.ts';
import type { HandoverTimes } from '../../src/handover.ts';
import { makeFileAccounts } from './fileAccounts.ts';
import { makeFileHolder } from './fileHolder.ts';

export type Faults = {
  /** How many times connecting fails before it works. */
  failConnects?: number;
  /** How many times reading the matches fails before it works. */
  failLoads?: number;
  loadDelayMs?: number;
  saveDelayMs?: number;
  /** Turns the handover on, with these times. */
  handover?: HandoverTimes;
  /** Accounts that a test wrote into the folder itself. */
  hasAccounts?: boolean;
  /** More characters than the 24 below. A run in the Tower needs 55. */
  characterCount?: number;
  /** Saying that everyone in a match has their XP takes this long. */
  settleDelayMs?: number;
};

// Written out, because importing buildCatalogue would load Mongoose in every test process.
export const makeCatalogue = (characterCount: number): CharacterCatalogue => ({
  categories: [{ key: 'naruto', name: 'Naruto', characterCount }],
  characters: Array.from({ length: characterCount }, (_, index) => ({
    slug: `naruto-${index}`,
    name: `Naruto ${index}`,
    title: 'The Tester',
    anime: 'Naruto',
    categoryKey: 'naruto',
    imageUrl: 'https://example.com/a.png',
    ratings: Object.fromEntries(attributes.map(({ key }, column) => [key, 30 + ((index * 2) % 48) + column])),
    ratingVersion: 1,
  })),
});
export const catalogue = makeCatalogue(24);

const readMatch = (file: string) => deserialize(readFileSync(file)) as SavedMatch;

/** v8's serialize keeps dates as dates, which JSON would not. */
export function readMatches(folder: string): SavedMatch[] {
  if (!existsSync(folder)) return [];
  const files = readdirSync(folder).filter((name) => name.endsWith('.match'));
  return files.map((name) => readMatch(join(folder, name)));
}

const flagsFile = (folder: string) => join(folder, 'flags.json');

/** Every flag, as the browser tests' server saved them. */
export function readFlags(folder: string): Flag[] {
  if (!existsSync(flagsFile(folder))) return [];
  const flags = JSON.parse(readFileSync(flagsFile(folder), 'utf8')) as (Flag & { flaggedAt: string })[];
  return flags.map((flag) => ({ ...flag, flaggedAt: new Date(flag.flaggedAt) }));
}

/** One flag per player per pick, as MongoDB's unique index makes it. */
function writeFlags(folder: string, change: (flags: Flag[]) => Flag[]): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${flagsFile(folder)}.part`, JSON.stringify(change(readFlags(folder))));
  renameSync(`${flagsFile(folder)}.part`, flagsFile(folder));
}

const isSamePick = (flag: Flag, { gameId, turnId, seat }: FlagKey) => flag.gameId === gameId && flag.turnId === turnId && flag.seat === seat;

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
    holder: makeFileHolder(folder, faults.handover),
    loadCatalogue: async () => (faults.characterCount ? makeCatalogue(faults.characterCount) : catalogue),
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
        const isNewer = !stored || stored.version < record.version || (stored.version === record.version && stored.updatedAt < record.updatedAt);
        if (isNewer) writeMatch(folder, record);
      },
      async markAbandoned({ gameId, version, time }) {
        const stored = find(gameId);
        if (stored?.status !== 'in_progress') return;
        const ended = { updatedAt: new Date(time), completedAt: new Date(time), expiresAt: findExpiry(time) };
        writeMatch(folder, { ...stored, ...ended, status: 'abandoned', endReason: 'abandoned', turn: null, round: null, version });
      },
    },
    flags: {
      save: async (flag) => writeFlags(folder, (flags) => [...flags.filter((other) => !isSamePick(other, flag)), flag]),
      remove: async (key) => writeFlags(folder, (flags) => flags.filter((other) => !isSamePick(other, key))),
    },
    ...makeFileAccounts(
      folder,
      (accountId) => {
        for (const match of readMatches(folder)) {
          if (!match.players.some((player) => player.accountId === accountId)) continue;
          const players = match.players.map((player) => (player.accountId === accountId ? { ...player, username: deletedName, accountId: null } : player));
          writeMatch(folder, { ...match, players });
        }
      },
      {
        findDue: async () => readMatches(folder).filter(({ xpDue }) => xpDue),
        async settle(gameId) {
          await wait(faults.settleDelayMs ?? 0);
          const stored = find(gameId);
          if (stored) writeMatch(folder, { ...stored, xpDue: false });
        },
      },
    ),
  };
}
