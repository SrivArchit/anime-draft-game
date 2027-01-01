// The only file in this folder that pages and components use.

import { useSyncExternalStore } from 'react';
import { accounts, isPlainHttp } from '../room/useRoom.ts';
import { readSidePage, subscribeToPath, type SidePage } from './pagePath.ts';

export type { AccountResult } from './accountStore.ts';
export { checkFilled, checkNewName, checkNewPassword, checkRecoveryCode } from './checkAccount.ts';
export { drawGoogleButton } from './googleButton.ts';
export { closePage, openPage } from './pagePath.ts';

/** No password may cross a network in plain text, so the server refuses every sign-in on such an address. */
export const canSignInHere = !isPlainHttp;

/** Who is signed in, and what they can do about it. The component draws again after every change. */
export function useAccount() {
  const view = useSyncExternalStore(accounts.subscribe, accounts.read);
  return { ...view, ...accounts.actions };
}

/** Which page beside the game the address bar says: /profile, /daily, /tower or /privacy. */
export const useSidePage = (): SidePage | null => useSyncExternalStore(subscribeToPath, readSidePage);
