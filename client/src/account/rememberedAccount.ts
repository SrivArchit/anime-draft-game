import { accountSchema, type Account } from '@anime-draft/shared';

// The last account the server named, so that the page can show the name at once the next
// time. It proves nothing: only the cookie does, and code on the page can't read that.

const key = 'anime-draft-account';

export function loadAccount(storage: Pick<Storage, 'getItem'>): Account | null {
  try {
    return accountSchema.parse(JSON.parse(storage.getItem(key) ?? 'null'));
  } catch {
    return null; // nothing saved, something that isn't an account, or blocked storage
  }
}

/** Null means that nobody is signed in any more. */
export function rememberAccount(storage: Pick<Storage, 'setItem' | 'removeItem'>, account: Account | null): void {
  try {
    if (account) storage.setItem(key, JSON.stringify(account));
    else storage.removeItem(key);
  } catch {
    // Full or blocked storage. The name then shows a moment later the next time.
  }
}
