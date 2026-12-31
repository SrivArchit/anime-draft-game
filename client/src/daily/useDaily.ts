// The only file in this folder that pages and components use.

import { useEffect, useSyncExternalStore } from 'react';
import { accounts, onConnect, resting } from '../room/useRoom.ts';
import { createDailyStore } from './dailyStore.ts';

export { describeResult, describeWait, xpOfNewest } from './words.ts';

const store = createDailyStore({
  fetch: (...request) => fetch(...request),
  now: () => performance.now(),
  // So that the profile and what this browser remembers have the new XP too.
  onXp: () => void accounts.load(),
  onSignedOut: () => void accounts.load(),
  isResting: () => resting.isResting(),
});
onConnect(store.wakeUp); // such as after a rest
document.addEventListener('visibilitychange', () => void (document.visibilityState === 'visible' && store.wakeUp()));

/** Today's questions and what a player can do. The component draws again after every change. */
export function useDaily() {
  const view = useSyncExternalStore(store.subscribe, store.read);
  return { ...view, ...store.actions };
}

/** Used once, by the page. The questions load when it opens. */
export function useOpenDaily(): void {
  useEffect(() => {
    store.open();
    return store.close;
  }, []);
}
