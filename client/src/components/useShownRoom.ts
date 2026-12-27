import type { RoomState } from '@anime-draft/shared';
import { useEffect, useState } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { useIsStill } from '../scene/useMedia.ts';
import { flightMs } from './Flight.tsx';

type Seen = { state: RoomState | null; stateAt: number };

/**
 * The room as the pages show it. It is always the newest room_state, except after the
 * last pick of a match: then the draft stays until that card has landed in its slot,
 * and only then does the vote open, or the results after a walkover.
 */
export function useShownRoom(): { state: RoomState | null; hasJustEnded: boolean } {
  const { state, stateAt } = useRoom();
  const isStill = useIsStill();
  const [seen, setSeen] = useState<Seen>({ state, stateAt });
  const [lastTurn, setLastTurn] = useState<RoomState | null>(null);
  const [hasJustEnded, setHasJustEnded] = useState(false);

  // React runs this component again at once, before it draws anything. So the results
  // never show for a moment before the last card flies.
  if (seen.state !== state) {
    setSeen({ state, stateAt });
    if (seen.state?.turn || seen.state?.round) setLastTurn(isStill ? null : findLastTurn(seen, state));
    // The cards are dealt if this page saw the results arrive: during the match, or after the vote or the Clash.
    const wasWaiting = seen.state?.status === 'in_progress' || seen.state?.status === 'voting' || seen.state?.status === 'clash';
    if (wasWaiting) setHasJustEnded(state?.results != null);
  }

  useEffect(() => {
    if (!lastTurn) return;
    const timer = setTimeout(() => setLastTurn(null), flightMs);
    return () => clearTimeout(timer);
  }, [lastTurn]);

  // A Mega draft has no turn yet while everyone looks at its cards.
  const isOver = state !== null && state.status !== 'lobby' && state.status !== 'in_progress';
  return { state: isOver ? (lastTurn ?? state) : state, hasJustEnded };
}

/** The finished match, but still with its last turn. The time stands still. Null if no pick ended it. */
function findLastTurn(seen: Seen, state: RoomState | null): RoomState | null {
  const round = seen.state?.round;
  // The last round of a Bid war ends when both cards are placed.
  if (state && round && state.selections.length === 2 * round.roundCount) {
    return { ...state, status: 'in_progress', results: null, rematch: null, vote: null, clash: null, round: { ...round, remainingMs: 0, paused: true } };
  }
  const turn = seen.state?.turn;
  if (!state || !turn || state.selections.at(-1)?.turnId !== turn.turnId) return null;
  const passedMs = turn.paused ? 0 : performance.now() - seen.stateAt;
  const remainingMs = Math.max(0, Math.round(turn.remainingMs - passedMs));
  return { ...state, status: 'in_progress', results: null, rematch: null, vote: null, clash: null, turn: { ...turn, remainingMs, paused: true } };
}
