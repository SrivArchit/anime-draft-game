// Who is signed in, and every request about an account. Nothing here depends on React.
//
// The server decides everything. This file sends requests to /api/account and keeps the
// answers. The cookie that keeps a player signed in is out of its reach, on purpose.

import {
  accountReplySchema,
  picturesReplySchema,
  type Account,
  type AccountErrorCode,
  type AccountPicture,
  type AccountReply,
  type ChangePassword,
  type DeleteAccount,
  type PublicConfig,
  type TitleKey,
} from '@anime-draft/shared';
import { loadAccount, rememberAccount } from './rememberedAccount.ts';

export type AccountView = {
  /** False while the server has accounts off. Then nothing on the page may mention them. */
  isOn: boolean;
  /** The signed-in player. Null is a guest. Until the server has answered, it is what this browser remembers. */
  account: Account | null;
  /** The server has said who is signed in since the page opened. */
  isChecked: boolean;
  /** For Google's button. Null where it can't work. */
  googleClientId: string | null;
  /** A new recovery code, until the player has written it down. It is nowhere else, so this is the only time it shows. */
  recoveryCode: string | null;
};

/** The code is null when the server sent no answer. */
export type AccountResult = { ok: true } | { ok: false; code: AccountErrorCode | null; message: string };

export type AccountStoreOptions = {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  fetch: typeof fetch;
  /** The browser has another cookie now. The game's connection must start again, because it read the old one. */
  onNewCookie: () => void;
  /** Nobody uses this page right now, so it sends nothing. */
  isResting?: () => boolean;
};

export type AccountStore = ReturnType<typeof createAccountStore>;

/** Longer than a full line of password checks takes. */
const replyLimitMs = 20_000;
export const retryMs = 10_000;
export const noReply = 'The server didn’t answer. Try again.';

export function createAccountStore({ storage, fetch, onNewCookie, isResting = () => false }: AccountStoreOptions) {
  const remembered = loadAccount(storage);
  let view: AccountView = { isOn: remembered !== null, account: remembered, isChecked: false, googleClientId: null, recoveryCode: null };
  const listeners = new Set<() => void>();
  /** Goes up with every answer about who is signed in, so that a slow, older one can't undo a newer one. */
  let answers = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  function change(changes: Partial<AccountView>): void {
    view = { ...view, ...changes };
    for (const listener of listeners) listener();
  }

  function show(account: Account | null, recoveryCode = view.recoveryCode): void {
    answers += 1;
    rememberAccount(storage, account);
    change({ account, isChecked: true, recoveryCode });
  }

  // --- Requests -----------------------------------------------------------------

  /** Null without an answer that makes sense. */
  async function ask(path: string, body?: object): Promise<AccountReply | null> {
    const post = body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    try {
      const response = await fetch(`/api/account${path}`, { ...post, signal: AbortSignal.timeout(replyLimitMs) });
      return accountReplySchema.parse(await response.json());
    } catch {
      return null;
    }
  }

  /** `hasNewCookie`: a good answer brings another cookie, or takes the old one away. */
  async function send(path: string, body: object, hasNewCookie: boolean): Promise<AccountResult> {
    const reply = await ask(path, body);
    if (!reply) return { ok: false, code: null, message: noReply };
    if (!reply.ok) {
      // The sign-in ended, or was ended from another device.
      if (reply.error.code === 'NOT_SIGNED_IN' && view.account) {
        show(null);
        onNewCookie();
      }
      return { ok: false, ...reply.error };
    }
    show(reply.data.account, reply.data.recoveryCode ?? view.recoveryCode);
    if (hasNewCookie) onNewCookie();
    return { ok: true };
  }

  /** Asks the server who is signed in. */
  async function load(): Promise<void> {
    clearTimeout(retryTimer);
    if (!view.isOn) return;
    const before = answers;
    const reply = await ask('');
    if (before !== answers) return; // the player signed in or out in the meantime
    if (!reply?.ok) {
      // Nobody knows right now, so the page stays as it is. Entering a room asks again.
      // A page that rests asks nothing. It loads this again when it connects.
      retryTimer = setTimeout(() => void (isResting() || load()), retryMs);
      return;
    }
    const { account } = reply.data;
    const isSomeoneElse = view.isChecked && view.account?.username !== account?.username;
    show(account);
    if (isSomeoneElse) onNewCookie(); // another tab signed in or out
  }

  /** From /api/config, on every connect. Missing means that the server has accounts off. */
  function learn(accounts: PublicConfig['accounts']): void {
    if (accounts) {
      change({ isOn: true, googleClientId: accounts.googleClientId });
      void load();
    } else if (view.isOn) {
      rememberAccount(storage, null);
      change({ isOn: false, account: null, isChecked: false, googleClientId: null });
    }
  }

  const actions = {
    /** Asks again, for XP that came in the meantime. The page keeps what it has until then. */
    refresh: load,
    signUp: (username: string, password: string) => send('/sign-up', { username, password }, true),
    signIn: (username: string, password: string) => send('/sign-in', { username, password }, true),
    /** Without a username, a Google account that has no player yet gets NEEDS_USERNAME. */
    signInWithGoogle: (credential: string, username?: string) => send('/google', username === undefined ? { credential } : { credential, username }, true),
    recover: (username: string, code: string, password: string) => send('/recover', { username, code, password }, true),
    signOut: () => send('/sign-out', {}, true),
    signOutEverywhere: () => send('/sign-out-everywhere', {}, true),
    choosePicture: (characterId: string | null) => send('/picture', { characterId }, false),
    /** The one that shows by the name. Null shows none. */
    chooseTitle: (title: TitleKey | null) => send('/title', { title }, false),
    /** With the current password, or with Google's answer for the first one. That one signs nobody out. */
    changePassword: (change: ChangePassword) => send('/password', change, 'current' in change),
    /** The answer brings the new code, and its window then opens by itself. */
    renewRecoveryCode: (password: string) => send('/recovery-code', { password }, false),
    connectGoogle: (credential: string, password: string) => send('/connect-google', { credential, password }, false),
    disconnectGoogle: () => send('/disconnect-google', {}, false),
    deleteAccount: (proof: DeleteAccount) => send('/delete', proof, true),
    /** The player has the code now. */
    forgetRecoveryCode: () => change({ recoveryCode: null }),
    /** Every character that can be a profile picture. Null if the server doesn't answer. */
    async loadPictures(): Promise<AccountPicture[] | null> {
      try {
        const reply = picturesReplySchema.parse(await (await fetch('/api/account/pictures', { signal: AbortSignal.timeout(replyLimitMs) })).json());
        return reply.ok ? reply.data.pictures : null;
      } catch {
        return null;
      }
    },
  };

  return {
    actions,
    load,
    learn,
    /** The server has said that nobody is signed in here. */
    isGuest: (): boolean => view.isOn && view.isChecked && view.account === null,
    read: (): AccountView => view,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
