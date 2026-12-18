import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { CssMoon } from './CssMoon.tsx';
import { findSpot, fullMoon, moonFor, type Moon, type Place } from './moon.ts';
import type { SkyView } from './sky.ts';

/** The sky, the moon and the sea behind every page. Only decoration: the seconds are always a number on the page too. */
export function Scene() {
  const { ended, state, stateAt, isConnected } = useRoom();
  const isPhone = useMedia('(width < 620px)');
  const isStill = useMedia('(prefers-reduced-motion: reduce)');
  const [isDrawn, setDrawn] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const lastMoon = useRef<Moon>(fullMoon);

  const room = ended ? null : state;
  const spot = findSpot(findPlace(), isPhone);

  function findPlace(): Place {
    if (!room) return 'landing';
    if (room.status === 'lobby') return 'lobby';
    return room.turn ? 'draft' : 'results';
  }

  function readMoon(): Moon {
    if (!room?.turn) lastMoon.current = fullMoon;
    // Without a connection the page can't know the time, so the shadow stays where it was.
    else if (isConnected) lastMoon.current = moonFor(room.turn, room.settings.turnSeconds, performance.now() - stateAt);
    return lastMoon.current;
  }

  // The drawing runs outside React. Through this it always reads the newest values.
  const newest = useRef<() => SkyView>(null);
  useEffect(() => {
    newest.current = () => ({ spot, moon: readMoon(), isStill });
  });

  useEffect(() => {
    // Null when the browser has no WebGL, or only a slow one without a graphics card.
    const context = canvas.current?.getContext('webgl2', { antialias: false, depth: false, failIfMajorPerformanceCaveat: true });
    if (!canvas.current || !context) return;
    const stop = new AbortController();
    const options = { canvas: canvas.current, context, read: () => newest.current!(), onDrawn: setDrawn, signal: stop.signal };
    import('./sky.ts')
      .then(({ startSky }) => startSky(options))
      // The game works without the sky, so after a failed download the plain moon stays.
      .catch((error: unknown) => console.warn('The sky could not be drawn.', error));
    return () => stop.abort();
  }, []);

  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-bg [container-type:size]">
      {!isDrawn && <CssMoon spot={spot} readMoon={readMoon} />}
      <canvas ref={canvas} className={`absolute inset-0 size-full ${isDrawn ? '' : 'invisible'}`} />
    </div>
  );
}

/** True while the device matches a CSS media query. */
function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = matchMedia(query);
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
    () => matchMedia(query).matches,
  );
}
