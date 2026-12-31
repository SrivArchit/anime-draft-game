// The only file in this folder that pages and components use.

import { useSyncExternalStore } from 'react';
import { accounts, isPlainHttp } from '../room/useRoom.ts';
import { readPlayerPage, subscribeToPath, type PlayerPage } from './pagePath.ts';

export type { AccountResult } from './accountStore.ts';
export { checkFilled, checkNewName, checkNewPassword, checkRecoveryCode } from './checkAccount.ts';
export { drawGoogleButton, type GoogleButtonText } from './googleButton.ts';
export { closePage, openPage } from './pagePath.ts';

/** No password may cross a network in plain text, so the server refuses every sign-in on such an address. */
export const canSignInHere = !isPlainHttp;

/** Who is signed in, and what they can do about it. The component draws again after every change. */
export function useAccount() {
  const view = useSyncExternalStore(accounts.subscribe, accounts.read);
  return { ...view, ...accounts.actions };
}

/** Which page of a signed-in player the address bar says: /profile or /daily. */
export const usePlayerPage = (): PlayerPage | null => useSyncExternalStore(subscribeToPath, readPlayerPage);
