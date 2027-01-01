// A stand-in for the collections about accounts, in memory or in a file. It
// refuses a second account with one name or one Google ID, as MongoDB's unique indexes do.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import type { AccountStore, SavedAccount, SavedSignIn } from '../../src/persistence/accountStore.ts';
import type { SavedDaily } from '../../src/daily/daily.ts';
import type { QuestionStats } from '../../src/daily/stats.ts';
import type { DailyStore, SavedStats } from '../../src/persistence/dailyStore.ts';
import type { TowerStore } from '../../src/persistence/towerStore.ts';
import type { XpStore } from '../../src/persistence/xpStore.ts';
import { accountKey, progressWithTower, type SavedRun } from '../../src/tower/tower.ts';
import { progressOf, type XpEvent } from '../../src/xp/awards.ts';

export type AccountData = { accounts: SavedAccount[]; signIns: SavedSignIn[]; xpEvents: XpEvent[]; dailies: SavedDaily[]; questionStats: SavedStats[]; towerRuns: SavedRun[] };
const nothing = (): AccountData => ({ accounts: [], signIns: [], xpEvents: [], dailies: [], questionStats: [], towerRuns: [] });

/** `removeFromGames` does what the real store does in the games collection. */
export function makeAccountStore(read: () => AccountData, write: (data: AccountData) => void, removeFromGames: (accountId: string) => void): AccountStore {
  const findAccount = (test: (account: SavedAccount) => boolean) => structuredClone(read().accounts.find(test) ?? null);
  /** Changes one account if it passes the test. There is no await inside, so it is one step. */
  function change(test: (account: SavedAccount) => boolean, changes: Partial<SavedAccount>): boolean {
    const data = read();
    const account = data.accounts.find(test);
    if (!account) return false;
    Object.assign(account, changes);
    write(data);
    return true;
  }
  const changeSignIns = (next: (signIns: SavedSignIn[]) => SavedSignIn[]) => {
    const data = read();
    write({ ...data, signIns: next(data.signIns) });
  };

  return {
    find: async (id) => findAccount(({ _id }) => _id === id),
    findByKey: async (key) => findAccount(({ usernameKey }) => usernameKey === key),
    findByGoogle: async (id) => findAccount(({ googleId }) => googleId === id),
    async create(account) {
      const data = read();
      if (data.accounts.some(({ usernameKey }) => usernameKey === account.usernameKey)) return 'NAME_TAKEN';
      if (account.googleId !== undefined && data.accounts.some(({ googleId }) => googleId === account.googleId)) return 'GOOGLE_TAKEN';
      write({ ...data, accounts: [...data.accounts, structuredClone(account)] });
      return 'created';
    },
    setPicture: async (id, pictureId) => void change(({ _id }) => _id === id, { pictureId }),
    setTitle: async (id, title) => change((account) => account._id === id && (title === null || (account.titles ?? []).includes(title)), { title }),
    setPassword: async (id, password) => void change(({ _id }) => _id === id, { password }),
    addPassword: async (id, googleId, password, recoveryHash) => change((account) => account._id === id && account.googleId === googleId && account.password === null, { password, recoveryHash }),
    setRecoveryHash: async (id, recoveryHash) => void change(({ _id }) => _id === id, { recoveryHash }),
    renewRecovery: async (id, passwordHash, recoveryHash) => change((account) => account._id === id && account.password?.hash === passwordHash, { recoveryHash }),
    async recover(id, oldHash, password, recoveryHash) {
      const data = read();
      const account = data.accounts.find((one) => one._id === id && one.recoveryHash === oldHash);
      if (!account) return false;
      Object.assign(account, { password, recoveryHash });
      delete account.googleId;
      write(data);
      return true;
    },
    async connectGoogle(id, passwordHash, googleId) {
      if (read().accounts.some((account) => account.googleId === googleId && account._id !== id)) return 'GOOGLE_TAKEN';
      return change((account) => account._id === id && account.password?.hash === passwordHash, { googleId }) ? 'connected' : 'WRONG_PASSWORD';
    },
    async disconnectGoogle(id) {
      const data = read();
      const account = data.accounts.find(({ _id, password }) => _id === id && password !== null);
      if (!account) return false;
      delete account.googleId;
      write(data);
      return true;
    },
    async remove(id) {
      removeFromGames(id);
      const { accounts, signIns, xpEvents, dailies, questionStats, towerRuns } = read();
      write({
        questionStats,
        towerRuns: towerRuns.filter(({ _id }) => _id !== accountKey(id)),
        dailies: dailies.filter(({ accountId }) => accountId !== id),
        accounts: accounts.filter(({ _id }) => _id !== id),
        signIns: signIns.filter(({ accountId }) => accountId !== id),
        xpEvents: xpEvents.filter(({ accountId }) => accountId !== id).map((event) => ({ ...event, opponentIds: event.opponentIds.filter((other) => other !== id) })),
      });
    },
    findSignIn: async (hash) => structuredClone(read().signIns.find(({ _id }) => _id === hash) ?? null),
    addSignIn: async (signIn) => changeSignIns((all) => [...all, signIn]),
    extendSignIn: async (hash, endsAt) => changeSignIns((all) => all.map((signIn) => (signIn._id === hash ? { ...signIn, endsAt } : signIn))),
    removeSignIn: async (hash) => changeSignIns((all) => all.filter(({ _id }) => _id !== hash)),
    removeSignIns: async (id) => changeSignIns((all) => all.filter(({ accountId }) => accountId !== id)),
    keepNewestSignIns: async (id, count) =>
      changeSignIns((all) => {
        const own = all.filter(({ accountId }) => accountId === id).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime() || (a._id < b._id ? -1 : 1));
        const older = new Set(own.slice(count).map(({ _id }) => _id));
        return all.filter(({ _id }) => !older.has(_id));
      }),
  };
}

/** What the real store does in one transaction happens here with no await inside, so it is one step too. `games` is the part in that collection. */
export function makeXpStore(read: () => AccountData, write: (data: AccountData) => void, games: Pick<XpStore, 'findDue' | 'settle'>): XpStore {
  return {
    ...games,
    async give({ eventId, accountId, day }, decide) {
      const data = read();
      const account = data.accounts.find(({ _id }) => _id === accountId);
      if (!account) return null;
      const known = data.xpEvents.find(({ _id }) => _id === eventId);
      if (known) return structuredClone({ event: known, account });
      const today = data.xpEvents.filter((event) => event.accountId === accountId && event.day === day);
      const { progress, event } = decide(progressOf(structuredClone(account)), structuredClone(today));
      const changed = { ...account, ...structuredClone(progress) };
      write({ ...data, accounts: data.accounts.map((other) => (other === account ? changed : other)), xpEvents: [...data.xpEvents, structuredClone(event)] });
      return structuredClone({ event, account: changed });
    },
    findAccounts: async (ids) => structuredClone(read().accounts.filter(({ _id }) => ids.includes(_id))),
    findEvents: async (ids) => structuredClone(read().xpEvents.filter(({ _id }) => ids.includes(_id))),
  };
}

/** As above: no await inside, so each is one step. */
export function makeDailyStore(read: () => AccountData, write: (data: AccountData) => void): DailyStore {
  return {
    find: async (id) => structuredClone(read().dailies.find(({ _id }) => _id === id) ?? null),
    async create(daily) {
      const data = read();
      const known = data.dailies.find(({ _id }) => _id === daily._id);
      if (!known) write({ ...data, dailies: [...data.dailies, structuredClone(daily)] });
      return structuredClone(known ?? daily);
    },
    async change(dailyId, accountId, decide) {
      const data = read();
      const account = data.accounts.find(({ _id }) => _id === accountId);
      const daily = data.dailies.find((one) => one._id === dailyId && one.accountId === accountId);
      if (!account || !daily) return null;
      const next = decide(structuredClone(daily), progressOf(structuredClone(account)));
      if (!next) return structuredClone({ daily, account });
      const changed = { ...account, ...structuredClone(next.progress) };
      write({
        ...data,
        accounts: data.accounts.map((other) => (other === account ? changed : other)),
        dailies: data.dailies.map((other) => (other === daily ? structuredClone(next.daily) : other)),
      });
      return structuredClone({ daily: next.daily, account: changed });
    },
    async addStats(changes) {
      const data = read();
      const questionStats = structuredClone(data.questionStats);
      for (const { characterId, attributeKey, add } of changes) {
        let stats = questionStats.find((one) => one.characterId === characterId && one.attributeKey === attributeKey);
        if (!stats) questionStats.push((stats = { _id: `${characterId}:${attributeKey}`, characterId, attributeKey }));
        for (const [key, amount] of Object.entries(add) as [keyof QuestionStats, number][]) stats[key] = (stats[key] ?? 0) + amount;
      }
      write({ ...data, questionStats });
    },
  };
}

/** As above: no await inside, so each is one step. Guests need no account. */
export function makeTowerStore(read: () => AccountData, write: (data: AccountData) => void): TowerStore {
  return {
    find: async (key) => structuredClone(read().towerRuns.find(({ _id }) => _id === key) ?? null),
    async change({ key, accountId }, decide) {
      const data = read();
      const account = data.accounts.find(({ _id }) => _id === accountId) ?? null;
      if (accountId !== null && !account) return null;
      const run = data.towerRuns.find(({ _id }) => _id === key) ?? null;
      const next = decide(structuredClone(run), account && progressWithTower(structuredClone(account)));
      if (!next) return structuredClone({ run, account });
      const changed = account && { ...account, ...structuredClone(next.progress) };
      write({
        ...data,
        accounts: data.accounts.map((other) => (other === account ? changed! : other)),
        towerRuns: [...data.towerRuns.filter((other) => other !== run), structuredClone(next.run)],
      });
      return structuredClone({ run: next.run, account: changed });
    },
  };
}

/** In memory, and what is in it, to look at. */
export function makeMemoryAccounts(removeFromGames: (accountId: string) => void = () => {}) {
  let data = nothing();
  const write = (next: AccountData) => void (data = next);
  const read = () => data;
  const settled: string[] = [];
  const xp = makeXpStore(read, write, { findDue: async () => [], settle: async (gameId) => void settled.push(gameId) });
  return { store: makeAccountStore(read, write, removeFromGames), xp, daily: makeDailyStore(read, write), tower: makeTowerStore(read, write), read, settled };
}

const fileOf = (folder: string) => join(folder, 'accounts.data');

/** What is in the file, also from another process. */
export const readAccounts = (folder: string): AccountData =>
  existsSync(fileOf(folder)) ? { ...nothing(), ...(deserialize(readFileSync(fileOf(folder))) as AccountData) } : nothing();

export function writeAccounts(folder: string, data: AccountData): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(`${fileOf(folder)}.part`, serialize(data));
  renameSync(`${fileOf(folder)}.part`, fileOf(folder));
}

/** For a test that needs an account with more than it can earn in a moment. The server reads the file each time, so it sees this at once. */
export function changeAccount(folder: string, username: string, changes: Partial<SavedAccount>): void {
  const data = readAccounts(folder);
  const account = data.accounts.find((one) => one.username === username);
  if (!account) throw new Error(`no account is called ${username}`);
  Object.assign(account, changes);
  writeAccounts(folder, data);
}

/** For a test that can't wait 15 seconds, or until midnight. */
export function changeDailies(folder: string, change: (daily: SavedDaily) => SavedDaily): void {
  const data = readAccounts(folder);
  writeAccounts(folder, { ...data, dailies: data.dailies.map(change) });
}

/** For a test that wants to win or lose a fight, or that can't wait a day. */
export function changeRuns(folder: string, change: (run: SavedRun) => SavedRun): void {
  const data = readAccounts(folder);
  writeAccounts(folder, { ...data, towerRuns: data.towerRuns.map(change) });
}

/** Survives when the server process is killed. */
export function makeFileAccounts(folder: string, removeFromGames: (accountId: string) => void, games: Pick<XpStore, 'findDue' | 'settle'>): { accounts: AccountStore; xp: XpStore; daily: DailyStore; tower: TowerStore } {
  const write = (data: AccountData) => writeAccounts(folder, data);
  const read = () => readAccounts(folder);
  return { accounts: makeAccountStore(read, write, removeFromGames), xp: makeXpStore(read, write, games), daily: makeDailyStore(read, write), tower: makeTowerStore(read, write) };
}
