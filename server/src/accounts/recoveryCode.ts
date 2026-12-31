// The code that lets a player choose a new password. It is shown once, and only its hash is
// saved, so nobody can look it up again: a lost one can only be replaced.

import { codeCharacters, recoveryCodeLength, usernameKey } from '@anime-draft/shared';
import { randomInt } from 'node:crypto';
import type { AccountStore } from '../persistence/accountStore.ts';
import { hashToken } from '../rooms/identity.ts';

/** About 79 bits of chance, so no one can guess it, not even with the hash. */
export const makeRecoveryCode = (): string =>
  Array.from({ length: recoveryCodeLength }, () => codeCharacters[randomInt(codeCharacters.length)]).join('');

/** For npm run accounts:recovery. The code from before stops working. Null if nobody has that name. */
export async function replaceRecoveryCode(store: AccountStore, username: string): Promise<{ username: string; code: string } | null> {
  const account = await store.findByKey(usernameKey(username));
  if (!account) return null;
  const code = makeRecoveryCode();
  await store.setRecoveryHash(account._id, hashToken(code));
  return { username: account.username, code };
}
