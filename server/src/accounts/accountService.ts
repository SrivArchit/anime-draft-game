// The rules for accounts: signing up and in, the recovery code, the profile and deleting.
// It knows nothing about HTTP or cookies: http/accounts.ts does that.
//
// Never log anything a player typed here, nor a token, a code or a hash.

import { usernameKey, type Account, type AccountErrorCode, type ChangePassword, type DeleteAccount, type TitleKey } from '@anime-draft/shared';
import { randomBytes } from 'node:crypto';
import { accountLimits, accountSettings, type AccountLimits } from '../config/game.ts';
import { errorText } from '../errorText.ts';
import type { AccountStore, SavedAccount } from '../persistence/accountStore.ts';
import type { CharacterCatalogue } from '../persistence/characterCatalogue.ts';
import { hashToken, makeToken, tokenMatches } from '../rooms/identity.ts';
import type { Badge } from '../rooms/room.ts';
import { createAddressLimiter } from '../sockets/rateLimiter.ts';
import { modes } from '../domain/modes/index.ts';
import { progressWithTower } from '../tower/tower.ts';
import { describeLevel } from '../xp/levels.ts';
import { badgeOf, showTitles } from '../xp/news.ts';
import { GoogleUnreachableError, type CheckGoogle } from './googleCheck.ts';
import { BusyError, createPasswords, isWeakPassword, type Passwords, type SavedPassword } from './passwords.ts';
import { makeRecoveryCode } from './recoveryCode.ts';

export type AccountServiceOptions = {
  store: AccountStore;
  catalogue: CharacterCatalogue;
  isDatabaseConnected: () => boolean;
  /** Null when .env has no Google client ID. */
  checkGoogle: CheckGoogle | null;
  /** What the rooms have to know. */
  rooms: {
    /** In a lobby, in a match, or still on its results page. */
    isAccountSeated: (accountId: string) => boolean;
    /** Takes the name and the account out of rooms where the player has left a match. */
    forgetAccount: (accountId: string) => void;
    /** Shows another title by the name, wherever the player is. */
    updateBadge: (accountId: string, badge: Badge) => void;
  };
  /** The name of the title `secret`, from .env. PRIVATE. Only a player who has it gets it. */
  secretTitle?: string | null;
  now?: () => number;
  // Only tests pass these.
  limits?: AccountLimits;
  passwords?: Passwords;
};

/** A new token means that the browser gets a new cookie. `null` means that it must forget the one it has. */
export type AccountResult =
  | { ok: true; account: Account | null; token?: string | null; recoveryCode?: string }
  | { ok: false; code: AccountErrorCode };

/** Who enters a room. The account ID is private: it stays on the server. */
export type Entrant = { accountId: string; username: string; badge: Badge };

export type AccountService = ReturnType<typeof createAccountService>;

/** Ends a request with a reason for the player. */
class Refusal extends Error {
  code: AccountErrorCode;
  constructor(code: AccountErrorCode) {
    super(code);
    this.code = code;
  }
}

class TooSlowError extends Error {}

export function createAccountService(options: AccountServiceOptions) {
  const { store, catalogue, isDatabaseConnected, checkGoogle, rooms, secretTitle = null, now = Date.now, limits = accountLimits, passwords = createPasswords() } = options;
  const { signInMs, extendAfterMs, signInsPerAccount, databaseLimitMs, enterLimitMs } = accountSettings;
  const requests = createAddressLimiter(limits.requestsPerAddress, now);
  const signUps = createAddressLimiter(limits.signUpsPerAddress, now);
  const wrongByAddress = createAddressLimiter(limits.wrongPerAddress, now);
  const wrongByBoth = createAddressLimiter(limits.wrongPerAccountAndAddress, now);
  const wrongByAccount = createAddressLimiter(limits.wrongPerAccount, now);
  const rightPasswords = createAddressLimiter(limits.rightPerAccount, now);
  const rightCodes = createAddressLimiter(limits.rightPerAccount, now);
  const limiters = [requests, signUps, wrongByAddress, wrongByBoth, wrongByAccount, rightPasswords, rightCodes];
  /** Accounts deleted since the server started, in case one is just entering a room. */
  const deleted = new Set<string>();

  // --- Helpers ----------------------------------------------------------------

  /** Every use of the database goes through here, so that nobody waits for one that is gone. */
  async function ask<Result>(question: Promise<Result>, limitMs = databaseLimitMs): Promise<Result> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooSlow = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TooSlowError('The database was too slow.')), limitMs);
    });
    try {
      return await Promise.race([question, tooSlow]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Runs one request. Whatever goes wrong, the player gets a reason and the log gets nothing private. */
  async function run(address: string, work: () => Promise<Extract<AccountResult, { ok: true }>>): Promise<AccountResult> {
    if (!requests.allow(address)) return { ok: false, code: 'TOO_MANY_TRIES' };
    if (!isDatabaseConnected()) return { ok: false, code: 'TRY_AGAIN' };
    try {
      return await work();
    } catch (error) {
      if (error instanceof Refusal) return { ok: false, code: error.code };
      if (error instanceof BusyError) return { ok: false, code: 'BUSY' };
      // Google's or the database's trouble, not a bug. The text holds nothing from the request.
      if (!(error instanceof GoogleUnreachableError)) console.error('An account request failed.', errorText(error));
      return { ok: false, code: 'TRY_AGAIN' };
    }
  }

  /**
   * One guess at a password or a recovery code. It counts before the answer is known, so many
   * at once can't slip through, and a right one is taken back. Wrong ones count for the account
   * from this address, so that a stranger can't lock out its owner.
   *
   * Right ones have a limit too, for the account from all addresses. Once it is reached,
   * nothing is checked any more, so the answer doesn't tell whether a password was right.
   */
  async function guess(key: string, address: string, isRight: () => Promise<boolean>, wrong: AccountErrorCode): Promise<void> {
    const both = `${address} ${key}`;
    const rightOnes = wrong === 'WRONG_RECOVERY' ? rightCodes : rightPasswords;
    if (rightOnes.isFull(key)) throw new Refusal('TOO_MANY_TRIES');
    if (!wrongByAddress.allow(address) || !wrongByBoth.allow(both) || !wrongByAccount.allow(key)) throw new Refusal('TOO_MANY_TRIES');
    const takeBack = () => {
      wrongByAddress.undo(address);
      wrongByBoth.undo(both);
      wrongByAccount.undo(key);
    };
    let right: boolean;
    try {
      right = await isRight();
    } catch (error) {
      takeBack(); // nobody knows whether it was right
      throw error;
    }
    if (!right) throw new Refusal(wrong);
    takeBack();
    // Counted only now, or a flood of wrong ones could use these up. Many right ones at once can still be too many.
    if (!rightOnes.allow(key)) throw new Refusal('TOO_MANY_TRIES');
  }

  async function readGoogle(credential: string): Promise<string> {
    const googleId = checkGoogle && (await checkGoogle(credential));
    if (!googleId) throw new Refusal('WRONG_GOOGLE');
    return googleId;
  }

  /** Copies the fields that the player may see. Never send the account itself. */
  function view(account: SavedAccount): Account {
    const { username, pictureId, password, googleId } = account;
    const { xp, titles: earned, record, tower } = progressWithTower(account);
    const { titles, name } = showTitles(earned, secretTitle);
    const { title } = badgeOf(account);
    const character = catalogue.characters.find(({ slug, isHidden }) => slug === pictureId && !isHidden);
    const picture = character ? { characterId: character.slug, name: character.name, anime: character.anime, imageUrl: character.imageUrl } : null;
    return {
      ...{ username, picture, hasPassword: password !== null, hasGoogle: googleId !== undefined },
      level: describeLevel(xp),
      title: title !== null && titles.includes(title) ? title : null,
      ...{ titles, ...name },
      record: modes.map(({ key }) => ({ mode: key, matches: record[key]?.matches ?? 0, wins: record[key]?.wins ?? 0 })),
      tower: { bestFloor: tower.bestFloor, runs: tower.runs },
    };
  }

  /**
   * Checking a password takes a moment. If the player changed it in that moment, or deleted
   * the account, every sign-in was ended before this one began. So it looks once more
   * afterwards, or someone with the old password could stay signed in.
   */
  async function startSignIn(accountId: string, isStillRight: (account: SavedAccount) => boolean): Promise<string> {
    const token = makeToken();
    const time = now();
    await ask(store.addSignIn({ _id: hashToken(token), accountId, startedAt: new Date(time), endsAt: new Date(time + signInMs) }));
    await ask(store.keepNewestSignIns(accountId, signInsPerAccount));
    const account = await ask(store.find(accountId));
    if (account && isStillRight(account)) return token;
    await ask(store.removeSignIn(hashToken(token)));
    throw new Refusal('WRONG_SIGN_IN');
  }

  const hasPassword = (saved: SavedPassword | null) => (account: SavedAccount) => account.password?.hash === saved?.hash;

  /** The account that a cookie's token belongs to. Null for every token that isn't valid now. */
  async function findOwner(token: string, limitMs?: number): Promise<{ account: SavedAccount; endsAt: number } | null> {
    const signIn = await ask(store.findSignIn(hashToken(token)), limitMs);
    // MongoDB deletes ended ones only about once a minute.
    if (!signIn || signIn.endsAt.getTime() <= now()) return null;
    const account = await ask(store.find(signIn.accountId), limitMs);
    return account && { account, endsAt: signIn.endsAt.getTime() };
  }

  async function mustBeSignedIn(token: string | null): Promise<SavedAccount> {
    const owner = token === null ? null : await findOwner(token);
    if (!owner) throw new Refusal('NOT_SIGNED_IN');
    return owner.account;
  }

  /** The reply after a change, with the account as it is now. */
  async function viewAgain(accountId: string): Promise<Account> {
    const account = await ask(store.find(accountId));
    if (!account) throw new Refusal('NOT_SIGNED_IN');
    return view(account);
  }

  async function create(username: string, ways: Pick<SavedAccount, 'password' | 'recoveryHash' | 'googleId'>): Promise<SavedAccount> {
    const account: SavedAccount = {
      _id: `a_${randomBytes(12).toString('base64url')}`,
      username,
      usernameKey: usernameKey(username),
      pictureId: null,
      createdAt: new Date(now()),
      ...ways,
    };
    const result = await ask(store.create(account));
    if (result !== 'created') throw new Refusal(result);
    return account;
  }

  /** Before the slow part of a sign-up. The database still has the last word. */
  async function mustBeFree(username: string, address: string): Promise<void> {
    if (!(await ask(store.findByKey(usernameKey(username))))) return;
    // Counted, so that nobody can go through a long list of names.
    throw new Refusal(wrongByAddress.allow(address) ? 'NAME_TAKEN' : 'TOO_MANY_TRIES');
  }

  function countSignUp(address: string): void {
    if (!signUps.allow(address)) throw new Refusal('TOO_MANY_TRIES');
  }

  // --- Signing in -------------------------------------------------------------

  const signUp = (address: string, { username, password }: { username: string; password: string }) =>
    run(address, async () => {
      if (isWeakPassword(password, username)) throw new Refusal('WEAK_PASSWORD');
      await mustBeFree(username, address);
      countSignUp(address);
      const recoveryCode = makeRecoveryCode();
      const account = await create(username, { password: await passwords.hash(password), recoveryHash: hashToken(recoveryCode) });
      return { ok: true, account: view(account), token: await startSignIn(account._id, hasPassword(account.password)), recoveryCode };
    });

  const signIn = (address: string, { username, password }: { username: string; password: string }) =>
    run(address, async () => {
      const key = usernameKey(username);
      let account: SavedAccount | null = null;
      const isRight = async () => {
        account = await ask(store.findByKey(key));
        return passwords.check(password, account?.password ?? null); // as slow for a name that doesn't exist
      };
      await guess(key, address, isRight, 'WRONG_SIGN_IN');
      const found = account as SavedAccount | null; // TypeScript doesn't see that isRight set it
      if (!found) throw new Refusal('WRONG_SIGN_IN');
      return { ok: true, account: view(found), token: await startSignIn(found._id, hasPassword(found.password)) };
    });

  /** Never joins a Google account to an account that exists, even if the names are the same. */
  const signInWithGoogle = (address: string, { credential, username }: { credential: string; username?: string | undefined }) =>
    run(address, async () => {
      const googleId = await readGoogle(credential);
      let account = await ask(store.findByGoogle(googleId));
      if (!account) {
        if (username === undefined) throw new Refusal('NEEDS_USERNAME');
        await mustBeFree(username, address);
        countSignUp(address);
        account = await create(username, { password: null, recoveryHash: null, googleId });
      }
      return { ok: true, account: view(account), token: await startSignIn(account._id, (latest) => latest.googleId === googleId) };
    });

  /**
   * A recovery code works once. Someone else may have had the password, so it ends every other
   * sign-in and disconnects Google: that person could have connected their own account.
   */
  const recover = (address: string, { username, code, password }: { username: string; code: string; password: string }) =>
    run(address, async () => {
      if (isWeakPassword(password, username)) throw new Refusal('WEAK_PASSWORD');
      const key = usernameKey(username);
      const recoveryCode = makeRecoveryCode();
      let accountId = '';
      let newPassword: SavedPassword | null = null;
      const isRight = async () => {
        const account = await ask(store.findByKey(key));
        // Worked out first and always, so that the time tells nothing about the name or the code.
        newPassword = await passwords.hash(password);
        if (!account?.recoveryHash || !tokenMatches(code, account.recoveryHash)) return false;
        accountId = account._id;
        return ask(store.recover(accountId, account.recoveryHash, newPassword, hashToken(recoveryCode)));
      };
      await guess(key, address, isRight, 'WRONG_RECOVERY');
      await ask(store.removeSignIns(accountId));
      return { ok: true, account: await viewAgain(accountId), token: await startSignIn(accountId, hasPassword(newPassword)), recoveryCode };
    });

  /** Who is signed in, for the page. A visit makes the sign-in last longer. A guest needs no database. */
  async function read(address: string, token: string | null): Promise<AccountResult> {
    if (token === null) return requests.allow(address) ? { ok: true, account: null } : { ok: false, code: 'TOO_MANY_TRIES' };
    return run(address, async () => {
      const owner = await findOwner(token);
      if (!owner) return { ok: true, account: null, token: null };
      if (owner.endsAt - now() > signInMs - extendAfterMs) return { ok: true, account: view(owner.account) };
      await ask(store.extendSignIn(hashToken(token), new Date(now() + signInMs)));
      return { ok: true, account: view(owner.account), token };
    });
  }

  const signOut = (address: string, token: string | null) =>
    run(address, async () => {
      if (token !== null) await ask(store.removeSignIn(hashToken(token)));
      return { ok: true, account: null, token: null };
    });

  const signOutEverywhere = (address: string, token: string | null) =>
    run(address, async () => {
      const { _id } = await mustBeSignedIn(token);
      await ask(store.removeSignIns(_id));
      return { ok: true, account: null, token: null };
    });

  // --- The profile ------------------------------------------------------------

  const choosePicture = (address: string, token: string | null, { characterId }: { characterId: string | null }) =>
    run(address, async () => {
      const { _id } = await mustBeSignedIn(token);
      const isKnown = characterId === null || catalogue.characters.some(({ slug, isHidden }) => slug === characterId && !isHidden);
      if (!isKnown) throw new Refusal('UNKNOWN_PICTURE');
      await ask(store.setPicture(_id, characterId));
      return { ok: true, account: await viewAgain(_id) };
    });

  /** The title that everyone sees by the name, or null for none. Rooms show it at once. */
  const chooseTitle = (address: string, token: string | null, { title }: { title: TitleKey | null }) =>
    run(address, async () => {
      const { _id } = await mustBeSignedIn(token);
      // Without a name in .env nobody has the secret title, also not someone who won it before.
      const isMissing = title === 'secret' && secretTitle === null;
      if (isMissing || !(await ask(store.setTitle(_id, title)))) throw new Refusal('TITLE_NOT_EARNED');
      const account = await ask(store.find(_id));
      if (!account) throw new Refusal('NOT_SIGNED_IN');
      rooms.updateBadge(_id, badgeOf(account));
      return { ok: true, account: view(account) };
    });

  /**
   * Also ends every other sign-in. The first password of a Google account comes with a recovery
   * code, and asks Google again: being signed in isn't enough for a new way in.
   */
  const changePassword = (address: string, token: string | null, change: ChangePassword) =>
    run(address, async () => {
      const { password } = change;
      const account = await mustBeSignedIn(token);
      if (isWeakPassword(password, account.username)) throw new Refusal('WEAK_PASSWORD');
      if ('credential' in change) {
        const googleId = await readGoogle(change.credential);
        if (googleId !== account.googleId) throw new Refusal('WRONG_GOOGLE');
        const recoveryCode = makeRecoveryCode();
        const isAdded = account.password === null && (await ask(store.addPassword(account._id, googleId, await passwords.hash(password), hashToken(recoveryCode))));
        if (!isAdded) throw new Refusal('WRONG_PASSWORD'); // another tab was first
        return { ok: true, account: await viewAgain(account._id), recoveryCode };
      }
      await guess(account.usernameKey, address, () => passwords.check(change.current, account.password), 'WRONG_PASSWORD');
      const newPassword = await passwords.hash(password);
      await ask(store.setPassword(account._id, newPassword));
      await ask(store.removeSignIns(account._id));
      return { ok: true, account: view(account), token: await startSignIn(account._id, hasPassword(newPassword)) };
    });

  /**
   * For a player who lost the recovery code. The one from before stops working, and nobody is
   * signed out. The code counts only while the password is still the one that was checked:
   * otherwise someone with an old password could keep a way back in.
   */
  const renewRecoveryCode = (address: string, token: string | null, { password }: { password: string }) =>
    run(address, async () => {
      const account = await mustBeSignedIn(token);
      const saved = account.password;
      const recoveryCode = makeRecoveryCode();
      await guess(account.usernameKey, address, () => passwords.check(password, saved), 'WRONG_PASSWORD');
      // Saved only once the try is allowed, or a refused one could end the code that the player has.
      if (!saved || !(await ask(store.renewRecovery(account._id, saved.hash, hashToken(recoveryCode))))) throw new Refusal('WRONG_PASSWORD');
      return { ok: true, account: view(account), recoveryCode };
    });

  /** Google counts only while the password is still the one that was checked, as for a new recovery code. */
  const connectGoogle = (address: string, token: string | null, { credential, password }: { credential: string; password: string }) =>
    run(address, async () => {
      const account = await mustBeSignedIn(token);
      const saved = account.password;
      const googleId = await readGoogle(credential);
      await guess(account.usernameKey, address, () => passwords.check(password, saved), 'WRONG_PASSWORD');
      const result = saved ? await ask(store.connectGoogle(account._id, saved.hash, googleId)) : 'WRONG_PASSWORD';
      if (result !== 'connected') throw new Refusal(result);
      return { ok: true, account: await viewAgain(account._id) };
    });

  const disconnectGoogle = (address: string, token: string | null) =>
    run(address, async () => {
      const { _id } = await mustBeSignedIn(token);
      if (!(await ask(store.disconnectGoogle(_id)))) throw new Refusal('LAST_WAY');
      return { ok: true, account: await viewAgain(_id) };
    });

  const deleteAccount = (address: string, token: string | null, proof: DeleteAccount) =>
    run(address, async () => {
      const account = await mustBeSignedIn(token);
      if (rooms.isAccountSeated(account._id)) throw new Refusal('IN_ROOM');
      if ('password' in proof) {
        await guess(account.usernameKey, address, () => passwords.check(proof.password, account.password), 'WRONG_PASSWORD');
      } else if ((await readGoogle(proof.credential)) !== account.googleId) {
        throw new Refusal('WRONG_GOOGLE');
      }
      // Again, because checking took a moment. From here on, it can't enter a room any more.
      if (rooms.isAccountSeated(account._id)) throw new Refusal('IN_ROOM');
      deleted.add(account._id);
      try {
        await ask(store.remove(account._id));
      } catch (error) {
        deleted.delete(account._id); // the player can try again
        throw error;
      }
      rooms.forgetAccount(account._id);
      return { ok: true, account: null, token: null };
    });

  /** The characters to choose a picture from. Copied field by field: the whole character has its ratings. */
  const listPictures = () =>
    catalogue.characters
      .filter(({ isHidden }) => !isHidden)
      .map(({ slug, name, anime, imageUrl }) => ({ characterId: slug, name, anime, imageUrl }));

  // --- Entering a room --------------------------------------------------------

  /** For create_room and join_room. Returning to a room never asks, so a slow database costs nobody a seat. */
  async function findEntrant(token: string): Promise<Entrant | 'SIGNED_OUT' | 'ACCOUNT_NOT_CHECKED'> {
    if (!isDatabaseConnected()) return 'ACCOUNT_NOT_CHECKED';
    try {
      const owner = await findOwner(token, enterLimitMs / 2); // it asks twice
      return owner ? { accountId: owner.account._id, username: owner.account.username, badge: badgeOf(owner.account) } : 'SIGNED_OUT';
    } catch (error) {
      console.error('Checking an account failed.', errorText(error));
      return 'ACCOUNT_NOT_CHECKED';
    }
  }

  /** For the daily questions. Null for a guest. It throws when the database doesn't answer. */
  const findSignedIn = async (token: string): Promise<SavedAccount | null> => (await findOwner(token))?.account ?? null;

  return {
    ...{ signUp, signIn, signInWithGoogle, recover, read, signOut, signOutEverywhere },
    ...{ choosePicture, chooseTitle, changePassword, renewRecoveryCode, connectGoogle, disconnectGoogle, deleteAccount, listPictures },
    findEntrant,
    findSignedIn,
    /** Asked again in the very moment of entering. */
    isDeleted: (accountId: string) => deleted.has(accountId),
    /** Counts one request that never gets as far as the functions above. */
    allowRequest: (address: string) => requests.allow(address),
    /** Once a minute. Without this, the lists would grow forever. */
    cleanUp: () => limiters.forEach((limiter) => limiter.removeEnded()),
  };
}
