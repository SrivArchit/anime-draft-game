import type { RoomState } from '@anime-draft/shared';
import { useLayoutEffect, useRef, useState } from 'react';
import { useIsStill } from '../scene/useMedia.ts';
import { Flight, landingMark } from './Flight.tsx';
import { buildKey } from './teams.ts';

type Flying = { pick: RoomState['selections'][number]; from: string };

/**
 * A Bid war: when both sides have placed, both cards fly to their slots at once, over the
 * next round. Only a picture, like Flights: nothing waits for it. A page that missed the
 * placing, such as after a refresh, shows none.
 */
export function RoundFlights({ state }: { state: RoomState }) {
  const isStill = useIsStill();
  const { round, selections } = state;
  /** The round on the page before this state, once its cards were both turned over. */
  const seen = useRef<{ openId: string; pickCount: number } | null>(null);
  const [flying, setFlying] = useState<Flying[]>([]);

  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = round?.step === 'place' ? { openId: round.open.characterId, pickCount: selections.length } : null;
    if (!before || isStill || selections.length !== before.pickCount + 2) return;
    setFlying(
      selections.slice(-2).map((pick) => ({ pick, from: `[data-round-card="${pick.character.characterId === before.openId ? 'open' : 'face-down'}"]` })),
    );
  }, [round, selections, isStill]);

  return flying.map(({ pick, from }) => (
    <Flight
      key={pick.turnId}
      pick={pick}
      landing={landingMark(buildKey(state, pick.playerId), pick.attributeKey)}
      isFromOpenCards
      from={from}
      onEnd={() => setFlying((others) => others.filter((other) => other.pick.turnId !== pick.turnId))}
    />
  ));
}
