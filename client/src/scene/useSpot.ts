import { useSyncExternalStore } from 'react';
import { findSpot, type Place, type Spot } from './moon.ts';

function onResize(onChange: () => void): () => void {
  addEventListener('resize', onChange);
  return () => removeEventListener('resize', onChange);
}

/** The window's size in pixels. */
export function useWindowSize(): { width: number; height: number } {
  const width = useSyncExternalStore(onResize, () => innerWidth);
  // Unlike innerHeight, this stays the same when a phone hides its address bar.
  const height = useSyncExternalStore(onResize, () => document.documentElement.clientHeight);
  return { width, height };
}

/** Where the moon stands on this page, in this window. */
export function useSpot(place: Place): Spot {
  const { width, height } = useWindowSize();
  return findSpot(place, width, height);
}
