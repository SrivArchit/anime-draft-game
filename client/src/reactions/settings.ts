// Whether this browser hides other players' emoji, and the 2 seconds after sending one.
// The first is remembered between visits. Every tray on the page shares both.

import { useSyncExternalStore } from 'react';

const key = 'anime-draft-hide-reactions';

/** Null where the browser refuses storage. The choice then lasts until the page closes. */
function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

let isHidden = storage()?.getItem(key) === 'true';
let readyAt = 0;
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function setHideReactions(hide: boolean): void {
  isHidden = hide;
  try {
    storage()?.setItem(key, String(hide));
  } catch {
    // Full or refused. It still works on this page.
  }
  tell();
}

/** True when this player has chosen not to see other players' emoji. Their own still show. */
export const useHideReactions = (): boolean => useSyncExternalStore(subscribe, () => isHidden);

/** After sending, every tray greys out until the server takes the next one. */
export function waitAfterSending(ms: number): void {
  readyAt = performance.now() + ms;
  tell();
  setTimeout(tell, ms);
}

export const useIsWaitingToReact = (): boolean => useSyncExternalStore(subscribe, () => performance.now() < readyAt);
