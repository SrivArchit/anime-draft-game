// Reads and writes the accounts and signIns collections in MongoDB. xpStore.ts adds the XP.
//
// Everything in them but the username and the picture is private. No document may ever be
// sent: accounts/accountService.ts copies the few fields that a player may see.

import type { TitleKey } from '@anime-draft/shared';
import mongoose from 'mongoose';
import type { SavedPassword } from '../accounts/passwords.ts';
import type { TowerRecord } from '../tower/tower.ts';
import type { Progress } from '../xp/awards.ts';
import { removeDailies } from './dailyStore.ts';
import { deletedName, type SavedMatch } from './savedMatch.ts';
import { removeRun } from './towerStore.ts';
import { removeXpEvents } from './xpStore.ts';

/** With its XP, titles and record, which are missing until its first finished match. */
export type SavedAccount = Partial<Progress> & {
  /** PRIVATE. Random, and never shown to anyone. */
  _id: string;
  username: string;
  /** For comparing names. Unique. */
  usernameKey: string;
  /** PRIVATE. Null for an account that only uses Google. */
  password: SavedPassword | null;
  /** PRIVATE. Null until there is a password, or after the account was made with Google. */
  recoveryHash: string | null;
  /** PRIVATE. Google's own ID for the player, and the only thing kept from Google. Missing without Google. */
  googleId?: string;
  /** The Id of the character on the profile page. */
  pictureId: string | null;
  /** The title that shows by the name. Null or missing: none. */
  title?: TitleKey | null;
  /** Missing until the first run in the Tower. */
  tower?: TowerRecord;
  createdAt: Date;
};

export type SavedSignIn = {
  /** PRIVATE. The hash of the token in the cookie. */
  _id: string;
  accountId: string;
  startedAt: Date;
  endsAt: Date;
};

export type CreateResult = 'created' | 'NAME_TAKEN' | 'GOOGLE_TAKEN';
/** WRONG_PASSWORD: it is another one by now. */
export type ConnectResult = 'connected' | 'GOOGLE_TAKEN' | 'WRONG_PASSWORD';

export type AccountStore = {
  find: (accountId: string) => Promise<SavedAccount | null>;
  findByKey: (usernameKey: string) => Promise<SavedAccount | null>;
  findByGoogle: (googleId: string) => Promise<SavedAccount | null>;
  /** The database itself refuses a second account with one name or one Google ID. */
  create: (account: SavedAccount) => Promise<CreateResult>;
  setPicture: (accountId: string, pictureId: string | null) => Promise<void>;
  /** False if the player hasn't earned it. Null shows none. */
  setTitle: (accountId: string, title: TitleKey | null) => Promise<boolean>;
  setPassword: (accountId: string, password: SavedPassword) => Promise<void>;
  /** The first password of an account made with Google, which was asked just now. False if it has one by now, or another Google account. */
  addPassword: (accountId: string, googleId: string, password: SavedPassword, recoveryHash: string) => Promise<boolean>;
  /** A new recovery code, made by the person who runs the game. */
  setRecoveryHash: (accountId: string, recoveryHash: string) => Promise<void>;
  /** A new recovery code, asked for with this password. False if the password is another one by now. */
  renewRecovery: (accountId: string, passwordHash: string, recoveryHash: string) => Promise<boolean>;
  /** Uses up a recovery code and takes Google away, in one step. False if another request has just used it. */
  recover: (accountId: string, oldHash: string, password: SavedPassword, newHash: string) => Promise<boolean>;
  /** Adds Google, for this password. The database refuses a Google account that belongs to someone else. */
  connectGoogle: (accountId: string, passwordHash: string, googleId: string) => Promise<ConnectResult>;
  /** False if there is no password, because then Google is the only way in. */
  disconnectGoogle: (accountId: string) => Promise<boolean>;
  /** The account, its sign-ins, its XP, its daily questions, its run in the Tower, and its name in saved matches. */
  remove: (accountId: string) => Promise<void>;

  findSignIn: (tokenHash: string) => Promise<SavedSignIn | null>;
  addSignIn: (signIn: SavedSignIn) => Promise<void>;
  extendSignIn: (tokenHash: string, endsAt: Date) => Promise<void>;
  removeSignIn: (tokenHash: string) => Promise<void>;
  removeSignIns: (accountId: string) => Promise<void>;
  /** Keeps only this many of an account's sign-ins, the ones that began last. */
  keepNewestSignIns: (accountId: string, count: number) => Promise<void>;
};

const findAccounts = () => mongoose.connection.collection<SavedAccount>('accounts');
const findSignIns = () => mongoose.connection.collection<SavedSignIn>('signIns');
const findGames = () => mongoose.connection.collection<SavedMatch>('games');

/** Without these, two people could get one name. Called only when accounts are on. */
export async function createAccountIndexes(): Promise<void> {
  await findAccounts().createIndexes([
    { key: { usernameKey: 1 }, unique: true },
    { key: { googleId: 1 }, unique: true, partialFilterExpression: { googleId: { $type: 'string' } } },
  ]);
  await findSignIns().createIndexes([
    { key: { accountId: 1 } },
    // MongoDB deletes each sign-in when its endsAt time comes.
    { key: { endsAt: 1 }, expireAfterSeconds: 0 },
  ]);
}

export function createMongoAccountStore(): AccountStore {
  return {
    find: (accountId) => findAccounts().findOne({ _id: accountId }),
    findByKey: (usernameKey) => findAccounts().findOne({ usernameKey }),
    findByGoogle: (googleId) => findAccounts().findOne({ googleId }),
    async create(account) {
      try {
        await findAccounts().insertOne(account);
        return 'created';
      } catch (error) {
        const taken = findTaken(error);
        if (taken === 'usernameKey') return 'NAME_TAKEN';
        if (taken === 'googleId') return 'GOOGLE_TAKEN';
        throw error;
      }
    },
    async setPicture(accountId, pictureId) {
      await findAccounts().updateOne({ _id: accountId }, { $set: { pictureId } });
    },
    async setTitle(accountId, title) {
      // A list in MongoDB matches when one of its values does.
      const { matchedCount } = await findAccounts().updateOne(title === null ? { _id: accountId } : { _id: accountId, titles: title }, { $set: { title } });
      return matchedCount === 1;
    },
    async setPassword(accountId, password) {
      await findAccounts().updateOne({ _id: accountId }, { $set: { password } });
    },
    async addPassword(accountId, googleId, password, recoveryHash) {
      const { matchedCount } = await findAccounts().updateOne({ _id: accountId, googleId, password: null }, { $set: { password, recoveryHash } });
      return matchedCount === 1;
    },
    async setRecoveryHash(accountId, recoveryHash) {
      await findAccounts().updateOne({ _id: accountId }, { $set: { recoveryHash } });
    },
    async renewRecovery(accountId, passwordHash, recoveryHash) {
      const { matchedCount } = await findAccounts().updateOne({ _id: accountId, 'password.hash': passwordHash }, { $set: { recoveryHash } });
      return matchedCount === 1;
    },
    async recover(accountId, oldHash, password, newHash) {
      const changes = { $set: { password, recoveryHash: newHash }, $unset: { googleId: '' as const } };
      const { matchedCount } = await findAccounts().updateOne({ _id: accountId, recoveryHash: oldHash }, changes);
      return matchedCount === 1;
    },
    async connectGoogle(accountId, passwordHash, googleId) {
      try {
        const { matchedCount } = await findAccounts().updateOne({ _id: accountId, 'password.hash': passwordHash }, { $set: { googleId } });
        return matchedCount === 1 ? 'connected' : 'WRONG_PASSWORD';
      } catch (error) {
        if (findTaken(error) === 'googleId') return 'GOOGLE_TAKEN';
        throw error;
      }
    },
    async disconnectGoogle(accountId) {
      const { matchedCount } = await findAccounts().updateOne({ _id: accountId, password: { $ne: null } }, { $unset: { googleId: '' } });
      return matchedCount === 1;
    },
    async remove(accountId) {
      // The account goes last but one, so that a player can try again if the database fails halfway.
      const changes = { 'players.$[owner].username': deletedName, 'players.$[owner].accountId': null };
      await findGames().updateMany({ 'players.accountId': accountId }, { $set: changes }, { arrayFilters: [{ 'owner.accountId': accountId }] });
      await removeXpEvents(accountId);
      await removeDailies(accountId);
      await removeRun(accountId);
      await findAccounts().deleteOne({ _id: accountId });
      await findSignIns().deleteMany({ accountId });
      // Again, in case a match was giving it XP, or another tab got its questions or started a run, in this very moment.
      await removeXpEvents(accountId);
      await removeDailies(accountId);
      await removeRun(accountId);
    },

    findSignIn: (tokenHash) => findSignIns().findOne({ _id: tokenHash }),
    async addSignIn(signIn) {
      await findSignIns().insertOne(signIn);
    },
    async extendSignIn(tokenHash, endsAt) {
      await findSignIns().updateOne({ _id: tokenHash }, { $set: { endsAt } });
    },
    async removeSignIn(tokenHash) {
      await findSignIns().deleteOne({ _id: tokenHash });
    },
    async removeSignIns(accountId) {
      await findSignIns().deleteMany({ accountId });
    },
    async keepNewestSignIns(accountId, count) {
      // Sorted by _id too, so that two requests at once agree on the order.
      const older = await findSignIns().find({ accountId }, { projection: { _id: 1 } }).sort({ startedAt: -1, _id: 1 }).skip(count).toArray();
      if (older.length > 0) await findSignIns().deleteMany({ _id: { $in: older.map(({ _id }) => _id) } });
    },
  };
}

/** 11000 is MongoDB's code for a value that must be unique. Returns which field it was. */
function findTaken(error: unknown): string | null {
  const { code, keyPattern } = (error ?? {}) as { code?: unknown; keyPattern?: Record<string, unknown> };
  return code === 11000 ? (Object.keys(keyPattern ?? {})[0] ?? null) : null;
}
