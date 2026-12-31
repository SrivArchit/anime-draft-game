import { useEffect } from 'react';

/**
 * Keeps a phone's screen on. A phone that locks itself loses its connection, and with it the
 * match. Browsers allow it only on https and on localhost, and they end it whenever the page
 * is hidden, so it is asked for again. A browser that can't, or a low battery, is no problem.
 */
export function useWakeLock(isOn: boolean): void {
  useEffect(() => {
    if (!isOn || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let isOver = false;

    async function ask() {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      const asked = await navigator.wakeLock.request('screen').catch(() => null);
      if (isOver) void asked?.release();
      else lock = asked;
    }

    void ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      isOver = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release();
    };
  }, [isOn]);
}
