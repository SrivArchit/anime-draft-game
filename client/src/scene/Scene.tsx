import type { RoomState } from '@anime-draft/shared';
import { useEffect, useRef } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { CssMoon } from './CssMoon.tsx';
import { fullMoon, moonFor, type Moon, type Place } from './moon.ts';
import type { SkyView } from './sky.ts';
import { useDrawing } from './useDrawing.ts';
import { useIsStill } from './useMedia.ts';
import { useSpot } from './useSpot.ts';

/** The sky, the moon and the sea behind every page. Only decoration: the seconds are always a number on the page too. */
export function Scene({ state }: { state: RoomState | null }) {
  const { ended, stateAt, isConnected, config } = useRoom();
  const isStill = useIsStill();
  const lastMoon = useRef<Moon>(fullMoon);

  // A player left out of a rematch still sees their results, in colour.
  const isLeftOut = ended === 'REMATCH_STARTED' && state !== null;
  const room = ended && !isLeftOut ? null : state;
  // A lost connection or an ended session: the room is only how it was.
  const isGrey = !isLeftOut && (ended !== null || (state !== null && !isConnected));
  const spot = useSpot(findPlace());

  function findPlace(): Place {
    if (!room) return 'landing';
    if (room.status === 'lobby') return 'lobby';
    return room.turn ? 'draft' : 'results';
  }

  /** The moon is the timer of a turn, and of the vote after the last pick. */
  function readMoon(): Moon {
    const vote = room?.vote?.isOpen ? room.vote : null;
    const timer = room?.turn ?? (vote && { remainingMs: vote.remainingMs, paused: false });
    const seconds = room?.turn ? room.settings.turnSeconds : (config?.voteSeconds ?? 30);
    if (!timer) lastMoon.current = fullMoon;
    // Without a connection the page can't know the time, so the shadow stays where it was.
    else if (isConnected) lastMoon.current = moonFor(timer, seconds, performance.now() - stateAt);
    return lastMoon.current;
  }

  // The drawing runs outside React. Through this it always reads the newest values.
  const newest = useRef<() => SkyView>(null);
  useEffect(() => {
    newest.current = () => ({ spot, moon: readMoon(), isStill });
  });

  const { canvas, isDrawn } = useDrawing(async (drawing) => {
    const { startSky } = await import('./sky.ts');
    await startSky(drawing, () => newest.current!());
  });

  return (
    <div aria-hidden className={`pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-bg [container-type:size] ${isGrey ? 'grayscale' : ''}`}>
      {!isDrawn && <CssMoon spot={spot} readMoon={readMoon} />}
      <canvas ref={canvas} data-sky className={`absolute inset-0 size-full ${isDrawn ? '' : 'invisible'}`} />
    </div>
  );
}
