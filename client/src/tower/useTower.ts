// The only file in this folder that pages and components use.

import type { TowerFight } from '@anime-draft/shared';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useAccount } from '../account/useAccount.ts';
import { accounts } from '../room/useRoom.ts';
import { createTowerStore } from './towerStore.ts';

export { describeCleared, describeFighters, describePrize, mostShown, nameFighters, shortName } from './words.ts';

const store = createTowerStore({
  // Asked for each time, because a browser that blocks storage throws already here.
  storage: { getItem: (key) => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) },
  fetch: (...request) => fetch(...request),
  now: () => performance.now(),
  // So that the profile and what this browser remembers have the new XP too.
  onXp: () => void accounts.load(),
  onSignedOut: () => void accounts.load(),
});
document.addEventListener('visibilitychange', () => void (document.visibilityState === 'visible' && store.wakeUp()));

/** The climb and what a player can do. The component draws again after every change. */
export function useTower() {
  const view = useSyncExternalStore(store.subscribe, store.read);
  return { ...view, ...store.actions };
}

/** Used once, by the page. Signing in or out while it is open shows the other climb. */
export function useOpenTower(): void {
  const { account } = useAccount();
  const name = account?.username ?? null;
  useEffect(() => {
    store.open(name);
    return store.close;
  }, [name]);
}

/**
 * Which round of a fight the page shows: first both characters, then who got the point. The
 * server has decided the whole fight, so this is only a clock for showing it. It stands still
 * while the page waits for the first pictures.
 */
export function useFightClock(fight: TowerFight, lookMs: number, resultMs: number, isWaiting: boolean, onEnd: () => void) {
  const [beat, setBeat] = useState(0);
  const isLook = beat % 2 === 0;
  useEffect(() => {
    if (isWaiting) return;
    const timer = setTimeout(() => (beat + 1 === fight.rounds.length * 2 ? onEnd() : setBeat(beat + 1)), isLook ? lookMs : resultMs);
    return () => clearTimeout(timer);
  }, [beat, isWaiting]);
  return { index: Math.floor(beat / 2), isLook };
}
