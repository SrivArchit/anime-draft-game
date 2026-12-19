import { useSyncExternalStore } from 'react';
import { findSpot, type Place, type Spot } from './moon.ts';
import { useIsPhone } from './useMedia.ts';

/** Where the moon stands on this page, in this window. */
export function useSpot(place: Place): Spot {
  return findSpot(place, useIsPhone(), useWindowHeight());
}

function useWindowHeight(): number {
  return useSyncExternalStore(
    (onChange) => {
      addEventListener('resize', onChange);
      return () => removeEventListener('resize', onChange);
    },
    // Unlike innerHeight, it stays the same when a phone hides its address bar.
    () => document.documentElement.clientHeight,
  );
}
