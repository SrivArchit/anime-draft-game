import { useSyncExternalStore } from 'react';

/** True while the device matches a CSS media query. */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = matchMedia(query);
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
    () => matchMedia(query).matches,
  );
}

export const useIsPhone = (): boolean => useMedia('(width < 620px)');
export const useIsStill = (): boolean => useMedia('(prefers-reduced-motion: reduce)');
