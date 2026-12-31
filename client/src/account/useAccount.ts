// The only file in this folder that pages and components use.

import { useSyncExternalStore } from 'react';
import { accounts, isPlainHttp } from '../room/useRoom.ts';
import { isProfilePath, subscribeToPath } from './profilePath.ts';

export type { AccountResult } from './accountStore.ts';
export { checkFilled, checkNewName, checkNewPassword, checkRecoveryCode } from './checkAccount.ts';
export { drawGoogleButton, type GoogleButtonText } from './googleButton.ts';
export { closeProfile, openProfile } from './profilePath.ts';

/** No password may cross a network in plain text, so the server refuses every sign-in on such an address. */
export const canSignInHere = !isPlainHttp;

/** Who is signed in, and what they can do about it. The component draws again after every change. */
export function useAccount() {
  const view = useSyncExternalStore(accounts.subscribe, accounts.read);
  return { ...view, ...accounts.actions };
}

/** Whether the address bar says /profile. */
export const useIsProfilePath = (): boolean => useSyncExternalStore(subscribeToPath, isProfilePath);
