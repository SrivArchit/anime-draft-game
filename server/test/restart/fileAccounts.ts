// A stand-in for the accounts and signIns collections, in memory or in a file. It refuses a
// second account with one name or one Google ID, as MongoDB's unique indexes do.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import type { AccountStore, SavedAccount, SavedSignIn } from '../../src/persistence/accountStore.ts';

export type AccountData = { accounts: SavedAccount[]; signIns: SavedSignIn[] };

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
    setPassword: async (id, password) => void change(({ _id }) => _id === id, { password }),
    addPassword: async (id, password, recoveryHash) => change((account) => account._id === id && account.password === null, { password, recoveryHash }),
    setRecoveryHash: async (id, recoveryHash) => void change(({ _id }) => _id === id, { recoveryHash }),
    renewRecovery: async (id, passwordHash, recoveryHash) => change((account) => account._id === id && account.password?.hash === passwordHash, { recoveryHash }),
    recover: async (id, oldHash, password, recoveryHash) => change((account) => account._id === id && account.recoveryHash === oldHash, { password, recoveryHash }),
    async connectGoogle(id, googleId) {
      if (read().accounts.some((account) => account.googleId === googleId && account._id !== id)) return false;
      change(({ _id }) => _id === id, { googleId });
      return true;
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
      const { accounts, signIns } = read();
      write({ accounts: accounts.filter(({ _id }) => _id !== id), signIns: signIns.filter(({ accountId }) => accountId !== id) });
    },
    findSignIn: async (hash) => structuredClone(read().signIns.find(({ _id }) => _id === hash) ?? null),
    addSignIn: async (signIn) => changeSignIns((all) => [...all, signIn]),
    extendSignIn: async (hash, endsAt) => changeSignIns((all) => all.map((signIn) => (signIn._id === hash ? { ...signIn, endsAt } : signIn))),
    removeSignIn: async (hash) => changeSignIns((all) => all.filter(({ _id }) => _id !== hash)),
    removeSignIns: async (id) => changeSignIns((all) => all.filter(({ accountId }) => accountId !== id)),
  };
}

/** In memory, and what is in it, to look at. */
export function makeMemoryAccounts(removeFromGames: (accountId: string) => void = () => {}) {
  let data: AccountData = { accounts: [], signIns: [] };
  return { store: makeAccountStore(() => data, (next) => void (data = next), removeFromGames), read: () => data };
}

const fileOf = (folder: string) => join(folder, 'accounts.data');

/** What is in the file, also from another process. */
export const readAccounts = (folder: string): AccountData =>
  existsSync(fileOf(folder)) ? (deserialize(readFileSync(fileOf(folder))) as AccountData) : { accounts: [], signIns: [] };

/** Survives when the server process is killed. */
export function makeFileAccounts(folder: string, removeFromGames: (accountId: string) => void): AccountStore {
  const write = (data: AccountData) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(`${fileOf(folder)}.part`, serialize(data));
    renameSync(`${fileOf(folder)}.part`, fileOf(folder));
  };
  return makeAccountStore(() => readAccounts(folder), write, removeFromGames);
}
