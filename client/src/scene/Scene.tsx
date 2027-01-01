import type { RoomState } from '@anime-draft/shared';
import { useEffect, useRef } from 'react';
import { useAccount, useSidePage } from '../account/useAccount.ts';
import { useDaily } from '../daily/useDaily.ts';
import { useRoom } from '../room/useRoom.ts';
import { isLastLook } from '../components/rounds.ts';
import { CssMoon } from './CssMoon.tsx';
import { fullMoon, moonFor, towerGrowth, type Moon, type Place } from './moon.ts';
import type { SkyView } from './sky.ts';
import { useTower } from '../tower/useTower.ts';
import { useDrawing } from './useDrawing.ts';
import { useIsStill } from './useMedia.ts';
import { useSpot } from './useSpot.ts';

/** The sky, the moon and the sea behind every page. Only decoration: the seconds are always a number on the page too. */
export function Scene({ state }: { state: RoomState | null }) {
  const { ended, stateAt, isConnected, config } = useRoom();
  const { account } = useAccount();
  const sidePage = useSidePage();
  const isSidePage = sidePage === 'privacy' || sidePage === 'tower' || (sidePage !== null && account !== null);
  const { daily, receivedAt } = useDaily();
  const { tower, isFighting } = useTower();
  /** The climb on the page. Without one, the Tower's page stands like the other side pages. */
  const climb = !state && sidePage === 'tower' ? (tower?.run ?? null) : null;
  const isStill = useIsStill();
  const lastMoon = useRef<Moon>(fullMoon);

  // A player left out of a rematch still sees their results, in colour.
  const isLeftOut = ended === 'REMATCH_STARTED' && state !== null;
  const room = ended && !isLeftOut ? null : state;
  // A lost connection or an ended session: the room is only how it was.
  const isGrey = !isLeftOut && (ended !== null || (state !== null && !isConnected));
  const place = useSpot(findPlace());
  const spot = climb && tower ? { ...place, radius: place.radius * towerGrowth(climb.floor, tower.floors.length) } : place;

  function findPlace(): Place {
    if (climb) return isFighting ? 'results' : 'tower'; // a fight looks like a match's Clash
    if (!room) return isSidePage ? 'lobby' : 'landing'; // the pages beside the game stand like the lobby
    if (room.status === 'lobby') return 'lobby';
    if (room.status !== 'in_progress') return 'results';
    return room.openCards || room.round ? 'mega' : 'draft';
  }

  /** How long the look at a Mega draft's cards lasts, from /api/config. */
  const lookSeconds = () => config?.modes.find(({ key }) => key === room?.settings.mode)?.lookSeconds ?? 15;

  /** The moon is the timer of a turn, of a step of a Bid war, of the look at a Mega draft's cards, of the vote after the last pick, and of a daily question. */
  function readMoon(): Moon {
    if (!room && daily?.open) {
      return (lastMoon.current = moonFor({ remainingMs: daily.open.remainingMs, paused: false }, config?.accounts?.daily.seconds ?? 15, performance.now() - receivedAt));
    }
    const vote = room?.vote?.isOpen ? room.vote : null;
    const look = room?.look ?? null;
    // A Bid war's last two cards only show for a moment, so there is nothing to time.
    const step = room?.round && !isLastLook(room.round) ? room.round : null;
    const timer = room?.turn ?? step ?? (look && { remainingMs: look.remainingMs, paused: false }) ?? (vote && { remainingMs: vote.remainingMs, paused: false });
    const seconds = room?.turn || step ? room!.settings.turnSeconds : look ? lookSeconds() : (config?.voteSeconds ?? 30);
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
