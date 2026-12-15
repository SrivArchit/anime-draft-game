import { useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';

// One connection for the whole page.
export const socket = io({
  // The default waits up to 5 seconds between attempts, which is half of the
  // 10 seconds a player has to return to a match.
  reconnectionDelayMax: 2_000,
});

function subscribe(onChange: () => void) {
  socket.on('connect', onChange);
  socket.on('disconnect', onChange);
  return () => {
    socket.off('connect', onChange);
    socket.off('disconnect', onChange);
  };
}

/** True while connected. The component redraws whenever this changes. */
export const useIsConnected = () => useSyncExternalStore(subscribe, () => socket.connected);
